/**
 * 宿主运行时工厂（D3）：把 D1（executor + groups）与 D2（生产者/消费者）装成**一个对象**，
 * 让 `src/index.ts` 只需一行调用就能「入队 → 消费 → 任务状态变化」。
 *
 * 组装四样，全部复用既有实现，不新造第二套：
 * 1. **provider**：`host-diff.ts` 的 `resolveHostProviderSpec`（读 `sync-config.json` → spec，
 *    凭据按槽位现取）→ `createProvider`。未配置通道就抛，绝不猜默认通道。
 * 2. **baseline**：`baseline-store.ts` 的 `createBaselineStore`（`<syncDir>/v2/baseline/`，
 *    读不出就抛，不当成「没有基线」）。
 * 3. **remote 观测**：`providers/observe-*.ts` 的 observer（按通道 kind 选）。
 *    这是 R-01 的防线：**观测失败一律抛**，任务因此失败/重试；绝不把「没观测到」
 *    折成 `{status:'missing'}` —— 那等于告诉编排层「远端是空的」，下一步就是覆盖别人。
 * 4. **buildRequest**：用上面三样拼 `runSync` 的入参（`runKey = task.id`，一条任务一个分区）。
 *
 * 观测能力边界：`rest` / `github-rest` 两族没有 observer ⇒ `buildRequest` 抛
 * `remote-observer-unavailable`（非可重试），任务如实失败。不要用一个「空对象清单」冒充。
 * 加密通道同理：没有 `openSealed` 时 observer 返回 `corrupt/sealed-unreadable`，
 * 编排层按 R-02 拒绝，不会退化成明文比较。
 */
import { randomUUID } from 'node:crypto';
import { advanceLocalBaseline, buildRemoteManifest, tombstoneFloorOf } from './landed-baseline.js';
import { SyncTransportError } from '../../transport.js';
import { classifyError, toTaskError } from '../coordinator/errors.js';
import { writeManifestV2 } from '../model/manifest.js';
import { createProvider } from '../providers/provider-factory.js';
import { createGistObserver } from '../providers/observe-gist.js';
import { SYNC_V2_MANIFEST_KEY, observeRemote, observerCapabilitiesOf } from '../providers/observe.js';
import { createSyncV2ConflictStore } from '../state/conflict-store.js';
import { createSyncV2BaseBlobStore } from '../state/base-blob-store.js';
import { createSyncV2Ledger } from '../state/ledger.js';
import { createStateWriteLockGuard } from '../state/state-lock.js';
import { hashBytes } from '../core/handlers/conflict.js';
import { writeGuarded } from '../providers/write-guard.js';
import { isHostChannelEncrypted, resolveHostChannelCipher, resolveHostProviderSpec } from './host-diff.js';
import { composeProviderStack } from '../security/provider-stack.js';
import { createBaselineStore, DEFAULT_BASELINE_GROUP } from './baseline-store.js';
import { makeAdapterSectionSource } from './executor.js';
import { makeSyncV2Groups } from './groups.js';
import { createSyncV2LocalReaders } from './local-readers.js';
import { getSyncV2Queue } from './queue-registry.js';
import { createSyncV2Engine } from './port.js';
import { directionOfTask, enqueueSyncTask, runPending, sectionOfTask, triggerOfTask } from './runner.js';
/** 远端清单 CAS 的最大尝试次数（BUG-08）：首写 + 至多两次「重观测后重算」。 */
const MANIFEST_CAS_MAX_ATTEMPTS = 3;
/**
 * 按通道 kind 选 observer；没有 observer 的通道返回 `undefined`（如实缺失）。
 *
 * BUG-14：观测必须吃**同一个** provider 栈（`stack.provider`）。原先 git/webdav/s3 三个
 * `createXxxObserver` 各自 `new` 一个裸 provider —— 那套没有分块层，`chunks/*` 会被当成
 * 逻辑对象列进清单；加密通道下也没有解密层，只能靠 `openSealed` 旁路。层序与块命名空间
 * 只允许 `composeProviderStack` 决定一次，所以这里改成在已建好的栈上装观测。
 */
