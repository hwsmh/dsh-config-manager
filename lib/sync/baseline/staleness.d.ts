/**
 * issue #178：基线（祖先）过旧时「跟随远端删除」静默失效 —— 判定层（纯函数、零 I/O）。
 *
 * 事故形态：远端删掉了某个插件，本机的「跟随远端删除」只对**基线里那一版**的条目生效。若某个分区
 * 的基线因为连续未落地一直没被推进（记账见 `unlanded.ts`，恒扣见 `push-skip.ts`），基线就停在更早
 * 的那一版 —— 远端那次删除落在基线之后，本机既不删也不提示。用户看到的是「两边都说同步成功，
 * 插件却还在」。
 *
 * 这一层只回答一个问题：**这一轮还能不能信「跟随删除」**。判据只有一条 —— 存在分区在最近若干轮里
 * **连续未落地**，且连续轮数 ≥ `BASELINE_STALE_MIN_ROUNDS`。
 *
 * 三条纪律：
 *  1. **只判不修**：不提供「重建基线」入口（重建会丢本机插件）。本模块只产出事实，不动盘面。
 *  2. **不猜**：「读不到」与「没问题」是两件事。轮次不足以证明干净时输出 `undefined`，绝不回落成
 *     `false` —— 回落等于把未知冒充成「本轮跟随删除可信」，正是本票要消灭的那种静默。
 *  3. **口径只此一份**：阈值与连续性算法都在这里，引擎与面板不许各自再数一遍。
 *
 * 为什么单独成模块：`sync-engine.ts` 已顶在体量棘轮上限，而这段判定与 IO、与引擎状态都无关
 * （参照 `unlanded.ts` / `pending-merge.ts` 的分层理由）。
 */
import type { SectionId } from '../../schema/types.ts';
import type { SyncState } from '../sync-state.ts';
/**
 * 过期阈值：某分区**连续未落地轮数 ≥ 2** 才算基线过期。
 *
 * 为什么不是 1：单独一轮未落地是正常重试路径（写失败 / 插件装不上，下一轮就会重来），把它报成
 * 「基线过期」只是噪声；连续两轮则说明这个分区**根本没在往前推**，基线必然停在旧版本上。
 */
export declare const BASELINE_STALE_MIN_ROUNDS = 2;
/**
 * 一轮的未落地观测 = `sync-state.json` 某一轮的样子。
 *
 * 只取判定需要的那个字段（`Pick`），因此调用方可以把 `loadSyncState()` 的返回值、或者历史里带
 * 同名字段的一条记录**直接传进来**，不必为判定改 `SyncState` / `AutosyncHistoryEntry` 的形状。
 */
export type UnlandedRound = Pick<SyncState, 'unlandedSections'>;
/** 判定输入。 */
export interface BaselineStalenessInput {
    /** 当前盘面（`loadSyncState()` 的读取结果）。`undefined` / `null` = 读不到。 */
    readonly state?: UnlandedRound | null | undefined;
    /**
     * 逐轮观测，**按时间升序**（末尾 = 最近一轮）。
     *
     * 提供且非空 ⇒ 只按它判定（`state` 不参与，避免两处口径打架）；末尾一项必须就是最近一轮。
     * `undefined` / `null` / 空数组 = 没有历史轮次可看。
     */
    readonly rounds?: readonly UnlandedRound[] | null | undefined;
}
/** 过期分区及其连续未落地轮数。 */
export interface StaleSection {
    readonly id: SectionId;
    /** 从最近一轮往前数的连续未落地轮数（≥ 阈值） */
    readonly rounds: number;
}
/**
 * 判定的可观测摘要（**全部是事实**，不含人话文案）。
 *
 * 为什么不在这里拼句子：文案由面板侧的字典键决定（含 zh/en 两套），判定层只负责给出
 * `stale` / 分区 / 轮数 / 阈值这几件可核对的事实，避免同一句话在两层各写一遍。
 */
export interface BaselineStalenessSummary {
    readonly status: 'stale' | 'fresh' | 'unknown';
    /** 参与判定的轮数（0 = 一轮都没有，判定即未知） */
    readonly rounds: number;
    /** 本次判定使用的阈值（回传便于界面/日志说清「≥ N 轮才算过期」） */
    readonly threshold: number;
    /** 观测到的最大尾部连续未落地轮数（含未达阈值的；最近一轮干净 = 0） */
    readonly maxRounds: number;
}
/** 判定结果。 */
export interface BaselineStaleness {
    /**
     * `true` = 基线过期（本轮「跟随远端删除」不可信）；
     * `false` = 已证明没过期；
     * `undefined` = **未知**（读不到输入 / 轮次不足以证明干净）—— 绝不当作「没问题」。
     */
    readonly stale: boolean | undefined;
    /** 达到阈值的分区，按轮数降序、id 升序（顺序稳定，便于测试与台账比对）。 */
    readonly sections: readonly StaleSection[];
    readonly summary: BaselineStalenessSummary;
}
/**
 * 判定基线是否过期。
 *
 * 纯函数：不读盘、不写盘、不改入参。
 */
export declare function evaluateBaselineStaleness(input: BaselineStalenessInput): BaselineStaleness;
