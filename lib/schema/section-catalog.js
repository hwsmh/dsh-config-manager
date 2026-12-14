import { isAutoSyncEligible } from '../sync/auto-apply-sections.js';
import { riskTierOf } from '../sync/risk.js';
import { OPT_IN_SYNC_SECTIONS } from '../sync/sync-selection.js';
/**
 * 同步分区目录：`portable` 分区 ∪ 显式可选的同步分区（保序，顺序 = 入参 adapter 顺序）。
 *
 * 返回值新数组、新对象；不修改入参、不读盘、零 ctx —— 同一 adapter 列表恒得同一结果。
 */
export function buildSyncSectionCatalog(adapters) {
    return adapters
        .filter((a) => a.portability === 'portable' || OPT_IN_SYNC_SECTIONS.includes(a.id))
        .map((a) => ({ id: a.id, displayName: a.displayName, portability: a.portability, defaultIncluded: a.defaultIncluded, riskTier: riskTierOf(a.id) ?? 'high', autoSyncEligible: isAutoSyncEligible(a.id) }));
}
//# sourceMappingURL=section-catalog.js.map