import type { SectionId } from '../schema/types.ts';
import type { ConflictViewItem } from './types.ts';
export type ConflictGroupKey = SectionId | 'danger' | 'unknown';
export interface ConflictGroupView {
    key: ConflictGroupKey;
    /** 组内项：保持输入顺序（稳定） */
    items: ConflictViewItem[];
    /** `key === 'danger'`（可执行面组）—— 界面据此渲染组内批量与逐项徽章 */
    danger: boolean;
}
/** 按分区聚合冲突视图项；顺序 = SECTION_IDS（applyOrder）→ unknown → danger，空组不产出。 */
export declare function groupConflictViews(items: readonly ConflictViewItem[]): ConflictGroupView[];
/**
 * 组内未决条数（组头的「N 项未决」用它）。
 *
 * 口径与 `ConflictCollector.unresolved()` 逐字一致：`resolution` 为 `null`（= 决策表里没有）
 * 或 `'review'`（留在稍后再定）都算未决 —— 两处若分开算，组头与「下一步」闸门就会各说一套。
 */
export declare function pendingConflictCount(items: readonly ConflictViewItem[]): number;
