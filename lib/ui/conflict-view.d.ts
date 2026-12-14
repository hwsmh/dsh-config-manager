/**
 * 冲突决策收集（规范 §11，m6-ui）。
 *
 * 输入：ImportPlan.items 中的 Conflict 项（目标存在且不同）。
 * 输出：逐项决策 Keep Current / Use Imported / Review，转为 core ImportDecisions.resolutions。
 *
 * 纯逻辑：只收集用户选择，不触碰 core；未决（review/未选）项在预览时如实展示。
 * 分组只影响显示顺序，另见 `conflict-groups.ts`；本文件只维护决策表。
 */
import type { ImportPlan, ItemResolution, PlanItem } from '../core/types.ts';
import type { ConflictViewItem } from './types.ts';
export declare class ConflictCollector {
    private readonly plan;
    private readonly decisions;
    constructor(plan: ImportPlan);
    /** 需要用户决策的冲突项（kind === 'Conflict'） */
    get conflicts(): PlanItem[];
    /**
     * 「不含需逐项确认项」的冲突集合：**排除 `severity === 'error'`**（计划 §3p.1）。
     *
     * 为什么排除：`severity:'error'` 在冲突集合里只有一种来源 —— `extras` 危险目标（写下去会改
     * 启动行为 / 会被执行）。敏感文件名**不在这里**：它们是 `kind:'Error'`（计划阶段被
     * `isSensitiveFileName` 判成只读错误，永不写），连 `conflicts` 都进不来。
     * **自 2026-11-28 起危险目标重新是可决策项**（`kind:'Conflict'`）：
     * 决策页顶部批量按钮显式带 `includePerItem:true` 才覆盖它们，本 getter 只保留「默认作用面」
     * 这一层语义（其它调用方行为不变），不再表达「不可决策」。逐项 `resolve()` 不受影响。
     */
    get batchEligible(): PlanItem[];
    /** 设置某项决策；未出现在冲突列表中的 id 忽略并返回 false */
    resolve(itemId: string, resolution: ItemResolution): boolean;
    /** 批量决策（keepCurrent / useImported）—— P0-③ 批量操作。
     *
     *  默认作用面 = `batchEligible`（排除 `severity:'error'`）；`opts.includePerItem === true` 时
     *  作用面 = **全部**冲突项 —— 决策页顶部「全部…」按钮的语义：**用户明确点击**才覆盖危险目标
     *  （2026-11-28 拍板）。写入仍按逐项 resolution 走（`decidedBy:'item'`），不靠
     *  `strategy:'replace'` 隐式放行；逐项确认仍是最小粒度。返回实际决策的项数。 */
    resolveAll(resolution: Extract<ItemResolution, 'keepCurrent' | 'useImported'>, opts?: {
        includePerItem?: boolean;
    }): number;
    /** 只对给定 id 决策（组内批量用）：未知 / 重复 id 忽略，返回实际决策数。 */
    resolveMany(ids: readonly string[], resolution: Extract<ItemResolution, 'keepCurrent' | 'useImported'>): number;
    /** 单项当前决策（未决策返回 null） */
    decisionOf(itemId: string): ItemResolution | null;
    /** 仍未解决（review 或未决策）的冲突项 */
    unresolved(): PlanItem[];
    get hasUnresolved(): boolean;
    /** 转 core 决策表（供 createImportPlan / executeImportPlan 使用） */
    toResolutions(): Record<string, ItemResolution>;
    /** 构造视图项列表（React 绑定用）：含当前/导入摘要占位 */
    viewItems(): ConflictViewItem[];
}
