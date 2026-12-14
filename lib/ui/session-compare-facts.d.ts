/**
 * 会话逐条比对（P3）的显性事实层 —— 框架无关、node 可测。
 *
 * 为什么需要一层：导入是以包为准的**恢复**（replace），不是追加合并（K1：双机日常同步
 * 走同步通道）。于是「本机这条对话在导出之后又聊了 40 轮」这件事，用户必须在按下
 * 「确认导入」前看见 —— 而且必须看见**数字**，不是一句「可能有差异」。
 *
 * 三条纪律：
 *  - 缺省 ≠ 一致：没有 `sessionCompare`（旧包 / 没选会话分区 / 适配器不提供）时返回 null，
 *    调用方不得把 null 渲染成「全部一致」；
 *  - 只报可判定的量：compared / 五态计数 / 会覆盖的条数 / 包内缺的附件 —— 全部来自
 *    `core/session-compare.ts` 的纯函数，这里不重新判定；
 *  - 文案键在 locale 字典里（本模块只给键名），组件不拼自然语言。
 */
import type { ImportAnalysis, PlanItem } from '../core/types.ts';
/** 展示用五态（`new` 在文案里叫「本机没有」，键名统一用 fresh 以免与 JS 关键字混淆）。 */
export type SessionCompareDisplayVerdict = 'identical' | 'packAhead' | 'localAhead' | 'diverged' | 'fresh' | 'unreadable';
export interface SessionCompareFacts {
    /** 真正比对过的会话条数（不含 skipped） */
    compared: number;
    /** 因预算未比对的条数（>0 时必须说出来：未比对不代表一致） */
    skipped: number;
    counts: Record<SessionCompareDisplayVerdict, number>;
    /** 导入会覆盖掉的本机内容（localAhead + diverged 两类之和） */
    overwrite: {
        units: number;
        events: number;
    };
    /** 包内会话引用到的附件数（0 = 这些会话没有附件） */
    attachmentsReferenced: number;
    /** 被引用但**包内没有**的附件 id（恢复后会缺图） */
    attachmentsMissing: string[];
    /** 有内容会丢（覆盖或附件缺失）—— 只有它为真时确认页才需要那条红字 */
    lossy: boolean;
}
/** 分析结果 → 事实；没有比对结果（旧包 / 未选会话）时返回 null。 */
export declare function sessionCompareFactsFromAnalysis(analysis: Pick<ImportAnalysis, 'sessionCompare'> | null | undefined): SessionCompareFacts | null;
/**
 * 计划项 → 事实（`/plan` 之后只有计划、没有分析时的同一口径）。
 *
 * 只看带 `sessionVerdict` 的项：没有该字段说明这一项没参与比对（不是「一致」）。
 */
export declare function sessionCompareFactsFromPlan(items: readonly PlanItem[]): SessionCompareFacts | null;
/** 五态 → 字典键（组件只做 key → 文案，禁渲染裸枚举，见 AGENTS.md「兼容性评分」条）。 */
export declare function sessionCompareVerdictKey(verdict: SessionCompareDisplayVerdict): string;
/** 逐条明细里「必须让用户看见」的那些行（覆盖/分叉/读不出），按严重度排。 */
export declare function sessionCompareAttentionRows(analysis: Pick<ImportAnalysis, 'sessionCompare'> | null | undefined): {
    unitId: string;
    verdict: SessionCompareDisplayVerdict;
    localAheadBy: number;
}[];
