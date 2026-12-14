import { createBaselineStore } from './baseline-store.js';
import { createSyncV2DiffSource } from './diff-source.js';
/** 组装差异源：基线自建，扫描/加密/远端观测由宿主注入。 */
export function createLocalDiffDeps(options) {
    const baseline = options.baseline ?? createBaselineStore({
        syncDir: options.syncDir,
        ...(options.now === undefined ? {} : { now: options.now }),
    });
    return createSyncV2DiffSource({
        scanLocal: options.scanLocal,
        observeRemote: options.observeRemote,
        encrypted: options.encrypted,
        baseline,
        ...(options.maxDropRatio === undefined ? {} : { maxDropRatio: options.maxDropRatio }),
    });
}
//# sourceMappingURL=local-diff-deps.js.map