function observerFor(spec, provider, objectsPrefix, openSealed) {
    switch (spec.kind) {
        case 'git':
        case 'webdav':
        case 's3':
            return observerOverProvider(provider, objectsPrefix, openSealed);
        case 'gist':
            // gist 没有对象级清单，观测恒 `unsupported`；但仍要构造 provider，让「gistId 非法 /
            // 令牌缺失」这类配置错误在装配期就暴露，而不是等用户点了同步才报。
            return createGistObserver({ ...spec, ...(openSealed === undefined ? {} : { openSealed }) });
        default:
            return undefined;
    }
}
/**
 * 在已建好的 provider 栈上装观测器。
 *
 * `connect` 惰性一次（与通道 observer 原来的时序一致：真正可达性由三态观测自己证明）；
 * 能力位由**实例**派生而不是手写，避免「provider 声明了什么」与「观测报了什么」不一致。
 */
function observerOverProvider(provider, objectsPrefix, openSealed) {
    const capabilities = observerCapabilitiesOf(provider);
    let connected = false;
    return {
        capabilities: () => [...capabilities],
        async observe() {
            if (!connected) {
                await provider.connect();
                connected = true;
            }
            return await observeRemote({
                source: provider,
                capabilities,
                manifestKey: SYNC_V2_MANIFEST_KEY,
                objectsPrefix: objectsPrefix ?? '',
                ...(openSealed === undefined ? {} : { openSealed }),
            });
        },
    };
}
/** provider 观测（三态）→ 编排层观测（三态）。缺 manifest 的 `ok` 视为观测不完整并抛。 */
function toOrchestratorObservation(observed) {
    if (observed.status === 'ok') {
        if (observed.manifest === undefined) {
            throw new SyncTransportError('remote observation is ok but carries no manifest', {
                kind: 'protocol',
                retryable: false,
                code: 'observation-incomplete',
            });
        }
        return { status: 'ok', manifest: observed.manifest };
    }
    if (observed.status === 'missing')
        return { status: 'missing' };
    return { status: 'corrupt', reason: observed.reason ?? 'unparsable' };
}
/**
 * 造运行时。**异步**是因为读 `sync-config.json` 与凭据解析都是异步的。
 *
 * 未配置通道 ⇒ 抛 `channel-unconfigured`：这是配置错误，不是「暂时没有可同步的东西」。
 * 用一个默认通道跑起来，等于往用户没配的地方写数据。
 */
/**
 * C3：`landedObjects` 是协议必填项。
 *
 * 为什么不能默认成 `[]`：「执行器没上报」与「本轮确实一个对象都没落地」是两件完全不同的事。
 * 前者意味着协议被破坏（旧执行器 / 桩实现漏填），把它当零落地会让基线在毫无依据的情况下
 * 升一个代次，并让后续的清单提交基于一份空增量。宁可在这里显式失败。
 */
