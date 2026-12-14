import type { SectionId } from '../schema/types.ts';
/** 分组只需要这两个字段（`SyncConfirmItem` 天然满足）。 */
export interface SyncGroupableItem {
    adapter: string;
    severity: 'info' | 'warning' | 'error';
}
export type SyncConfirmGroupKey = SectionId | 'danger' | 'unknown';
export interface SyncConfirmGroup<T extends SyncGroupableItem = SyncGroupableItem> {
    key: SyncConfirmGroupKey;
    /** 组内项：保持输入顺序（稳定，不重排计划项） */
    items: T[];
    /** `key === 'danger'`（需逐项确认组）—— 界面据此禁用组内批量 */
    danger: boolean;
}
/** 按分区聚合差异项；顺序 = SECTION_IDS（applyOrder）→ unknown → danger，空组不产出。 */
export declare function groupSyncConfirmItems<T extends SyncGroupableItem>(items: readonly T[]): SyncConfirmGroup<T>[];
/**
 * 组内可批量决策的条数（组头两枚「本组全部…」按钮的禁用判据）。
 *
 * 判据由调用方传入（`isBulkDecidable`）—— 不在 ui 层复制一份「什么算可批量」：
 * 那份规则的唯一事实源在 `src/client/sync/sync-view.ts`。危险组恒 0（那类项只能逐项看）。
 */
export declare function countBulkDecidable<T extends SyncGroupableItem>(group: SyncConfirmGroup<T>, isDecidable: (item: T) => boolean): number;
