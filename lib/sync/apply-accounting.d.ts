import type { SyncState } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { ImportIneffectiveItem } from '../core/types.ts';
import type { SectionData, SectionId } from '../schema/types.ts';
/** 只碰状态文件的依赖（标记的写 / 摘 / 收敛）。 */
export interface StateStoreDeps {
    stateDir: string;
    fsx: SnapshotFs;
    msg: MsgFunc;
}
/**
 * 重新导出「应用到本机之后的分区现状」的回调（引擎侧实现：adapter.export + 脱敏）。
 * 返回 null = 有分区导出失败 ⇒ 无法证明「基线 == 本机现状」。
 */
export type ExportAppliedSections = (ids: readonly SectionId[]) => Promise<Record<string, SectionData> | null>;
/** 残留收敛的结论：`recovered` 空 = 没有崩溃残留（不影响任何判定）。 */
export interface ApplyingConvergence {
    /** 收敛掉的残留 = `dropped + unlanded`（排序后） */
    recovered: SectionId[];
    /** 本机已与基线一致 ⇒ **已真正落地**，直接丢弃（A-2：这类残留不该再扣着分区） */
    dropped: SectionId[];
    /** 无法证明已落地 ⇒ 并入 `unlandedSections`（fail-closed） */
    unlanded: SectionId[];
    /** 给用户看的告警行（只有真收敛了才有；调用方必须塞进报告） */
    warning?: string;
    /** A-5：状态写盘失败 ⇒ 判定只在内存生效、盘面未收敛（调用方仍必须给出结构化返回） */
    writeFailed?: boolean;
    /** 收敛后（dryRun 下 = 「将会是」）的状态；读不到状态时 undefined */
    state?: SyncState;
    /**
     * ADV2-B-1：`load()` 读不到状态（sync-state.json 损坏/截断/schema 不认识）⇒ 判定权交给调用方：
     * pull / merge / previewMerge 必须据此给出**结构化**返回（`state-read-failed`），
     * 既不许在这里抛裸异常，也不许把「没读过」当成「确知为空」继续走远端调用。
     */
    stateReadFailed?: boolean;
}
/** 残留收敛的可选开关。 */
export interface ConvergeOptions {
    /** 只判定、不写盘（preview / merge 这类零写入入口）；返回的 `state` 是内存里的收敛形态 */
    dryRun?: boolean;
    /** 重新导出本机分区现状（判定「已真正落地」用）；缺省 ⇒ 证明不了 ⇒ 一律按未落地 */
    exportApplied?: ExportAppliedSections;
}
/**
 * apply **之前**落盘「本轮要写的分区」。并集语义：上轮崩溃留下的标记绝不被本轮覆盖掉
 * （覆盖 = 顺手抹掉残余证据，正是本票要堵的那个洞）。它由本轮结算或 `convergeApplyingResidue` 收尾。
 *
 * 返回**本轮新增**的那部分（= 写盘前不存在的 id）：失败回滚时只许摘掉这些，
 * 上一轮的残留必须留着继续 fail-closed（见 `clearApplyingSections` 的 `only` 参数）。
 *
 * 写盘失败**必须抛**（调用方据此不开始写配置）：标记没落盘就动配置 = 窗口还在。
 */
export declare function markApplyingSections(deps: StateStoreDeps, sections: readonly SectionId[]): Promise<SectionId[]>;
/**
 * 摘掉标记：**只减**，减哪些由调用方点名。
 *
 * - 成功路径传 `applied`（这轮真的写完并记完账 ⇒ 连上一轮的残留一起解除）；
 * - 失败但**回滚已被证明完整**时只传 `markApplyingSections` 返回的「本轮新增」——
 *   上一轮残留不是这轮回滚能证明的东西，留着继续 fail-closed；
 * - 回滚没被证明完整 ⇒ 一个都不摘（标记留着，下次读状态入口收敛成未落地）。
 *
 * 清理失败不抛：清不掉的后果是「保守侧」（下次读状态入口把它收敛成 unlanded），
 * 绝不让一次清理把已经成功的应用结果打成异常。
 */
export declare function clearApplyingSections(deps: StateStoreDeps, only: readonly SectionId[]): Promise<void>;
/**
 * issue #178：本轮之后的「连续未落地轮数」。
 *
 * 判据（与 `nextUnlandedSections` 同一条时间轴，不另造口径）：
 *  - 本轮结算后**仍在**未落地集合里 ⇒ 轮数 +1（它这一轮又没落地）；
 *  - 不在集合里 ⇒ **删键**（干净落地 / 不再跟踪），绝不写 0 —— `{"plugins": 0}` 与「从未记过」
 *    在判定层是两种结论，盘上只留「有轮数」一种形状；
 *  - 集合为空 ⇒ 整表 `undefined`（`sync-state.ts` 的 `withoutEmptyLists` 因此不写这个键）。
 *
 * 为什么「本轮没碰过的分区」也要 +1：`nextUnlandedSections` 会保留它们（没碰过就证不了完整），
 * 而基线同样没为它们推进 —— 「连续未落地轮数」数的正是「基线停了几轮」，不是「失败了几次」。
 *
 * 纯函数：不读盘、不写盘，直接吃 `SyncState` 里的两件事实。
 */
export declare function nextUnlandedRounds(prev: Partial<Record<SectionId, number>> | undefined, unlanded: readonly SectionId[]): Partial<Record<SectionId, number>> | undefined;
/**
 * 成功路径的「落地记账」：先记未落地（按未生效项收窄），**再**摘 applying 标记，最后导出本机现状。
 *
 * 返回 null = 重新导出失败 ⇒ 调用方**不推进基线**（远端指针保持原值，下一轮重新合并收敛）。
 */
export declare function settleLandedSections(deps: StateStoreDeps, applied: readonly SectionId[], ineffective: readonly ImportIneffectiveItem[] | undefined, exportApplied: ExportAppliedSections): Promise<Record<string, SectionData> | null>;
/**
 * 崩溃残留收敛（**唯一**入口，五个读状态入口共用）：
 *  - 残留分区本机已与基线一致 ⇒ **已真正落地**，直接丢弃（A-2：否则「重新合并到干净落地后自动解除」
 *    永远不可达 —— 没人再写 `unlandedSections`，已落地的分区被永久扣死）；
 *  - 证明不了 ⇒ 并进 `unlandedSections` 并清空标记（fail-closed），下一轮推送必然扣下它们。
 *
 * 写盘走 `updateSyncStateKeys`：**写前重读**、只覆盖自己那两个键（A-3，别抹掉并发写者的
 * `pendingMerge` / `sections`），并在进程内串行链上执行。
 *
 * `dryRun` 只判定不写盘（A-4：preview 与 merge 是零写入入口）；返回值里的 `state` 仍是
 * 「收敛后会是什么样」，好让预览与真实推送同口径。
 *
 * 读不到状态（文件损坏 / 截断）⇒ 返回空并 **`stateReadFailed:true`**：错误由调用方按
 * **结构化结果**处理（`push-skip.ts` 的 `state-read-failed` 一族），这里绝不抢先抛一个裸异常
 * 把判定权拿走，也绝不让调用方把「没读过」误当成「确知为空」。
 * 写盘失败（A-5）⇒ 判定留在内存、`writeFailed:true` + 告警，**绝不裸抛**（EPERM 不得打断 push/preview）。
 */
export declare function convergeApplyingResidue(deps: StateStoreDeps, load: () => Promise<SyncState>, opts?: ConvergeOptions): Promise<ApplyingConvergence>;
