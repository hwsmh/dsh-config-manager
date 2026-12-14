import type { MsgFunc } from './msg-types.ts';
import type { PlanItem, SessionCompareRow } from './types.ts';
/** 返回被改判成 Skip 的条数（供调用方/测试核对，不参与任何计数口径）。 */
export declare function markSessionVerdicts(planItems: readonly PlanItem[], rows: readonly SessionCompareRow[], msg: MsgFunc): number;
