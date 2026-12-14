import { readManifestV2 } from '../model/manifest.js';
import { DEFAULT_SYNC_TIMEOUT_MS, SyncTransportError, isRetryableTransportError, isSyncTransportError, } from '../../transport.js';
/* ------------------------------------------------------------ 常量 */
/**
 * 远端清单对象的缺省键（相对观测根，POSIX）。
 *
 * 为什么是根下的 `manifest.json`：v2 的远端布局还没定案，而观测必须先能跑；
 * 接线层可以用 `manifestKey` 覆盖成任何布局，二者不冲突。
 */
export const SYNC_V2_MANIFEST_KEY = 'manifest.json';
/** `observe` 自身超时的错误码（映射到 `kind: 'timeout'`，即可重试）。 */
export const OBSERVE_TIMEOUT_CODE = 'observe-timeout';
/* ------------------------------------------------------------ 能力位 */
/**
 * 从 provider 的真实能力集派生出「观测能力位」。
 *
 * 只暴露观测真正依赖的位（`list` / `read`）加上功能队长要求如实交代的
 * `conditional-write` / `object-version`；`write` / `delete` 与观测无关，故意不列。
 * 派生而不是手写，是为了让「provider 声明了什么」与「观测报了什么」不可能不一致。
 */
export function observerCapabilitiesOf(provider) {
    const caps = [];
    if (provider.capabilities.has('list'))
        caps.push('list');
    if (provider.capabilities.has('read'))
        caps.push('read');
    if (provider.capabilities.has('conditional-write'))
        caps.push('conditional-write');
    if (provider.capabilities.has('object-version'))
        caps.push('object-version');
    return caps;
}
/* ------------------------------------------------------------ 密文识别 */
/**
 * 识别「这份字节是密文清单」。
 *
 * 只做形状判定，不碰密钥也不解 base64：真正的解密交给注入的 `openSealed`。
 * 判定失败一律返回 `undefined`（让上层按「明文清单」去解析，从而得到 `unparsable`），
 * 这样 `dcm-sync-sealed` 的**版本演进**不会把旧密文误判成「根本没有密文」。
 */
