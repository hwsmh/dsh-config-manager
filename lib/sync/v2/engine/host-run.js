import { readSyncConfig } from '../../sync-config.js';
import { SyncTransportError } from '../../transport.js';
import { isHostChannelEncrypted } from './host-diff.js';
import { makeSyncV2Runtime } from './runtime.js';
/** 入队至少要一个分区：缺省猜「全部」就是替用户决定动哪些分区。 */
function assertSections(intent) {
    if (intent.sections.length === 0) {
        throw new SyncTransportError('sync intent requires at least one section', {
            kind: 'config',
            retryable: false,
            code: 'sections-required',
        });
    }
}
export function createSyncV2RunHost(options) {
    // 拆开注入项：`runtimeFactory` 与 `onV2Active` 只属于本层，不该被当运行时配置往下传。
    const { runtimeFactory, onV2Active, ...runtimeOptions } = options;
    const factory = runtimeFactory ?? ((runtimeOptions) => makeSyncV2Runtime(runtimeOptions));
    let initialised;
    let cachedFingerprint;
    let running = false;
    let activeController = null;
    const computeFingerprint = async () => {
        // 测试注入了自定义 runtimeFactory 时，沿用原先「成功即复用」语义，避免破坏纯桩测试。
        if (runtimeFactory !== undefined)
            return undefined;
        const readConfig = runtimeOptions.readConfig ?? ((dir) => readSyncConfig(dir));
        const cfg = await readConfig(runtimeOptions.syncDir).catch(() => null);
        const encrypted = await isHostChannelEncrypted({
            syncDir: runtimeOptions.syncDir,
            credentials: runtimeOptions.credentials,
            ...(runtimeOptions.readConfig === undefined ? {} : { readConfig: runtimeOptions.readConfig }),
        }).catch(() => false);
        return JSON.stringify({ cfg, encrypted });
    };
    const runtime = async () => {
        const fingerprint = await computeFingerprint();
        if (initialised !== undefined && (fingerprint === undefined || fingerprint === cachedFingerprint)) {
            return initialised;
        }
        cachedFingerprint = fingerprint;
        const pending = factory(runtimeOptions);
        initialised = pending;
        // 失败不缓存：`channel-unconfigured` / `encrypted-channel-unsupported` 是用户改配置就能修好的状态，
        // 缓存住它等于要求用户重启宿主；重置后下一次调用会重新读配置。
        void pending.catch(() => {
            if (initialised === pending) {
                initialised = undefined;
                cachedFingerprint = undefined;
            }
        });
        return pending;
    };
    return {
        async enqueue(intent) {
            assertSections(intent);
            const resolved = await runtime();
            return await resolved.enqueue(intent);
        },
        async runOnce(runOptions = {}) {
            // 先进位再 await：并发的第二次调用必须在**初始化期间**就看到「有轮在跑」。
            if (running)
                return { kind: 'busy' };
            running = true;
            const controller = new AbortController();
            activeController = controller;
            const externalSignal = runOptions.signal;
            const onExternalAbort = () => {
                controller.abort();
            };
            if (externalSignal !== undefined) {
                if (externalSignal.aborted)
                    controller.abort();
                else
                    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
            }
            try {
                onV2Active?.();
                const resolved = await runtime();
                const report = await resolved.runOnce({
                    ...(runOptions.maxTasks === undefined ? {} : { maxTasks: runOptions.maxTasks }),
                    signal: controller.signal,
                });
                return { kind: 'ran', report };
            }
            finally {
                if (externalSignal !== undefined) {
                    externalSignal.removeEventListener('abort', onExternalAbort);
                }
                if (activeController === controller)
                    activeController = null;
                running = false;
            }
        },
        abort() {
            activeController?.abort();
        },
        isRunning: () => running,
    };
}
//# sourceMappingURL=host-run.js.map