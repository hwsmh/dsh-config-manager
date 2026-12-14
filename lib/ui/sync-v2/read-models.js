/**
 * Sync 2.0 数据面：只读投影（WS-G）。
 *
 * 一层薄投影：**输入**是引擎/契约类型（`src/sync/v2/contracts.ts` 的冻结形状），
 * **输出**是路由直接 JSON.stringify 的行/视图。三件必须在这里做完的事：
 *
 * 1. **白名单重建**：`SyncTask.payload` 与 `UndoPlan.restores[].bytes` 绝不出口 ——
 *    前者是 `unknown`（可能含大对象甚至二进制），后者是 `Uint8Array`
 *    （`JSON.stringify` 会把它变成 `{"0":…}` 的对象，既泄内容又胀响应）。
 * 2. **不许编数**：`total <= 0` 时没有百分比（分母为零的 percent 是编的）；
 *    `lastSeenAt` 读不到就是 null，不拿 epoch/空串冒充「刚见过」。
 * 3. **一等终态**：`partially_completed`（R-08）单独成字段，任何「完成 / 未完成」的判定都不得吞掉它。
 *
 * 本模块是纯函数（无 IO、无 env、无 i18n）：错误一律抛，由路由层决定状态码与原因码。
 */
import { SYNC_V2_DIFF_CLASSES, computeConflictPlanId, computeUndoPlanId } from '../../sync/v2/view-types.js';
export { computeConflictPlanId, computeUndoPlanId };
// 这些形状已搬到零依赖的 `src/sync/v2/view-types.ts`（引擎层不得 import 界面层）；
// 这里 re-export 保持既有导出名，引用点零改动。
export { SYNC_V2_DIFF_CLASSES } from '../../sync/v2/view-types.js';
/* ------------------------------------------------------------------ 工具 */
/**
 * 计数字段校验：引擎回传必须是**非负整数**。
 *
 * 为什么抛而不是 `Math.max(0, …)`：把 -1 夹成 0 等于替引擎撒谎，界面会显示「没有待处理」
 * 而实际是引擎算错。抛出去 → 路由回 `state-unreadable` + detail，问题当场可见。
 */
function assertCount(field, value) {
    if (!Number.isInteger(value) || value < 0) {
        throw new Error(`sync-v2-invalid-count: ${field}=${String(value)}`);
    }
    return value;
}
/** 字符串稳定比较（与 locale 无关，同一份输入永远同一份顺序 —— 测试才可钉）。 */
function compareText(left, right) {
    if (left < right)
        return -1;
    if (left > right)
        return 1;
    return 0;
}
/** contracts §6.3 的四个 FSM 终态。 */
const TERMINAL_PHASES = ['completed', 'partially_completed', 'conflict', 'cancelled'];
/** 契约声明的任务状态全集（用于 query 参数与端口回传的运行时校验）。 */
export const SYNC_V2_TASK_STATES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'dead'];
/** 是否是契约里的任务状态（`?state=` 与端口回传都过这一道）。 */
export function isSyncTaskState(value) {
    return typeof value === 'string' && SYNC_V2_TASK_STATES.includes(value);
}
/**
 * 单条任务 → row。
 *
 * 入参类型比 `SyncTask` 宽一点：队列在 `queued` 上加 `pausedAt` 锚点表示「暂停」，
 * 而 `SyncTask`（冻结契约）不含这个字段。端口 `listTasks` 是原样透传队列对象，
 * 所以运行时这个字段在 —— 这里只用它算一个布尔，不把它扩散进契约。
 */
