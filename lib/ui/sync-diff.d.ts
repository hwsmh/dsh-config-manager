import type { SyncV2DiffClass, SyncV2DiffEntry, SyncV2DiffView } from './sync-v2/read-models.ts';
/** 筛选项：`all` + 数据面的六类（顺序即展示顺序）。 */
export declare const SYNC_DIFF_FILTERS: readonly ["all", "local-only", "remote-only", "both", "new", "conflict", "unknown"];
/** 筛选值。 */
export type SyncDiffFilter = (typeof SYNC_DIFF_FILTERS)[number];
/** 是否是合法筛选值（用于拒绝外部传入的脏值，不静默退回 `all`）。 */
export declare function isSyncDiffFilter(value: unknown): value is SyncDiffFilter;
/** 一枚筛选项：类别 id + 该类的真实条目数。 */
export interface SyncDiffFilterItem {
    readonly id: SyncDiffFilter;
    readonly count: number;
}
/**
 * 筛选项与计数（`all` 的计数取宿主给的 `total`，不把六类相加）。
 *
 * 为什么不相加：宿主如果哪天少报一类，相加会得到「比 total 小」的第二个数字，界面上就是两个
 * 互相打架的总数。`total` 只有一个来源。
 */
export declare function diffFilterItems(view: SyncV2DiffView): SyncDiffFilterItem[];
/**
 * 界面上真正要渲染的筛选项：`all` 恒在；**某一类计数为 0 时不出那一枚 chip**。
 *
 * 依据 `AGENTS.md` §2「界面只留能改变用户决定的信息」：一枚计数恒为 0 的筛选按钮点下去
 * 只会得到「这一类没有条目」，它不改变任何决定，只是占位。
 * 文案键与分组能力都保留 —— 引擎哪天开始产这一类，它自己就出现了。
 *
 * `diffFilterItems` 仍给全量（含 0），那是「有哪些类」的完整事实，供断言与排查用。
 */
export declare function visibleDiffFilterItems(view: SyncV2DiffView): SyncDiffFilterItem[];
/** 一个类别分组（`unknown` 与其它类同权：它自己就是一组）。 */
export interface SyncDiffGroup {
    readonly cls: SyncV2DiffClass;
    readonly entries: readonly SyncV2DiffEntry[];
}
/**
 * 按当前筛选切分组。
 *
 * - `filter === 'all'`：按 `SYNC_V2_DIFF_CLASSES` 的**固定顺序**给出**非空**组（空类不占版面）；
 * - `filter` 为某一类：只返回那一组（可能为空 —— 那就交给 `diffEmpty` 说 `filter-empty`）。
 *
 * `unknown` 永远不会被并进 `both` / `local-only` / `remote-only`：它不是「差不多」，是「判不了」。
 */
export declare function diffGroups(view: SyncV2DiffView, filter: SyncDiffFilter): SyncDiffGroup[];
/**
 * 空态的两种语义；`null` = 有内容可看。
 *
 * `no-diff` 只在 `total === 0` 时成立 —— 那是「引擎查过，确实没有差异」（`available:true` 的空数组），
 * 与「读不出」（`available:false`）是两件事，后者由信封分支负责说，不走这里。
 */
export type SyncDiffEmpty = 'no-diff' | 'filter-empty';
/** 判断当前筛选下该显示哪种空态。 */
export declare function diffEmpty(view: SyncV2DiffView, filter: SyncDiffFilter): SyncDiffEmpty | null;
/** 「无法判定」的条目数（决定要不要出那条诚实提示；0 就不出）。 */
export declare function diffUnknownCount(view: SyncV2DiffView): number;
/** 将对象路径拆成「目录前缀（含末尾分隔符）」与「文件名」，便于列表弱化目录、突出文件名。 */
export declare function splitDiffPath(path: string): {
    readonly dir: string;
    readonly name: string;
};