function requireLandedObjects(result, taskId) {
    const landed = result.landedObjects;
    if (!Array.isArray(landed)) {
        throw new SyncTransportError(`sync run reported no landedObjects: ${taskId}`, {
            kind: 'protocol',
            retryable: false,
            code: 'landed-objects-missing',
        });
    }
    return landed;
}
export async function makeSyncV2Runtime(options) {
    const providerSpec = await resolveHostProviderSpec({
        syncDir: options.syncDir,
        credentials: options.credentials,
        ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
        ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
    });
    if (providerSpec === null) {
        throw new SyncTransportError(`no sync channel configured: ${options.syncDir}`, {
            kind: 'config',
            retryable: false,
            code: 'channel-unconfigured',
        });
    }
    // P0-04 红线：v2 尚未接入端到端对象加密，检测到通道已配置加密密码时必须 fail-closed 拒绝，
    // 绝不允许把用户期望加密的配置明文推送到远端或落盘明文账本。
    const encrypted = await isHostChannelEncrypted({
        syncDir: options.syncDir,
        credentials: options.credentials,
        ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
    });
    // 收窄一次、之后一律用 `spec`：闭包里对 `providerSpec` 的收窄不可靠（会被判 possibly null）。
    const spec = providerSpec;
    let openSealed;
    // BUG-14：provider 栈只允许**一处**装配（`chunked → encrypted → inner`）。
    // 今天 executor / observer / remoteReader 各自拼一遍，导致 chunks/* 进清单、密文哈希域错配。
    let encryption;
    if (encrypted) {
        const resolvedCipher = await resolveHostChannelCipher({
            syncDir: options.syncDir,
            credentials: options.credentials,
            ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
        });
        if (resolvedCipher === null) {
            throw new SyncTransportError('encrypted sync channel requires password in credentials slot', {
                kind: 'auth',
                retryable: false,
                code: 'credential-missing',
            });
        }
        openSealed = (blob) => resolvedCipher.cipher.open(blob);
        encryption = { cipher: resolvedCipher.cipher, keyId: resolvedCipher.keyId };
    }
    const stack = composeProviderStack((options.providerFactory ?? createProvider)(spec), {
        ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
        ...(encryption === undefined ? {} : { encryption }),
        chunking: true,
    });
    const provider = stack.provider;
    const observer = options.observerFactory === undefined
        ? observerFor(spec, provider, options.objectsPrefix, openSealed)
        : options.observerFactory(spec, options.objectsPrefix ?? '');
    const groupId = options.groupId ?? DEFAULT_BASELINE_GROUP;
    // BUG-20：四域状态写路径统一走 src/utils/env-lock.ts（仅在宿主已挂载 mutationLock 时接入，
    // 避免未构造宿主锁的纯内存单测误触发 EnvironmentLockUnavailableError）。
    const lockSource = options.host.mutationLock === undefined ? undefined : () => options.host.mutationLock;
    const baselineWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-baseline-write');
    const ledgerWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-ledger-write');
    const conflictWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-conflict-write');
    const store = createBaselineStore({
        syncDir: options.syncDir,
        ...(options.now === undefined ? {} : { now: options.now }),
        ...(baselineWriteLock === undefined ? {} : { writeLock: baselineWriteLock }),
    });
    const local = options.local ??
        makeAdapterSectionSource({
            adapters: options.adapters,
            host: options.host,
            ...(options.scope === undefined ? {} : { scope: options.scope }),
            ...(options.now === undefined ? {} : { now: options.now }),
            // BUG-12：通道加密态必须进分区扫描，否则 `manifest.sections[id].encrypted` 说假话
            // （撤销账本 `activeLocalChange` 的 `event.encrypted` 正是从分区摘要取的）。
            encrypted,
        });
    // 执行器只认识一个 onProgress 回调；「它现在在跑哪条任务」由 runOnce 在每次 claim 后绑定。
    let activeProgress;
    let activeLocalChange;
    let activeNotices;
    const localReaders = createSyncV2LocalReaders({
        syncDir: options.syncDir,
        ...(options.now === undefined ? {} : { now: options.now }),
    });
    const ledger = createSyncV2Ledger({
        syncDir: options.syncDir,
        ...(ledgerWriteLock === undefined ? {} : { writeLock: ledgerWriteLock }),
    });
    const baseBlobs = createSyncV2BaseBlobStore({
        syncDir: options.syncDir,
        ...(encryption === undefined ? {} : { encryption }),
        ...(options.now === undefined ? {} : { now: options.now }),
    });
    const conflictStore = createSyncV2ConflictStore({
        syncDir: options.syncDir,
        ...(options.now === undefined ? {} : { now: options.now }),
        ...(conflictWriteLock === undefined ? {} : { writeLock: conflictWriteLock }),
    });
    /** 执行前捕获的远端墓碑事实：`buildRequest` 里绑一次，整个任务期间由执行器按需读取。 */
    let activeRemoteTombstones;
    const groups = makeSyncV2Groups({
        providers: [provider],
        local,
        ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
        getBaseline: (gid) => store.read(gid),
        readBaseBytes: async (path, hash) => {
            const fromBase = await baseBlobs.get(hash);
            if (fromBase !== null)
                return fromBase;
            const fromLedger = await ledger.readBlob(hash);
            if (fromLedger !== null)
                return fromLedger;
            return localReaders.readObjectBytes(path, hash);
        },
        onBaseBlob: async (hash, bytes) => {
            await baseBlobs.put(bytes, hash);
        },
        onLocalChange: async (event) => {
            if (activeLocalChange !== undefined)
                await activeLocalChange(event);
        },
        onConflict: async (record) => {
            await conflictStore.record(record);
        },
        onPathConverged: async (path) => {
            await conflictStore.resolve(path);
        },
        onProgress: (event) => activeProgress?.(event),
        onNotice: (notice) => activeNotices?.add(notice),
        // BUG-04：删除判定的事实来源只能是「执行前捕获的已提交远端清单」（DD-05）。
        // 用 getter 而不是值：组/执行器在装配期就建好，而事实是**每轮**才有的。
        remoteTombstones: () => activeRemoteTombstones,
    });
    // BUG-09 + BUG-20：队列首开回收 + 写操作统一走 env-lock
    const queue = getSyncV2Queue(options.syncDir, lockSource === undefined ? {} : { mutationLock: lockSource });
    const engine = createSyncV2Engine({ queue, groups });
    const nowIso = () => new Date((options.now ?? Date.now)()).toISOString();
    async function computeNextBaseline(prev, targetGroupId, sectionId, landed, remoteObservation) {
        // BUG-02：对象真相**只**来自本轮逐对象落地记录。这里的 `local.scan()` 只剩一个用途——
        // 取本分区摘要（hash/objectCount/encrypted）；它产出的 `objects` 一个都不许进基线。
        const after = await local.scan(sectionId);
        const deviceId = (await localReaders.currentDeviceId()) ?? after.manifest.deviceId ?? 'local-device';
        const sectionDigest = after.manifest.sections[sectionId];
        // BUG-05：首次配对（`prev === null`）绝不拿远端清单的 objects 当历史——那会把本机本轮
        // 没参与的分区写进基线，下一轮就按「本机全删、远端未改」把远端清空。
        // 但**代次链**仍然要接上：远端已提交清单就是本轮基线的祖先，只借它的 generation，不借条目。
        const chainBase = prev ??
            (remoteObservation?.status === 'ok'
                ? {
                    ...remoteObservation.manifest,
                    objects: {},
                    tombstones: {},
                    sections: {},
                }
                : null);
        const manifest = advanceLocalBaseline({
            groupId: targetGroupId,
            previous: chainBase,
            landed,
            deviceId,
            providerId: provider.id,
            capabilitiesUsed: [...provider.capabilities],
            at: nowIso(),
            ...(sectionDigest === undefined ? {} : { sections: { [sectionId]: sectionDigest } }),
        });
        // 分区摘要一并交出：`buildRemoteManifest` 要用它，避免收尾再扫一次本机（BUG-08）。
        return { manifest, ...(sectionDigest === undefined ? {} : { digest: sectionDigest }), deviceId };
    }
    async function observe() {
        if (observer === undefined) {
            throw new SyncTransportError(`remote observation is not available for channel kind ${spec.kind}`, {
                kind: 'config',
                retryable: false,
                code: 'remote-observer-unavailable',
            });
        }
        const observed = toOrchestratorObservation(await observer.observe());
        // BUG-07：CAS 期望值在**执行前**这次观测上捕获。收尾再读一次远端算 hash 就是 TOCTOU ——
        // 执行期间别人推进了远端，那次重读会把「别人的新值」当成「我该覆盖的旧值」。
        if (observed.status !== 'ok')
            return observed;
        return { ...observed, manifestHash: hashBytes(writeManifestV2(observed.manifest)) };
    }
    async function buildRequest(task) {
        const sectionId = sectionOfTask(task);
        if (sectionId === null) {
            throw new SyncTransportError(`task carries no sectionId: ${task.id}`, {
                kind: 'config',
                retryable: false,
                code: 'task-section-missing',
            });
        }
        // 观测先于基线：观测失败就别去读基线，避免「观测不可用」被后续步骤掩盖。
        const remote = await observe();
        // BUG-04：把**执行前**这份已提交远端清单的墓碑事实绑给执行器（DD-05）。
        // 观测不是 ok（missing / corrupt）就不给事实 —— 执行器按「无法证明删除」保守拒绝。
        activeRemoteTombstones =
            remote.status === 'ok'
                ? {
                    tombstones: remote.manifest.tombstones,
                    // 读侧口径：字段缺失 ⇒ null = 水位未知（保守）；0 ⇒ 0 = 从未淘汰。
                    minTombstoneGeneration: tombstoneFloorOf(remote.manifest),
                }
                : undefined;
        const baseline = await store.read(task.groupId);
        // 触发档的解析**只有一处**（`runner.ts` 的 `triggerOfTask`）：队列 payload 的形状由那个文件
        // 定义（写入方 `enqueueSyncTask` 也在这里），在运行时再写一份就等于两份口径，缺省值迟早漂。
        // 缺省语义：payload 没有 trigger = `timer`（自动档，fail-closed）；没有任务上下文 = manual。
        const trigger = triggerOfTask(task);
        const direction = directionOfTask(task);
        return {
            groupId: task.groupId,
            runKey: task.id,
            trigger,
            direction,
            baseline,
            remote,
            // BUG-12：加密通道必须原样透传给编排层（`evaluateRemoteSafety` 的 R-02 sections
            // 空集检查靠它生效），绝不缺省成 false 让密文通道按明文规则放行。
            encrypted,
            plan: [{ sectionId, providerId: task.providerId ?? provider.id }],
        };
    }
    return {
        engine,
        queue,
        providerId: provider.id,
        async enqueue(intent) {
            return await enqueueSyncTask(queue, {
                groupId,
                providerId: provider.id,
                sections: intent.sections,
                ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }),
                ...(intent.direction === undefined ? {} : { direction: intent.direction }),
                ...(intent.priority === undefined ? {} : { priority: intent.priority }),
            });
        },
        async runOnce(runOptions = {}) {
            const pendingByGroup = new Map();
            const lastRemoteByTask = new Map();
            const runNotices = new Set();
            activeNotices = runNotices;
            let sawPullRemoteMissing = false;
            let sawAnyNonPullOrRemoteOk = false;
            // P2-01 / BUG-10：按单条任务（单分区）隔离撤销账本 txId。
            // 不论任务成功、失败还是被取消，只要已改写本机（records > 0），都必须在任务收尾
            // （onTaskSuccess / 下一条任务 buildRequest / runOnce finally）落 `.done`，
            // 否则已落地对象留在未提交态，无法被撤销。
            let currentTaskLedger;
            const commitTaskLedger = async () => {
                const finished = currentTaskLedger;
                currentTaskLedger = undefined;
                if (finished !== undefined && finished.records > 0) {
                    await ledger.commitTx(finished.txId);
                }
            };
            const prefix = (options.objectsPrefix ?? '').replace(/^\/+/, '').replace(/\/+$/, '');
            const manifestKey = prefix === '' ? SYNC_V2_MANIFEST_KEY : `${prefix}/${SYNC_V2_MANIFEST_KEY}`;
            const resolveInitialManifestExpected = async (remoteObs) => {
                if (remoteObs?.status !== 'ok')
                    return { kind: 'absent' };
                // BUG-07：只用**执行前**捕获的 hash。这里绝不再 `provider.read` —— 那次重读会把
                // 「执行期间别人推进的远端」读成新的期望值，CAS 于是永远成立，等于无条件覆盖。
                // 观测没带 hash 时（外部构造的观测）退回对**同一份已捕获对象**重算，仍不是重读。
                const hash = remoteObs.manifestHash ?? hashBytes(writeManifestV2(remoteObs.manifest));
                return { kind: 'hash', hash };
            };
            /**
             * 按组提交远端清单（BUG-08）。返回实际尝试次数（供 R4 崩溃注入观测）。
             *
             * 收敛点**只有这一处**：`kind === 'conflict'` 且未到上限 ⇒ 重新观测取新期望值，
             * 用**同一批 committed + 同一份 baseline** 重算清单再试。`baseline` 在重试期间不许变
             * （它是本机真相，不因远端推进而改）。三次仍冲突就原样抛，绝不降级成无条件写。
             */
            const commitRemoteManifest = async (targetGroupId, entry) => {
                let observed = entry.observed;
                for (let attempt = 1; attempt <= MANIFEST_CAS_MAX_ATTEMPTS; attempt += 1) {
                    const expected = await resolveInitialManifestExpected(observed);
                    const next = buildRemoteManifest({
                        groupId: targetGroupId,
                        observed: observed?.status === 'ok' ? observed.manifest : null,
                        baseline: entry.baseline,
                        committed: entry.committed,
                        deviceId: entry.deviceId,
                        providerId: provider.id,
                        capabilitiesUsed: [...provider.capabilities],
                        at: nowIso(),
                        sections: entry.sections,
                    });
                    try {
                        const writeRes = await writeGuarded(provider, manifestKey, writeManifestV2(next), expected);
                        if (writeRes.degraded && writeRes.notice !== undefined) {
                            runNotices.add(writeRes.notice);
                        }
                        return attempt;
                    }
                    catch (error) {
                        const conflict = error instanceof SyncTransportError && error.kind === 'conflict';
                        if (!conflict || attempt === MANIFEST_CAS_MAX_ATTEMPTS)
                            throw error;
                        // 重观测：拿新 hash 与新清单，但 committed / baseline 一律不动。
                        const fresh = await observe();
                        if (fresh.status === 'corrupt')
                            throw error;
                        observed = fresh;
                    }
                }
                throw new SyncTransportError(`manifest CAS retries exhausted for group ${targetGroupId}`, {
                    kind: 'conflict',
                    retryable: false,
                    code: 'conflict',
                });
            };
            activeLocalChange = async (event) => {
                // 计划 §16.4 硬口径：加密分区不支持撤销
                if (event.encrypted)
                    return;
                if (currentTaskLedger === undefined) {
                    currentTaskLedger = {
                        txId: `tx-${(options.now ?? Date.now)()}-${randomUUID().slice(0, 8)}`,
                        seq: 0,
                        records: 0,
                    };
                }
                // 硬顺序：先写对象字节，后 append 记录，最后写 .done
                let beforeHash = event.beforeHash;
                if (event.beforeBytes !== undefined) {
                    beforeHash = await ledger.putBlob(event.beforeBytes);
                }
                currentTaskLedger.seq += 1;
                await ledger.appendRecord(currentTaskLedger.txId, {
                    seq: currentTaskLedger.seq,
                    txId: currentTaskLedger.txId,
                    at: nowIso(),
                    path: event.path,
                    ...(beforeHash === undefined ? {} : { beforeHash }),
                    ...(event.afterHash === undefined ? {} : { afterHash: event.afterHash }),
                    source: event.source,
                });
                currentTaskLedger.records += 1;
            };
            // BUG-08：PASS 任务先不 complete，等远端清单 CAS 提交成功后再落 done。
            const deferredTaskIds = [];
            try {
                const report = await runPending(queue, engine, {
                    deferCompletion: (taskId) => deferredTaskIds.push(taskId),
                    buildRequest: async (task) => {
                        await commitTaskLedger();
                        const req = await buildRequest(task);
                        lastRemoteByTask.set(task.id, req.remote);
                        // 把本轮的中止信号带进 `runSync`：执行器在**对象循环**里检查 `context.signal`
                        // （`executor.ts`），而 runner 只在任务之间检查。不带这一处，取消得等当前分区跑完
                        // —— 大分区（会话 / 插件数据）几十秒都不停，用户看到的就是「点了取消没反应」。
                        return runOptions.signal === undefined ? req : { ...req, signal: runOptions.signal };
                    },
                    onTaskSuccess: async (task, result) => {
                        await commitTaskLedger();
                        const remoteObs = lastRemoteByTask.get(task.id);
                        lastRemoteByTask.delete(task.id);
                        if (result.verdict !== 'PASS' || !result.baselineComplete)
                            return;
                        // pull 且远端没有 v2 清单 ⇒ 双方未达成一致（远端为空且本轮只读），不得写本机基线
                        if (result.direction === 'pull' && remoteObs?.status !== 'ok') {
                            if (remoteObs?.status === 'missing')
                                sawPullRemoteMissing = true;
                            return;
                        }
                        sawAnyNonPullOrRemoteOk = true;
                        const sectionId = sectionOfTask(task);
                        if (sectionId === null)
                            return;
                        const existingGroup = pendingByGroup.get(task.groupId);
                        const current = existingGroup?.localManifest ?? (await store.read(task.groupId));
                        // C3：执行器没上报落地记录 = 协议错误，绝不当成「本轮零落地」。
                        const landed = requireLandedObjects(result, task.id);
                        const computed = await computeNextBaseline(current, task.groupId, sectionId, landed, remoteObs);
                        const sections = { ...(existingGroup?.sections ?? {}) };
                        if (computed.digest !== undefined)
                            sections[sectionId] = computed.digest;
                        pendingByGroup.set(task.groupId, {
                            localManifest: computed.manifest,
                            // BUG-08：同一批落地记录必须原样留到收尾（412 重算要用它，不能拿清单反推）。
                            committed: [...(existingGroup?.committed ?? []), ...landed],
                            baseline: existingGroup?.baseline ?? (await store.read(task.groupId)),
                            observed: existingGroup?.observed ?? remoteObs,
                            sections,
                            deviceId: computed.deviceId,
                            wroteRemote: (existingGroup?.wroteRemote === true) || result.direction !== 'pull',
                        });
                    },
                    // 绑定「当前任务」的进度通道：执行器回调只会打到当前这条任务上（串行消费）。
                    attachProgress: (_task, progressReport) => {
                        activeProgress = progressReport;
                        return () => {
                            activeProgress = undefined;
                        };
                    },
                    ...(runOptions.maxTasks === undefined ? {} : { maxTasks: runOptions.maxTasks }),
                    ...(runOptions.signal === undefined ? {} : { signal: runOptions.signal }),
                });
                // 收尾顺序（BUG-08）：按组算远端新清单 → 条件写（CAS）→ 成功才落本机基线。
                // 写失败就不许 `store.write`：否则基线推进了、远端却没接受，下一轮按「远端未改」误判。
                let casAttempts = 1;
                for (const [targetGroupId, entry] of pendingByGroup.entries()) {
                    if (entry.wroteRemote && provider.capabilities.has('write')) {
                        casAttempts = Math.max(casAttempts, await commitRemoteManifest(targetGroupId, entry));
                    }
                    await store.write(targetGroupId, entry.localManifest);
                }
                const withAttempts = casAttempts > 1 ? { manifestCasAttempts: casAttempts } : {};
                const withNotices = runNotices.size > 0 ? { notices: [...runNotices] } : {};
                // 清单已提交成功，才把本轮 PASS 的任务落 done（BUG-08 的提交闭环）。
                for (const taskId of deferredTaskIds) {
                    await queue.complete(taskId);
                }
                if (sawPullRemoteMissing && !sawAnyNonPullOrRemoteOk && report.failed === 0 && report.retried === 0) {
                    return { ...report, remoteMissing: true, ...withAttempts, ...withNotices };
                }
                return { ...report, ...withAttempts, ...withNotices };
            }
            catch (error) {
                // 收尾失败（含 CAS 三次仍冲突）：这些任务绝不能留在 claimed 态，也不能记成成功。
                for (const taskId of deferredTaskIds) {
                    await queue.fail(taskId, toTaskError(classifyError(error)));
                }
                throw error;
            }
            finally {
                activeLocalChange = undefined;
                activeNotices = undefined;
                // BUG-10：最后一条任务若失败或被取消且已改写本机，必须在 finally 落 `.done`。
                await commitTaskLedger();
                // 墓碑事实只在「本轮执行前那份观测」有效：留着会被下一轮误当成当前远端。
                activeRemoteTombstones = undefined;
            }
        },
        observe,
        buildRequestFor: buildRequest,
        group(groupId) {
            const group = groups(groupId);
            if (group === undefined) {
                throw new SyncTransportError(`no sync group for ${groupId}`, {
                    kind: 'config',
                    retryable: false,
                    code: 'run-unknown-group',
                });
            }
            return group;
        },
        async baseline() {
            return await store.read(groupId);
        },
    };
}
/**
 * 给 `src/index.ts` 用的**同步** groups 工厂（index 那一行不能 await）。
 *
 * 构造期不读配置、不解析凭据：第一次 `run()` 才 `await makeSyncV2Runtime(options)`，
 * 之后把真正的 SyncGroup 换进缓存，后续 `runSync` 直接命中同一个实例（在飞去重才成立）。
 *
 * 代价（必须知道）：通道未配置时，错误发生在**第一轮同步**而不是装配期；表现为该轮任务失败
 * （`channel-unconfigured`，非可重试），不是「静默不干活」。要装配期就报错，用异步版
 * `makeSyncV2Runtime(...)`。
 */
export function makeLazySyncV2Groups(options) {
    const resolved = new Map();
    let initialised;
    return (groupId) => {
        const existing = resolved.get(groupId);
        if (existing !== undefined)
            return existing;
        const lazy = {
            groupId,
            mode: 'independent',
            async run(input) {
                initialised ??= makeSyncV2Runtime(options).catch((error) => {
                    initialised = undefined;
                    throw error;
                });
                const runtime = await initialised;
                const group = runtime.group(input.groupId);
                const result = await group.run(input);
                resolved.set(input.groupId, group);
                return result;
            },
        };
        return lazy;
    };
}
//# sourceMappingURL=runtime.js.map