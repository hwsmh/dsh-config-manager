import type { SyncV2TaskRow } from './read-models.ts';
/** 三类需要人看的计数（`warn`/`running` 不单列：前者并入失败提示，后者由进度条表达）。 */
export interface SyncTaskLogCounts {
    readonly ok: number;
    readonly fail: number;
    readonly skip: number;
}
/** 一个任务的日志视图：原始行 + 三类计数 + 三枚展示字形。 */
export interface SyncTaskLogView {
    readonly lines: readonly string[];
    readonly counts: SyncTaskLogCounts;
    /** 行首字形（与导入页同一套，便于对照原始日志）：`✓ / ✗ / –`。 */
    readonly glyphs: {
        readonly ok: string;
        readonly fail: string;
        readonly skip: string;
    };
}
/**
 * 任务行 → 日志视图；没有日志时 `null`（不渲染折叠头）。
 *
 * `warn`（⚠）**并入 `fail`** 的展示位置：两者都是「这一项有问题，去看」。
 * 分开列会让表头出现「⚠ 2 · ✗ 0」，而用户要判断的是「有没有要处理的」，不是分类学。
 */
export declare function taskLogView(row: Pick<SyncV2TaskRow, 'log'>): SyncTaskLogView | null;
