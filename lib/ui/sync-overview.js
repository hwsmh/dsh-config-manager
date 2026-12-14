/** 概览格的四个维度（顺序即展示顺序：本机 → 远端 → 冲突 → 判不了）。 */
export const SYNC_OVERVIEW_TILES = ['local-only', 'remote-only', 'conflict', 'unknown'];
/**
 * 输入 → 概览。`enabled === false`（未配置任何通道）时恒 `disabled`：
 * 没有可比对象就没有概览，不出四格 0 —— 四个 0 会被读成「一切正常，只是没有差异」。
 */
export function syncOverviewOf(input, enabled) {
    if (!enabled)
        return { kind: 'disabled' };
    switch (input.stage) {
        case 'idle':
        case 'loading':
            return { kind: 'loading' };
        case 'request-failed':
            return { kind: 'request-failed', detail: input.detail };
        case 'shape-mismatch':
            return { kind: 'shape-mismatch', status: input.status };
        case 'ready': {
            const { answer } = input;
            if (!answer.available) {
                return answer.detail === undefined
                    ? { kind: 'unavailable', reason: answer.reason }
                    : { kind: 'unavailable', reason: answer.reason, detail: answer.detail };
            }
            const view = answer.data;
            const tiles = SYNC_OVERVIEW_TILES.map((id) => ({ id, count: view.byClass[id] }));
            return { kind: 'ready', tiles, total: view.total, pending: view.byClass['local-only'] };
        }
    }
}
/**
 * 页头副标题。优先级固定为：
 * **在飞 → 上次失败 → 有东西待推 → 引擎查过且全一致 → 读不出 → 上次同步时间 → 空**。
 *
 * 为什么「读不出」排在「上次同步时间」之前：时间是一句**与此刻无关**的事实，
 * 它不回答「现在能不能推」。而概览读不出时，用户最需要知道的就是这一点。
 * 同理「读不出」不许落进 `upToDate` —— 见文件头口径 3。
 */
export function syncHeadline(input) {
    if (input.busy)
        return { kind: 'busy' };
    if (input.lastRunStatus === 'failed')
        return { kind: 'failed' };
    const { overview } = input;
    if (overview.kind === 'ready') {
        if (overview.pending > 0)
            return { kind: 'pending', n: overview.pending };
        if (overview.total === 0)
            return { kind: 'upToDate' };
    }
    if (overview.kind === 'unavailable'
        || overview.kind === 'request-failed'
        || overview.kind === 'shape-mismatch') {
        return { kind: 'unavailable' };
    }
    const at = input.lastSyncAt;
    if (at !== undefined && at !== '')
        return { kind: 'lastSync', at };
    return { kind: 'idle' };
}
/**
 * 输入 → 要渲染的提示条（0–2 条）。
 *
 * 三条判据：
 *  - `sections <= 0` 不出冲突条：0 个分区待裁决是「没事」，不是「0 项待处理」；
 *  - 原因为 `null` 或空串不出失败条：一条没有原因的「同步失败」只会让人去猜；
 *  - `sections` 取整（宿主偶有把数组长度写成浮点的情况）：只影响展示，不改事实。
 */
export function syncPageAlerts(input) {
    const alerts = [];
    const pending = input.pendingMerge;
    if (pending !== null && pending.sections > 0) {
        alerts.push({ kind: 'conflict', n: Math.floor(pending.sections), since: pending.since });
    }
    const reason = input.lastFailure;
    if (reason !== null && reason.trim() !== '')
        alerts.push({ kind: 'failure', reason });
    return alerts;
}
//# sourceMappingURL=sync-overview.js.map