import { evaluateRemoteSafety } from '../coordinator/safety-gate.js';
import { SyncV2NotFoundError, computeUndoPlanId } from '../view-types.js';
import { hashBytes } from '../core/handlers/conflict.js';
/**
 * 引擎侧结构化错误。
 *
 * `code` 是机器码（ASCII），消息前缀也是它 —— 路由把错误翻成
 * `state-unreadable` 时只回传 `message`，因此码必须能从这里被读出来。
 */
export class SyncV2EngineError extends Error {
    code;
    detail;
    constructor(code, detail = null, options) {
        super(`sync-v2-engine:${code}${detail === null ? '' : `: ${detail}`}`);
        this.name = 'SyncV2EngineError';
        this.code = code;
        this.detail = detail;
        if (options?.cause !== undefined)
            this.cause = options.cause;
    }
}
export function isSyncV2EngineError(error) {
    return error instanceof SyncV2EngineError;
}
// ─────────────────────────────────────────────────────────────
// 实现
// ─────────────────────────────────────────────────────────────
/**
 * 差异类别白名单（唯一判据：缺一条合法 class 就会让差异源的结果变成 `diff-source-failed`）。
 * `unknown` 只表示无法判定，不代表冲突：它在差异视图里单独成桶（`byClass.unknown`），绝不并进 `conflicts`。
 */