export function detectSealedBlob(bytes) {
    if (bytes.byteLength === 0)
        return undefined;
    let text;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    catch {
        return undefined;
    }
    if (!text.includes('dcm-sync-sealed'))
        return undefined;
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return undefined;
    }
    if (typeof parsed !== 'object' || parsed === null)
        return undefined;
    const record = parsed;
    if (record['format'] !== 'dcm-sync-sealed')
        return undefined;
    if (record['formatVersion'] !== 1)
        return undefined;
    const keyId = record['keyId'];
    const keyVersion = record['keyVersion'];
    const nonce = record['nonce'];
    const ciphertext = record['ciphertext'];
    if (typeof keyId !== 'string' || keyId === '')
        return undefined;
    if (typeof keyVersion !== 'number' || !Number.isSafeInteger(keyVersion) || keyVersion < 1)
        return undefined;
    if (typeof nonce !== 'string' || nonce === '')
        return undefined;
    if (typeof ciphertext !== 'string' || ciphertext === '')
        return undefined;
    const blob = {
        format: 'dcm-sync-sealed',
        formatVersion: 1,
        keyId,
        keyVersion,
        nonce,
        ciphertext,
    };
    const aad = record['aad'];
    if (typeof aad === 'string')
        blob.aad = aad;
    return blob;
}
/* ------------------------------------------------------------ 观测实现 */
/** 给一次远端调用加硬上限；超时按可重试故障抛出（不是三态）。 */
function withDeadline(work, ms, label) {
    if (!Number.isFinite(ms) || ms <= 0)
        return work;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new SyncTransportError(`remote observation timed out: ${label} after ${ms}ms`, {
                kind: 'timeout',
                retryable: true,
                code: OBSERVE_TIMEOUT_CODE,
            }));
        }, ms);
        // 定时器不该让进程多活一秒（测试里尤其明显）。
        timer.unref?.();
        work.then((value) => {
            clearTimeout(timer);
            resolve(value);
        }, (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}
function withObjects(observation, objects) {
    return objects === undefined ? observation : { ...observation, objects };
}
/** 非可重试故障收敛成三态；可重试故障继续往上抛。 */
function converge(error, objects) {
    if (isRetryableTransportError(error))
        throw error;
    const reason = isSyncTransportError(error) && error.code === 'provider-unsupported' ? 'unsupported' : 'unparsable';
    return withObjects({ status: 'corrupt', reason }, objects);
}
/** 一次观测：三态收口，远端故障不逃逸成异常（除非可重试）。 */
export async function observeRemote(options) {
    const capabilitySet = new Set(options.capabilities ?? ['list', 'read']);
    const manifestKey = options.manifestKey ?? SYNC_V2_MANIFEST_KEY;
    const prefix = options.objectsPrefix ?? '';
    const deadline = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    // 列不出来就不要假装观测过：`list` 缺失是能力事实，不是「远端为空」。
    if (!capabilitySet.has('list'))
        return { status: 'corrupt', reason: 'unsupported' };
    let objects;
    try {
        const listing = await withDeadline(options.source.listDetailed(prefix), deadline, 'list');
        if (listing.kind === 'corrupt')
            return { status: 'corrupt', reason: 'unparsable' };
        // `missing` 与 `ok([])` 都是「确知为空」，差别只在清单那边 —— 对象清单同样可信。
        objects = listing.kind === 'ok'
            ? listing.objects.filter((ref) => ref.key !== manifestKey)
            : [];
    }
    catch (error) {
        return converge(error, undefined);
    }
    // 没有 `read` 就永远拿不到清单：仍是 corrupt，但对象清单照给（它来自 `list`，可信）。
    if (!capabilitySet.has('read'))
        return withObjects({ status: 'corrupt', reason: 'unsupported' }, objects);
    async function resolveMissingReason() {
        if ((objects ?? []).length === 0 && options.hasActiveV1Remote !== undefined) {
            try {
                const active = await withDeadline(options.hasActiveV1Remote(), deadline, 'probe-v1-active');
                if (active)
                    return 'v1-remote-active';
            }
            catch {
                // 辅助探测失败不阻断观测，回落标准 not-found
            }
        }
        return 'not-found';
    }
    let raw;
    try {
        raw = await withDeadline(options.source.read({ key: manifestKey }), deadline, 'read-manifest');
    }
    catch (error) {
        if (isSyncTransportError(error) && error.kind === 'notfound') {
            return withObjects({ status: 'missing', reason: await resolveMissingReason() }, objects);
        }
        return converge(error, objects);
    }
    const sealed = detectSealedBlob(raw);
    let plaintext = raw;
    if (sealed !== undefined) {
        if (options.openSealed === undefined) {
            // ADV-15 那一档：清单在、是密文、但没有解密能力 —— 这是数据，不是异常。
            return withObjects({ status: 'corrupt', reason: 'sealed-unreadable' }, objects);
        }
        try {
            plaintext = await withDeadline(options.openSealed(sealed), deadline, 'open-sealed');
        }
        catch {
            // 解密失败（错密钥 / 认证不过 / 版本不认识）同样只是「清单读不出」，对象清单不受影响。
            return withObjects({ status: 'corrupt', reason: 'sealed-unreadable' }, objects);
        }
    }
    const parsed = readManifestV2(plaintext);
    if (parsed.kind === 'ok') {
        // P1-01：各通道 listDetailed() 仅返回元数据（不读每个对象正文算 sha256），
        // 当远端 manifest.json 已通过校验时，用 manifest.objects[key].hash 补全缺省 hash，
        // 否则 diff-source 会把全部已同步对象判成 unknown、dashboard 计数恒为 0。
        const enriched = (objects ?? []).map((ref) => {
            if (ref.hash !== undefined)
                return ref;
            const declared = parsed.manifest.objects[ref.key]?.hash;
            return declared === undefined ? ref : { ...ref, hash: declared };
        });
        return { status: 'ok', manifest: parsed.manifest, objects: enriched };
    }
    if (parsed.kind === 'missing') {
        return withObjects({ status: 'missing', reason: await resolveMissingReason() }, objects);
    }
    return withObjects({ status: 'corrupt', reason: 'unparsable' }, objects);
}
//# sourceMappingURL=observe.js.map