export function projectTaskRow(task) {
    const phase = task.phase ?? null;
    /** `pausedAt` 有值 = 暂停锚点在（队列 `setPaused` 写、恢复时删；取消不清理它，故下面还要带状态）。 */
    const paused = task.pausedAt !== undefined;
    const progress = task.progress === undefined
        ? null
        : {
            done: assertCount('progress.done', task.progress.done),
            total: assertCount('progress.total', task.progress.total),
            ratio: task.progress.total > 0 ? task.progress.done / task.progress.total : null,
        };
    return {
        id: task.id,
        kind: task.kind,
        groupId: task.groupId,
        providerId: task.providerId ?? null,
        priority: task.priority,
        state: task.state,
        phase,
        partial: phase === 'partially_completed',
        terminal: task.state === 'succeeded' || task.state === 'failed' || task.state === 'cancelled' || task.state === 'dead'
            || (phase !== null && TERMINAL_PHASES.includes(phase)),
        progress,
        attempts: assertCount('attempts', task.attempts),
        nextAttemptAt: task.nextAttemptAt ?? null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        error: task.error === undefined ? null : { kind: task.error.kind, message: task.error.message, retryable: task.error.retryable },
        paused,
        canCancel: task.state === 'queued' || task.state === 'running',
        /* 暂停只对 queued 成立，且暂停过的任务不再出「暂停」按钮（先恢复才谈暂停）。 */
        canPause: task.state === 'queued' && !paused,
        /* 恢复只对仍排队且带锚点的任务成立：取消不清理 `pausedAt`，故必须连带判状态。 */
        canResume: paused && task.state === 'queued',
        log: task.log ?? [],
    };
}
/** 多任务 → rows（顺序：`createdAt` 倒序，同刻按 `id` 升序；确定性，与引擎给出的顺序无关）。 */
export function projectTaskRows(tasks) {
    return tasks
        .map(projectTaskRow)
        .sort((left, right) => {
        if (left.createdAt !== right.createdAt)
            return left.createdAt < right.createdAt ? 1 : -1;
        return compareText(left.id, right.id);
    });
}
/** 五计数 → 视图（逐项校验，非法即抛，绝不夹取）。 */
export function projectDashboard(counts) {
    const localOnly = assertCount('localOnly', counts.localOnly);
    const remoteOnly = assertCount('remoteOnly', counts.remoteOnly);
    const conflicts = assertCount('conflicts', counts.conflicts);
    const failedTasks = assertCount('failedTasks', counts.failedTasks);
    const activeDevices = assertCount('activeDevices', counts.activeDevices);
    return {
        localOnly,
        remoteOnly,
        conflicts,
        failedTasks,
        activeDevices,
        attention: conflicts + failedTasks,
        busy: localOnly + remoteOnly + conflicts + failedTasks + activeDevices > 0,
    };
}
/** 是否是六类之一（端口回传的运行时校验：未知类别不得静默计 0）。 */
export function isSyncV2DiffClass(value) {
    return typeof value === 'string' && SYNC_V2_DIFF_CLASSES.includes(value);
}
/** 差异条目 → 视图（按 path 升序，同一 path 重复出现即抛：去重是引擎的责任）。 */
export function projectDiff(entries) {
    const byClass = { 'local-only': 0, 'remote-only': 0, both: 0, new: 0, conflict: 0, unknown: 0 };
    const seen = new Set();
    const rows = [];
    for (const entry of entries) {
        if (!isSyncV2DiffClass(entry.class))
            throw new Error(`sync-v2-invalid-diff-class: ${String(entry.class)}`);
        if (seen.has(entry.path))
            throw new Error(`sync-v2-duplicate-diff-path: ${entry.path}`);
        seen.add(entry.path);
        byClass[entry.class] = (byClass[entry.class] ?? 0) + 1;
        rows.push({ path: entry.path, class: entry.class });
    }
    rows.sort((left, right) => compareText(left.path, right.path));
    return { total: rows.length, byClass, entries: rows };
}
/** 设备列表 → 视图（顺序：当前设备优先，其次 `lastSeenAt` 倒序且 null 垫底，再按 id 升序）。 */
export function projectDevices(devices) {
    const rows = devices
        .map((device) => ({
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        lastSeenAt: device.lastSeenAt,
        isCurrent: device.isCurrent,
    }))
        .sort((left, right) => {
        if (left.isCurrent !== right.isCurrent)
            return left.isCurrent ? -1 : 1;
        if (left.lastSeenAt !== right.lastSeenAt) {
            if (left.lastSeenAt === null)
                return 1;
            if (right.lastSeenAt === null)
                return -1;
            return left.lastSeenAt < right.lastSeenAt ? 1 : -1;
        }
        return compareText(left.deviceId, right.deviceId);
    });
    const current = rows.find((device) => device.isCurrent);
    return { devices: rows, total: rows.length, current: current === undefined ? null : current.deviceId };
}
/** 三方冲突 → 视图。 */
export function projectConflictTriple(triple) {
    const side = (value) => ({ hash: value.hash, text: value.text });
    const ancestor = side(triple.ancestor);
    const local = side(triple.local);
    const remote = side(triple.remote);
    const sidesWithText = [];
    if (ancestor.text !== null)
        sidesWithText.push('ancestor');
    if (local.text !== null)
        sidesWithText.push('local');
    if (remote.text !== null)
        sidesWithText.push('remote');
    return {
        path: triple.path,
        reason: triple.reason,
        planId: computeConflictPlanId({
            path: triple.path,
            reason: triple.reason,
            ancestorHash: ancestor.hash,
            localHash: local.hash,
            remoteHash: remote.hash,
        }),
        ancestor,
        local,
        remote,
        sidesWithText,
        lineDiffReady: local.text !== null && remote.text !== null,
    };
}
/** 撤销计划 → 视图。 */
export function projectUndoPlan(plan) {
    const restores = plan.restores.map((entry) => ({
        path: entry.path,
        expectedCurrentHash: entry.expectedCurrentHash,
        bytes: entry.bytes === undefined ? null : entry.bytes.byteLength,
    }));
    const deletions = plan.deletions.map((entry) => ({ path: entry.path, expectedCurrentHash: entry.expectedCurrentHash }));
    const skipped = plan.skipped.map((entry) => ({ path: entry.path, reason: entry.reason }));
    return {
        txId: plan.txId,
        planId: computeUndoPlanId(plan),
        restores,
        deletions,
        skipped,
        counts: { restore: restores.length, delete: deletions.length, skipped: skipped.length },
    };
}
/** 撤销执行结果 → 视图（白名单重建）。 */
export function projectUndoApplyResult(result) {
    return {
        txId: result.txId,
        planId: result.planId,
        restored: result.restored.map(projectRestoreResult),
        deleted: [...result.deleted],
        skipped: result.skipped.map((entry) => ({ path: entry.path, reason: entry.reason })),
        failed: result.failed.map((entry) => ({ path: entry.path, reason: entry.reason })),
    };
}
/* -------------------------------------------------------------- 历史恢复 */
/** 恢复结果 → 视图（白名单重建，端口多给的字段一律不出口）。 */
export function projectRestoreResult(result) {
    const copy = result.safetyCopy;
    return {
        path: result.path,
        hash: result.hash,
        action: result.action,
        safetyCopy: copy === null ? null : { token: copy.token, createdAt: copy.createdAt },
    };
}
//# sourceMappingURL=read-models.js.map