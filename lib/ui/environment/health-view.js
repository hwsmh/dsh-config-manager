import { sessionHealthSummaryView } from '../session-inventory-view.js';
import { sessionLayoutCandidates, sessionLayoutPlanSkippedCount } from '../session-layout-view.js';
import { buildCoverageSummary } from '../coverage-audit-view.js';
export function buildLayoutCardSummary(response, plan) {
    if (response === null && plan === null) {
        return {
            pendingCount: 0,
            quarantineCount: 0,
            needsKeepCount: 0,
            onlyReportCount: 0,
            hasMissingCwd: false,
            ready: false,
        };
    }
    if (plan !== null) {
        const onlyReportCount = sessionLayoutPlanSkippedCount(plan);
        const hasMissingCwd = plan.actions.some((a) => a.kind === 'skip' && a.reason === 'no-cwd');
        return {
            pendingCount: plan.summary.move + plan.summary.quarantine,
            quarantineCount: plan.summary.quarantine,
            needsKeepCount: plan.needsKeep.length,
            onlyReportCount,
            hasMissingCwd,
            ready: true,
        };
    }
    const candidates = sessionLayoutCandidates(response);
    const needsKeepSet = new Set();
    let quarantineCount = 0;
    for (const c of candidates) {
        if (c.mayNeedKeep) {
            needsKeepSet.add(c.sessionId);
            quarantineCount += 1;
        }
    }
    return {
        pendingCount: candidates.length,
        quarantineCount,
        needsKeepCount: needsKeepSet.size,
        onlyReportCount: 0,
        hasMissingCwd: false,
        ready: true,
    };
}
export function buildCoverageCardSummary(report) {
    const summary = buildCoverageSummary(report);
    const coveredBucket = summary.buckets.find((b) => b.bucket === 'covered');
    const skippedBucket = summary.buckets.find((b) => b.bucket === 'skipped');
    const partialReasonKey = summary.partial
        && summary.partialReasonKey !== null
        && summary.partialReasonKey !== 'coverageAudit.partial'
        ? summary.partialReasonKey
        : null;
    return {
        ready: report !== null,
        covered: coveredBucket?.count ?? { known: false, count: null },
        skipped: skippedBucket?.count ?? { known: false, count: null },
        dynamic: summary.dynamic.count,
        partial: summary.partial,
        partialReasonKey,
    };
}
export function buildSessionHealthCardSummary(response) {
    const summary = sessionHealthSummaryView(response);
    if (summary === null || response === null) {
        return {
            ready: false,
            total: 0,
            needsAttention: 0,
            structurallyChecked: 0,
            deepVerified: 0,
            deepUnverified: 0,
        };
    }
    return {
        ready: true,
        total: summary.total,
        needsAttention: summary.needsAttention,
        structurallyChecked: response.summary.structurallyChecked,
        deepVerified: response.summary.deepVerified,
        deepUnverified: response.summary.deepUnverified,
    };
}
export function buildRollbackCardSummary(input) {
    return {
        ready: input.ready,
        points: input.points,
        sessions: input.sessions,
        ledgerBytes: input.ledgerBytes,
        autoEnabled: input.autoEnabled,
        limits: input.limits,
    };
}
/** 格式化「上次体检」时刻为 `HH:mm`（本地 24 小时制）；未体检返回 null。 */
export function formatLastCheckTime(timestampMs) {
    if (timestampMs === null || !Number.isFinite(timestampMs))
        return null;
    const d = new Date(timestampMs);
    if (Number.isNaN(d.getTime()))
        return null;
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}
/** 千分位格式化整数（未知返回 null）。 */
export function formatCountNumber(n) {
    if (n === null || !Number.isFinite(n))
        return null;
    return n.toLocaleString('en-US');
}
//# sourceMappingURL=health-view.js.map