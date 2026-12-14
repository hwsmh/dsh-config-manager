import { hashBytes } from '../core/handlers/conflict.js';
import { isSyncTransportError } from '../../transport.js';
import { assertCapability, isUnsupportedCapability, providerConflict, unsupportedCapability, } from './errors.js';
/** 单写者 + 版本复核的降级口径（唯一一种降级，避免出现多种「半保护」）。 */
export const DEGRADED_WRITE_MODE = 'single-writer-recheck';
/** 降级提示文案：必须承认「不能防止并发写」，只承诺「事后能发现」。 */
export const DEGRADED_WRITE_NOTICE = 'This channel has no object-level conditional write; degraded to single writer + post-write verification: the remote is checked before the write and re-read afterwards. '
    + 'Concurrent writes are only detected afterwards and overwriting cannot be prevented. Keep exactly one sync client writing this channel at a time.';
/** 判定策略：只看能力集，不看通道类型（能力集才是唯一权威）。 */
export function resolveMirrorWriteStrategy(capabilities) {
    if (capabilities.has('conditional-write')) {
        return { kind: 'conditional', capability: 'conditional-write', notice: null };
    }
    return {
        kind: 'degraded',
        capability: null,
        mode: DEGRADED_WRITE_MODE,
        reason: 'no-conditional-write',
        notice: DEGRADED_WRITE_NOTICE,
    };
}
/** 读取远端当前对象：区分「确证不存在」与「读失败」。 */
async function readCurrent(provider, key) {
    try {
        const bytes = await provider.read({ key });
        return { kind: 'present', bytes };
    }
    catch (err) {
        if (isSyncTransportError(err) && err.kind === 'notfound')
            return { kind: 'missing' };
        throw err;
    }
}
/** 校验远端当前内容与期望一致；不一致直接冲突（不写、不删）。 */
async function assertExpectedCurrent(provider, key, expected) {
    const current = await readCurrent(provider, key);
    if (expected.kind === 'absent') {
        if (current.kind === 'present') {
            throw providerConflict(provider.id, key, `expected the remote object to be absent (treated as a create), but it exists ${hashBytes(current.bytes)}`);
        }
        return;
    }
    if (current.kind === 'missing') {
        throw providerConflict(provider.id, key, `expected remote content ${expected.hash}, but the object is gone`);
    }
    const actual = hashBytes(current.bytes);
    if (actual !== expected.hash) {
        throw providerConflict(provider.id, key, `expected remote content ${expected.hash}, found ${actual}`);
    }
}
/** 取版本令牌；能力集没有 object-version 时返回 undefined（不是错误）。 */
async function versionOf(provider, key) {
    if (!provider.capabilities.has('object-version'))
        return undefined;
    try {
        return await provider.getVersion(key);
    }
    catch (err) {
        // 对象不存在（例如 expected=absent 的首次写）→ 没有版本，正常。
        if (isSyncTransportError(err) && err.kind === 'notfound')
            return undefined;
        throw err;
    }
}
function hasAtomicVersionReader(provider) {
    return typeof provider.readWithVersion === 'function';
}
async function verifyExpectedAndPinVersion(provider, key, expected) {
    if (hasAtomicVersionReader(provider) && expected.kind === 'hash') {
        let snapshot;
        try {
            snapshot = await provider.readWithVersion({ key });
        }
        catch (err) {
            if (isSyncTransportError(err) && err.kind === 'notfound') {
                throw providerConflict(provider.id, key, `expected remote content ${expected.hash}, but the object is gone`);
            }
            throw err;
        }
        const actual = hashBytes(snapshot.bytes);
        if (actual !== expected.hash) {
            throw providerConflict(provider.id, key, `expected remote content ${expected.hash}, found ${actual}`);
        }
        return snapshot.version;
    }
    const versionBefore = await versionOf(provider, key);
    await assertExpectedCurrent(provider, key, expected);
    const versionAfter = await versionOf(provider, key);
    if (versionBefore !== versionAfter) {
        throw providerConflict(provider.id, key, `remote version changed during pre-write verification (${versionBefore ?? 'absent'} -> ${versionAfter ?? 'absent'})`);
    }
    return versionBefore;
}
/** 降级路径的写后复核：远端必须等于刚写的字节，否则说明被别人覆盖。 */
async function recheckAfterWrite(provider, key, body) {
    const after = await readCurrent(provider, key);
    if (after.kind === 'missing') {
        throw providerConflict(provider.id, key, 'post-write verification found no object (possibly deleted concurrently)');
    }
    const expectedHash = hashBytes(body);
    const actualHash = hashBytes(after.bytes);
    if (actualHash !== expectedHash) {
        throw providerConflict(provider.id, key, `post-write verification found the content changed concurrently: expected ${expectedHash}, found ${actualHash}`);
    }
}
/**
 * 受保护写入。
 *
 * expected 是**调用方对远端当前状态的断言**，不是「本地内容」：
 *  - `{kind:'hash'}`：远端必须是这份内容（CAS 的语义源头）；
 *  - `{kind:'absent'}`：远端必须不存在（新建）。
 *
 * 声明了 `conditional-write` 但服务端不返回版本令牌时，也走降级路径并在 notice 里
 * 说明「服务端未返回版本令牌」，不谎称 CAS 成功。
 */