const DIFF_CLASSES = new Set(['local-only', 'remote-only', 'both', 'new', 'conflict', 'unknown']);
const FAILED_TASK_STATES = new Set(['failed', 'dead']);
function describeError(error) {
    return error instanceof Error ? error.message : String(error);
}
function errorCodeOf(error) {
    if (typeof error !== 'object' || error === null)
        return null;
    const code = error.code;
    return typeof code === 'string' ? code : null;
}
/** 队列错误码 → 端口语义；未知一律 `queue-failed`，绝不吞成空列表。 */
function mapQueueError(error, operation) {
    const code = errorCodeOf(error);
    if (code === 'task-not-found') {
        throw new SyncV2NotFoundError(`sync-v2-engine:task-not-found: ${operation}`);
    }
    if (code === 'queue-corrupt') {
        throw new SyncV2EngineError('queue-corrupt', `${operation}: ${describeError(error)}`);
    }
    throw new SyncV2EngineError('queue-failed', `${operation}: ${describeError(error)}`, { cause: error });
}
function wrapSourceError(error, code, source) {
    if (error instanceof SyncV2EngineError || error instanceof SyncV2NotFoundError)
        throw error;
    throw new SyncV2EngineError(code, `${source}: ${describeError(error)}`, { cause: error });
}
function requireSource(value, name) {
    if (value === undefined) {
        throw new SyncV2EngineError('capability-missing', name);
    }
    return value;
}
function assertCount(value, code, source) {
    if (!Number.isInteger(value) || value < 0) {
        throw new SyncV2EngineError(code, `${source} returned ${String(value)}`);
    }
    return value;
}
export function createSyncV2Engine(options) {
    const inflight = new Map();
    /**
     * 先过安全门再算差异。
     *
     * 拒绝时端口抛错（→ 端点 `state-unreadable`），`preview` 一次都不调：
     * 「远端已被清空」的观测不能变成一份可执行的差异计划。
     */
    async function gatedPreview(groupId) {
        const diff = requireSource(options.diff, 'diff');
        let view;
        try {
            view = await diff.observe(groupId);
        }
        catch (error) {
            wrapSourceError(error, 'diff-source-failed', 'observe');
        }
        const safety = evaluateRemoteSafety({
            previous: view.baseline,
            remote: view.remote,
            encrypted: view.encrypted,
            ...(view.maxDropRatio === undefined ? {} : { maxDropRatio: view.maxDropRatio }),
        });
        if (safety.decision === 'refuse') {
            throw new SyncV2EngineError(safety.code, `${safety.risk}: ${safety.message}`);
        }
        try {
            return [...(await diff.preview(groupId))];
        }
        catch (error) {
            wrapSourceError(error, 'diff-source-failed', 'preview');
        }
    }
    function countDiff(entries) {
        let localOnly = 0;
        let remoteOnly = 0;
        let conflicts = 0;
        for (const entry of entries) {
            if (!DIFF_CLASSES.has(entry.class)) {
                throw new SyncV2EngineError('diff-source-failed', `unknown class ${String(entry.class)}`);
            }
            // `unknown` 与 `both` / `new` 一样走同一条 fall-through：合法、但不进本函数任何计数桶。
            // 差异视图的 `byClass.unknown` 才是它的桶；并进 `conflicts` 会把「不知道」记成「有冲突」。
            if (entry.class === 'local-only')
                localOnly += 1;
            else if (entry.class === 'remote-only')
                remoteOnly += 1;
            else if (entry.class === 'conflict')
                conflicts += 1;
        }
        return { localOnly, remoteOnly, conflicts };
    }
    async function countFailedTasks(queue) {
        let tasks;
        try {
            tasks = await queue.list();
        }
        catch (error) {
            mapQueueError(error, 'list');
        }
        return tasks.filter((task) => FAILED_TASK_STATES.has(task.state)).length;
    }
    async function requireTask(id) {
        const queue = options.queue;
        if (typeof queue.get === 'function') {
            let task;
            try {
                task = await queue.get(id);
            }
            catch (error) {
                mapQueueError(error, 'get');
            }
            if (task === null)
                throw new SyncV2NotFoundError(`sync-v2-engine:task-not-found: ${id}`);
            return task;
        }
        let tasks;
        try {
            tasks = await queue.list();
        }
        catch (error) {
            mapQueueError(error, 'list');
        }
        const found = tasks.find((task) => task.id === id);
        if (found === undefined)
            throw new SyncV2NotFoundError(`sync-v2-engine:task-not-found: ${id}`);
        return found;
    }
    async function setPaused(id, paused) {
        const target = options.queue;
        if (typeof target.setPaused !== 'function') {
            throw new SyncV2EngineError('task-pause-unsupported', 'queue.setPaused');
        }
        try {
            await target.setPaused(id, paused);
        }
        catch (error) {
            mapQueueError(error, paused ? 'pause' : 'resume');
        }
    }
    return {
        async listTasks(filter) {
            try {
                return await options.queue.list(filter);
            }
            catch (error) {
                mapQueueError(error, 'list');
            }
        },
        getTask: requireTask,
        async cancelTask(id) {
            try {
                await options.queue.cancel(id);
            }
            catch (error) {
                mapQueueError(error, 'cancel');
            }
        },
        setPaused,
        async dashboardCounts() {
            const entries = await gatedPreview(null);
            const diffCounts = countDiff(entries);
            const failedTasks = await countFailedTasks(options.queue);
            const devices = requireSource(options.devices, 'devices');
            let activeDevices;
            try {
                activeDevices = await devices.activeCount();
            }
            catch (error) {
                wrapSourceError(error, 'device-source-failed', 'activeCount');
            }
            const counts = {
                localOnly: assertCount(diffCounts.localOnly, 'diff-source-failed', 'localOnly'),
                remoteOnly: assertCount(diffCounts.remoteOnly, 'diff-source-failed', 'remoteOnly'),
                conflicts: assertCount(diffCounts.conflicts, 'diff-source-failed', 'conflicts'),
                failedTasks: assertCount(failedTasks, 'queue-failed', 'failedTasks'),
                activeDevices: assertCount(activeDevices, 'device-source-failed', 'activeDevices'),
            };
            return counts;
        },
        previewDiff: gatedPreview,
        async listDevices() {
            const devices = requireSource(options.devices, 'devices');
            try {
                return [...(await devices.list())];
            }
            catch (error) {
                wrapSourceError(error, 'device-source-failed', 'list');
            }
        },
        async conflictTriple(path) {
            const conflicts = requireSource(options.conflicts, 'conflicts');
            let triple;
            try {
                triple = await conflicts.get(path);
            }
            catch (error) {
                wrapSourceError(error, 'conflict-source-failed', 'get');
            }
            if (triple === null) {
                throw new SyncV2NotFoundError(`sync-v2-engine:conflict-not-found: ${path}`);
            }
            return triple;
        },
        async listConflicts() {
            const lister = requireSource(options.listConflicts, 'conflicts');
            try {
                return [...(await lister())];
            }
            catch (error) {
                wrapSourceError(error, 'conflict-source-failed', 'list');
            }
        },
        async resolveConflict(input) {
            const resolver = requireSource(options.resolveConflict, 'conflicts');
            try {
                return await resolver(input);
            }
            catch (error) {
                if (error instanceof SyncV2NotFoundError || error instanceof SyncV2EngineError)
                    throw error;
                const code = errorCodeOf(error);
                if (code === 'conflict-plan-changed') {
                    throw new SyncV2EngineError('conflict-plan-changed', `${input.path}: ${describeError(error)}`, { cause: error });
                }
                if (code === 'conflict-choice-invalid') {
                    throw new SyncV2EngineError('conflict-choice-invalid', `${input.path}: ${describeError(error)}`, { cause: error });
                }
                if (code === 'version-precondition-failed' || code === 'restore-precondition-failed') {
                    throw new SyncV2EngineError('conflict-precondition-failed', `${input.path}: ${describeError(error)}`, { cause: error });
                }
                wrapSourceError(error, 'conflict-source-failed', 'resolve');
            }
        },
        async restoreVersion(path, hash, expected) {
            const versions = requireSource(options.versions, 'versions');
            let known;
            try {
                known = await versions.resolve(path, hash);
            }
            catch (error) {
                wrapSourceError(error, 'restore-source-failed', 'resolve');
            }
            if (!known)
                throw new SyncV2NotFoundError(`sync-v2-engine:version-not-found: ${path}`);
            try {
                return expected === undefined
                    ? await versions.restore(path, hash)
                    : await versions.restore(path, hash, expected);
            }
            catch (error) {
                if (errorCodeOf(error) === 'version-precondition-failed') {
                    throw new SyncV2EngineError('restore-precondition-failed', `${path}@${hash}: ${describeError(error)}`, {
                        cause: error,
                    });
                }
                // 半写风险：不重试、不返回成功结果；是否已还原由版本源自己保证/报告。
                throw new SyncV2EngineError('restore-aborted', `${path}@${hash}: ${describeError(error)}`, {
                    cause: error,
                });
            }
        },
        async planUndo(txId) {
            const undo = requireSource(options.undo, 'undo');
            let plan;
            try {
                plan = await undo.plan(txId);
            }
            catch (error) {
                wrapSourceError(error, 'undo-source-failed', 'plan');
            }
            if (plan === null)
                throw new SyncV2NotFoundError(`sync-v2-engine:undo-not-found: ${txId}`);
            return plan;
        },
        async applyUndo(txId, planId) {
            const undo = requireSource(options.undo, 'undo');
            const versions = requireSource(options.versions, 'versions');
            let plan;
            try {
                plan = await undo.plan(txId);
            }
            catch (error) {
                wrapSourceError(error, 'undo-source-failed', 'plan');
            }
            if (plan === null)
                throw new SyncV2NotFoundError(`sync-v2-engine:undo-not-found: ${txId}`);
            const currentPlanId = computeUndoPlanId(plan);
            if (currentPlanId !== planId) {
                throw new SyncV2EngineError('undo-plan-changed', `${txId}: expected ${planId}, actual ${currentPlanId}`);
            }
            const restored = [];
            const deleted = [];
            const failed = [];
            for (const item of plan.restores) {
                if (item.bytes === undefined) {
                    failed.push({ path: item.path, reason: 'missing-bytes' });
                    continue;
                }
                const targetHash = hashBytes(item.bytes);
                try {
                    // BUG-23：恢复每条撤销项时必带 expectedCurrentHash 前置条件，绝不覆盖中途人工改动。
                    const res = await versions.restore(item.path, targetHash, { current: item.expectedCurrentHash });
                    restored.push(res);
                }
                catch (error) {
                    failed.push({ path: item.path, reason: describeError(error) });
                }
            }
            for (const item of plan.deletions) {
                if (item.expectedCurrentHash === null) {
                    failed.push({ path: item.path, reason: 'missing-expected-hash' });
                    continue;
                }
                if (options.removeLocalObject === undefined) {
                    failed.push({ path: item.path, reason: 'delete-unavailable' });
                    continue;
                }
                try {
                    await options.removeLocalObject(item.path, item.expectedCurrentHash);
                    deleted.push(item.path);
                }
                catch (error) {
                    failed.push({ path: item.path, reason: describeError(error) });
                }
            }
            return {
                txId,
                planId: currentPlanId,
                restored,
                deleted,
                skipped: plan.skipped.map((entry) => ({ path: entry.path, reason: entry.reason })),
                failed,
            };
        },
        async listUndoTxs(limit) {
            const reader = requireSource(options.listUndoTxs, 'undo');
            try {
                return await reader(limit);
            }
            catch (error) {
                wrapSourceError(error, 'undo-source-failed', 'listUndoTxs');
            }
        },
        async runSync(request) {
            if (request.runKey.length === 0) {
                throw new SyncV2EngineError('run-key-missing', request.groupId);
            }
            const existing = inflight.get(request.runKey);
            if (existing !== undefined)
                return existing;
            const group = options.groups?.(request.groupId);
            if (group === undefined) {
                throw new SyncV2EngineError('run-unknown-group', request.groupId);
            }
            const promise = Promise.resolve()
                .then(() => group.run(request))
                .finally(() => {
                inflight.delete(request.runKey);
            });
            inflight.set(request.runKey, promise);
            return promise;
        },
    };
}
//# sourceMappingURL=port.js.map