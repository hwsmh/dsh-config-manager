import type { ExportAppliedSections, StateStoreDeps } from './apply-accounting.ts';
import type { ExecutedItem, ImportIneffectiveItem, ImportPlan, ImportResult } from '../core/types.ts';
import type { SectionData, SectionId } from '../schema/types.ts';
/**
 * `plan.items` 的 id → `adapter`（= 真分区 id）。
 *
 * 只认 `PlanItem.adapter`：**绝不**按 `itemId` 前缀反推分区（`plugins:install:xxx` 会误判，
 * R9）。plan 覆盖不到 `:finalize` / `:finalizeImport` 这类收尾项（它们不在 `plan.items` 里），
 * 那些项的分区只能来自 `ImportResult.executedSectionIds`（analyzer 已经算好的那份）。
 */
export declare function sectionOfPlanItem(plan: ImportPlan): ReadonlyMap<string, SectionId>;
/**
 * 把 executed 里「真的写了又失败」的项合成为 `ImportIneffectiveItem`（**只收映射得到分区的**）。
 *
 * 为什么只收可归属的：#155 的判据（`unlanded.ts`）只认 `sectionId`；把映射不到的项混进
 * 「精确 dirty 集合」会让调用方以为「只有这几个分区脏了」，而实际是整轮都不可证
 * （兜底口径在 `settleApplyOutcome` 里显式表达，不靠这个函数隐式夹带）。
 */
export declare function failedAsIneffective(plan: ImportPlan, executed: readonly ExecutedItem[], sectionOfItem: ReadonlyMap<string, SectionId>): ImportIneffectiveItem[];
/**
 * 部分落地收尾：**与 `settleLandedSections` 同一套内部步骤**
 * （`recordUnlandedAfterApply` → `clearApplyingSections` → `landedAfterUnlanded` → `exportApplied`）。
 *
 * 与成功路径唯一的区别：把 `unlanded` 一并回传，且它**就是**落盘那一份
 * （`recordUnlandedAfterApply` 的返回值）—— 不在调用方二次推导：报告说 A、盘上写 B
 * 会在下一轮变成「明明报过未落地却上行」的真事故。
 *
 * `failed` 与 `ineffective` 合成**一份**未生效项再结算：两份分开算等于给
 * `nextUnlandedSections` 两次不同的输入，清/留的判定会互相打架。
 */
export declare function settlePartialApply(deps: StateStoreDeps, applied: readonly SectionId[], ineffective: readonly ImportIneffectiveItem[], failed: readonly ImportIneffectiveItem[], exportApplied: ExportAppliedSections): Promise<{
    landed: Record<string, SectionData> | null;
    unlanded: SectionId[];
}>;
/** 引擎唯一调用点的入参（判定口径 / 结算口径 / 报告字段都在这里定，引擎只负责接线）。 */
export interface ApplyOutcomeInput {
    /** 状态文件依赖（与引擎同源的 stateDir / fsx / msg） */
    deps: StateStoreDeps;
    /** 本轮 autoApply 的分区（`apply.autoApply.map((r) => r.id)`） */
    applied: readonly SectionId[];
    plan: ImportPlan;
    result: ImportResult;
    /** `projectApplyReport(...).ineffective`（Importer 报的未生效项 + 卸载失败项） */
    ineffective: readonly ImportIneffectiveItem[];
    /** `rollbackOnError` 是否已关闭：只有关掉才可能「部分落地」；false 之外 ⇒ 与改造前逐字一致 */
    partialEnabled: boolean;
    exportApplied: ExportAppliedSections;
}
/** 结算结论：`landed` 给基线，其余三项直接进报告。 */
export interface ApplyOutcome {
    /** 真的发生了「写了又失败」（false ⇒ 基线照旧推进，与改造前同一条路径） */
    partial: boolean;
    /**
     * 重新导出的本机现状；null = 无法证明「基线 == 本机现状」⇒ 调用方不推进基线。
     * **partial 为 true 时它无意义**：fail-closed 清空 applied 后导出的是空集（`{}`），与「导出成功但零分区」
     * 无法区分 —— 调用方必须先看 `partial`，不能只看 `landed` 决定推不推基线（引擎侧 `:2037` 即如此短路）。
     */
    landed: Record<string, SectionData> | null;
    /** 未落地分区（= 落盘那一份，同一次计算；只有 partial 时出现） */
    unlanded?: SectionId[];
    /** 报告 `applied`（partial 时 = 真正干净落地的分区；其余情况 = 本轮应用过的，逐字不变） */
    applied: SectionId[];
    /** 报告 `ineffective`（partial 时 = 投影项 ∪ **可归属**的失败项；不可归属的只进结算，不进报告） */
    ineffective: ImportIneffectiveItem[];
    /** 只在本轮「证不出落地状态」时出现：一条与「部分成功」可区分的告警（缺省不出现） */
    warnings?: string[];
}
/**
 * 引擎侧结算：判定 partial → 选结算口径 → 给出报告字段。
 *
 * **判据**（计划 §4.5 只写了 `partialFailed` 而全文没定义它，这里把它钉死）：
 *  1. `failed.length > 0 && !rolledBack`：知道**哪一块**写了又失败 ⇒ 精确 dirty（不可归属的项另有保守兜底）；
 *  2. `failed.length === 0 && !ok`，或 `rolledBack`（`ImportResult.rollback !== null`）：整轮结构上失败
 *     （整体回滚 / 取消+保留已应用项）⇒ **不知道写了什么**。既不能当没事，也不能当成「已知的几块脏」：
 *     本轮 applied 全记未落地、既有扣留**一个都不清除**（复用 `hasUnattributedIneffective` 的兜底，
 *     不另写一套），报告 `applied: []`，并给一条与「部分成功」可区分的告警 —— 否则用户看到失败却
 *     从报告里读不出「其实一个都没落地」。**FE-2**：`rolledBack` 时 `executed` 里可能还留着回滚前的
 *     手术记录，但整体回滚已经把字节抹掉了，那份记录不再描述磁盘现状 ⇒ 一律按不可证处理（否则会把
 *     已经回滚掉的分区报成 `applied`）。
 *  3. 其余（`failed.length === 0 && ok && !rolledBack`）：干净轮次，直接转调 `settleLandedSections`。
 *
 * **FE-3**：支 1 也可能「一个分区都没落地」（`failed` 全不可归属 ⇒ applied 全扣），此时同样必须给告警 ——
 * 用户只看到 `ok:false` + 空 `applied`，读不出「一个都没落地」。判据统一成「干净落地集合为空」。
 *
 * `partialEnabled === false`（缺省 / `rollbackOnError: true`）时**直接转调**
 * `settleLandedSections`：既有行为不是「等价」而是**同一个实现**，`rollbackOnError` 缺省路径
 * 因而不可能被这次改造挪动哪怕一个字节。
 */
export declare function settleApplyOutcome(input: ApplyOutcomeInput): Promise<ApplyOutcome>;