export async function writeGuarded(provider, key, body, expected) {
    assertCapability(provider, 'write');
    const strategy = resolveMirrorWriteStrategy(provider.capabilities);
    if (strategy.kind === 'conditional') {
        // 期望「不存在」时不需要版本令牌：`If-None-Match: *` 本身就是完整的 CAS 断言。
        if (expected.kind === 'absent') {
            await assertExpectedCurrent(provider, key, expected);
            const ref = await provider.write(key, body, { ifNoneMatch: '*' });
            return { ref, guard: 'conditional', degraded: false, notice: undefined };
        }
        const version = await verifyExpectedAndPinVersion(provider, key, expected);
        if (version !== undefined) {
            const ref = await provider.write(key, body, { ifMatch: version });
            return { ref, guard: 'conditional', degraded: false, notice: undefined };
        }
        // 能力声明了条件写，但拿不到版本令牌：降级，且必须说清原因。
        const ref = await provider.write(key, body);
        await recheckAfterWrite(provider, key, body);
        return {
            ref,
            guard: 'recheck',
            degraded: true,
            notice: `${DEGRADED_WRITE_NOTICE} (reason: the channel returned no version token, so a conditional write is impossible)`,
        };
    }
    await assertExpectedCurrent(provider, key, expected);
    const ref = await provider.write(key, body);
    await recheckAfterWrite(provider, key, body);
    return { ref, guard: 'recheck', degraded: true, notice: strategy.notice };
}
/**
 * 受保护删除。
 *
 * 与写同一套语义：能 CAS 就 CAS（`ifMatch` 版本）；不能就先核对内容再删，
 * 删完确认确实不在了。**不允许**「带着 ifMatch 却在通道里被静默忽略」——
 * 那等于无条件删除，是数据丢失级假成功。
 */
export async function removeGuarded(provider, key, expected) {
    assertCapability(provider, 'delete');
    const strategy = resolveMirrorWriteStrategy(provider.capabilities);
    if (strategy.kind === 'conditional') {
        const version = await verifyExpectedAndPinVersion(provider, key, expected);
        if (version !== undefined) {
            await provider.remove(key, { ifMatch: version });
            return { guard: 'conditional', degraded: false, notice: undefined };
        }
    }
    else {
        await assertExpectedCurrent(provider, key, expected);
    }
    try {
        await provider.remove(key);
    }
    catch (err) {
        // 通道对条件删的支持是靠 ifMatch 表达的，但我们没传；这里只可能是真实故障。
        throw err;
    }
    const after = await readCurrent(provider, key);
    if (after.kind === 'present') {
        throw providerConflict(provider.id, key, 'post-delete verification found the object still present (possibly recreated concurrently)');
    }
    return {
        guard: 'recheck',
        degraded: true,
        notice: 'This channel has no object-level conditional delete; degraded to check before + confirm after: a concurrent recreate is only detected afterwards.',
    };
}
/**
 * 供协调层探测：某个通道的条件写是否被真正支持。
 *
 * 与 `resolveMirrorWriteStrategy` 的区别：这里把「声明了但服务端不给版本令牌」也算进去，
 * 用于 UI 预先提示，而不是等到写的时候才发现降级。
 */
export function conditionalWriteSupported(provider) {
    if (!provider.capabilities.has('conditional-write'))
        return false;
    if (!provider.capabilities.has('object-version'))
        return false;
    return true;
}
/**
 * 明确拒绝「引用未声明能力」的辅助：给协调层在调用前自检用。
 *
 * 存在的理由：`assertCapability` 是方法内部的兜底；协调层若能在调度阶段就判掉，
 * 就不必等到网络往返之后才失败。
 */
export function requireCapability(provider, capability) {
    if (!provider.capabilities.has(capability)) {
        throw unsupportedCapability(provider.id, capability);
    }
}
/** 判定错误是否为「该能力未实现」（转给 UI 用中性提示）。 */
export { isUnsupportedCapability };
//# sourceMappingURL=write-guard.js.map