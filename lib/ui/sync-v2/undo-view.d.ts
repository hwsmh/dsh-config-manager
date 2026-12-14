/**
 * Sync 2.0 精确撤销（最近操作 → 预览 → 执行）纯逻辑层。
 *
 * 零 React / 零 Node 依赖，可被 node:test 直接覆盖。
 */
import type { SyncV2UndoView } from './read-models.ts';
import type { SyncV2Unavailable } from './availability.ts';
export type UndoSkipReason = SyncV2UndoView['skipped'][number]['reason'];
/** 是否存在可执行的恢复或删除项：全 skipped 的计划不允许点「确认撤销」。 */
export declare function canApplyUndoPlan(plan: SyncV2UndoView | null): boolean;
/** 跳过原因 → 同步字典键（闭集，漏项编译期报错）。 */
export declare const UNDO_SKIP_REASON_KEYS: Readonly<Record<UndoSkipReason, string>>;
/** 是否是三段式执行被盘面变更拒绝（409 plan-changed）。 */
export declare function isUndoPlanChanged(answer: SyncV2Unavailable): boolean;
/** 格式化事务路径摘要：最多展示前 2 条路径，超出返回剩余数。 */
export declare function summarizeUndoTxPaths(paths: readonly string[], objectCount: number): {
    readonly preview: string;
    readonly moreCount: number;
};
