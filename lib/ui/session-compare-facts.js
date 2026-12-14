import { countSessionVerdicts, overwriteExposure } from '../core/session-compare.js';
const ZERO_COUNTS = {
    identical: 0, packAhead: 0, localAhead: 0, diverged: 0, fresh: 0, unreadable: 0,
};
function countsOf(rows) {
    const raw = countSessionVerdicts(rows);
    const out = { ...ZERO_COUNTS };
    out.identical = raw.identical;
    out.packAhead = raw.packAhead;
    out.localAhead = raw.localAhead;
    out.diverged = raw.diverged;
    out.fresh = raw.new;
    out.unreadable = raw.unreadable;
    return out;
}
/** 分析结果 → 事实；没有比对结果（旧包 / 未选会话）时返回 null。 */
export function sessionCompareFactsFromAnalysis(analysis) {
    const compare = analysis?.sessionCompare;
    if (compare === undefined || compare === null)
        return null;
    const rows = compare.rows ?? [];
    const overwrite = overwriteExposure(rows);
    const missing = compare.attachmentsMissing ?? [];
    return {
        compared: rows.length,
        skipped: compare.skipped ?? 0,
        counts: countsOf(rows),
        overwrite,
        attachmentsReferenced: compare.attachmentsReferenced ?? 0,
        attachmentsMissing: missing,
        lossy: overwrite.units > 0 || missing.length > 0,
    };
}
/**
 * 计划项 → 事实（`/plan` 之后只有计划、没有分析时的同一口径）。
 *
 * 只看带 `sessionVerdict` 的项：没有该字段说明这一项没参与比对（不是「一致」）。
 */
export function sessionCompareFactsFromPlan(items) {
    const rows = items
        .filter((item) => item.sessionVerdict !== undefined)
        .map((item) => ({
        unitId: item.unitId ?? item.id,
        verdict: item.sessionVerdict.verdict,
        packEvents: item.sessionVerdict.packEvents,
        localEvents: item.sessionVerdict.localEvents,
        ...(item.sessionVerdict.localAheadBy === undefined ? {} : { localAheadBy: item.sessionVerdict.localAheadBy }),
        ...(item.sessionVerdict.packAheadBy === undefined ? {} : { packAheadBy: item.sessionVerdict.packAheadBy }),
    }));
    if (rows.length === 0)
        return null;
    const overwrite = overwriteExposure(rows);
    return {
        compared: rows.length,
        skipped: 0,
        counts: countsOf(rows),
        overwrite,
        attachmentsReferenced: 0,
        attachmentsMissing: [],
        lossy: overwrite.units > 0,
    };
}
/** 五态 → 字典键（组件只做 key → 文案，禁渲染裸枚举，见 AGENTS.md「兼容性评分」条）。 */
export function sessionCompareVerdictKey(verdict) {
    return `import.sessionCompare.verdict.${verdict}`;
}
/** 逐条明细里「必须让用户看见」的那些行（覆盖/分叉/读不出），按严重度排。 */
export function sessionCompareAttentionRows(analysis) {
    const rows = analysis?.sessionCompare?.rows ?? [];
    const out = [];
    for (const row of rows) {
        if (row.verdict !== 'localAhead' && row.verdict !== 'diverged')
            continue;
        out.push({
            unitId: row.unitId,
            verdict: row.verdict,
            localAheadBy: row.localAheadBy ?? 0,
        });
    }
    return out.sort((a, b) => b.localAheadBy - a.localAheadBy);
}
//# sourceMappingURL=session-compare-facts.js.map