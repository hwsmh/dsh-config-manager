import { createSyncGroup } from '../coordinator/sync-group.js';
import { createSectionExecutor, } from './executor.js';
export function makeSyncV2Groups(options) {
    const executor = createSectionExecutor({
        providers: options.providers,
        local: options.local,
        ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
        ...(options.getBaseline === undefined ? {} : { getBaseline: options.getBaseline }),
        ...(options.readBaseBytes === undefined ? {} : { readBaseBytes: options.readBaseBytes }),
        ...(options.onBaseBlob === undefined ? {} : { onBaseBlob: options.onBaseBlob }),
        ...(options.onLocalChange === undefined ? {} : { onLocalChange: options.onLocalChange }),
        ...(options.onConflict === undefined ? {} : { onConflict: options.onConflict }),
        ...(options.onPathConverged === undefined ? {} : { onPathConverged: options.onPathConverged }),
        ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
        ...(options.onNotice === undefined ? {} : { onNotice: options.onNotice }),
        // BUG-04：执行器只认一份静态形状，而事实是每轮的 ⇒ 用 getter 转发，
        // 每次读取都取当前那一轮的值（`facts === undefined` 时读取方按「无事实」保守拒绝）。
        ...(options.remoteTombstones === undefined
            ? {}
            : {
                remoteTombstones: {
                    get tombstones() {
                        return options.remoteTombstones?.()?.tombstones ?? {};
                    },
                    get minTombstoneGeneration() {
                        return options.remoteTombstones?.()?.minTombstoneGeneration ?? null;
                    },
                },
            }),
    });
    const groups = new Map();
    return (groupId) => {
        const existing = groups.get(groupId);
        if (existing !== undefined)
            return existing;
        const group = createSyncGroup({
            groupId,
            mode: options.mode ?? 'independent',
            providers: options.providers,
            executor,
        });
        groups.set(groupId, group);
        return group;
    };
}
//# sourceMappingURL=groups.js.map