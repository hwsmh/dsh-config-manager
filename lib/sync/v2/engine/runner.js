import { classifyError, toTaskError } from '../coordinator/errors.js';
import { scanTriggerOf, withScanTriggerAsync } from './run-trigger.js';
/** 队列判据里「这次同步」的幂等键：同通道同分区一轮只排一条。 */
function idempotencyKeyOf(groupId, providerId, sectionId) {
    return `sync:${groupId}:${providerId}:${sectionId}`;
}
/**
 * 把同步意图拆成任务入队（每个分区一条）。
 *
 * 幂等由队列的 `idempotencyKey` 决定：同 key 且仍 `queued`/`running` 时队列会合并，不会重复入队。
 */
export async function enqueueSyncTask(queue, intent) {
    if (intent.sections.length === 0)
        return [];
    const trigger = intent.trigger ?? 'manual';
    const priority = intent.priority ?? 1;
    const created = [];
    for (const sectionId of intent.sections) {
        created.push(await queue.enqueue({
            kind: 'sync',
            groupId: intent.groupId,
            providerId: intent.providerId,
            priority,
            idempotencyKey: idempotencyKeyOf(intent.groupId, intent.providerId, sectionId),
            payload: {
                sectionId,
                trigger,
                ...(intent.direction === undefined ? {} : { direction: intent.direction }),
            },
        }));
    }
    return created;
}
/** 从任务恢复出「这一条要同步哪个分区」。 */
export function sectionOfTask(task) {
    const payload = task.payload;
    const sectionId = payload?.sectionId;
    return typeof sectionId === 'string' ? sectionId : null;
}
/**
 * 从任务恢复出「这一条是谁触发的」。
 *
 * 缺省 `timer`（= 自动档）：队列里没有 trigger 字段的历史任务不可能是用户刚点的那一下，
 * 按自动档处理才是 fail-closed —— 少带插件数据可以补一次手动同步，多带一次则是隐私事故。
 */
export function triggerOfTask(task) {
    const payload = task.payload;
    return typeof payload?.trigger === 'string' ? payload.trigger : 'timer';
}
/** 从任务恢复出同步方向；历史/未显式声明方向的任务缺省按 `push` 处理（保持向后兼容）。 */
export function directionOfTask(task) {
    const payload = task.payload;
    const raw = payload?.direction;
    if (raw === 'pull' || raw === 'push' || raw === 'bidirectional')
        return raw;
    return 'push';
}
/** 默认单轮上限。做成常量而不是散落魔数：调用方可用 `maxTasks` 覆盖。 */
export const DEFAULT_RUN_PENDING_LIMIT = 10;
/**
 * 队列的「状态已变」拒绝（`TaskQueueError('task-state', …)`）。
 *
 * 只按 `code` 判定，不 import 队列类：runner 只依赖 `TaskQueue` 的结构面，
 * 引入具体实现会把「队列可替换」这条边界破掉。
 */
function isTaskStateRace(error) {
    return typeof error === 'object'
        && error !== null
        && error.code === 'task-state';
}
/**
 * 本轮是否已被中止。
 *
 * 之所以是个函数而不是内联比较：循环顶部那次 `=== true` 已经早退过，TS 的控制流分析
 * 会把它在**同一个块**里钉成 false —— 而信号恰恰是在 `await engine.runSync(...)` 期间
 * 被翻真的。函数调用才能拿到此刻的真实值。
 */
function isAborted(signal) {
    return signal !== undefined && signal.aborted === true;
}
/**
 * 把 `runSync` 的结果翻成「该记成功还是失败」。
 *
 * 单条任务只带一个分区，所以 `PARTIAL` 实际不会出现；仍按结果里的 `retryable` 判定，
 * 避免把「有一部分没落地」当成成功记进账本（漏记＝下一轮跳过，正是 R-08 要防的）。
 */
function verdictFailure(result) {
    if (result.verdict === 'PASS')
        return null;
    const failures = result.outcomes.filter((outcome) => outcome.status === 'failed');
    const retryable = failures.some((outcome) => outcome.failure?.retryable === true);
    const kind = failures[0]?.failure?.kind ?? `verdict-${result.verdict.toLowerCase()}`;
    const message = failures[0]?.failure?.message ?? `sync run finished with ${result.verdict}`;
    return { kind, message, retryable };
}
/** 每次 flush 最多带多少行（与队列的 `TASK_LOG_MAX_LINES` 同量级，避免一次写太大）。 */
export const PROGRESS_FLUSH_LINES = 25;
function progressReporterOf(queue) {
    const candidate = queue;
    if (typeof candidate.reportProgress !== 'function')
        return undefined;
    return candidate;
}
/**
 * 消费队列：一轮最多 `maxTasks` 条，空闲即退出。
 *
 * 记账口径：`queue.complete` 只在 `PASS` 时调用；其余结果与抛错都走 `queue.fail`，
 * 由队列决定「排下一次」还是「落终态」—— runner 不自己算退避、不自己写 dead。
 *
 * 进度/日志：执行器的对象级事件先进本任务的缓冲，按 `PROGRESS_FLUSH_LINES` 与任务收尾各 flush 一次
 * 到 `queue.reportProgress`（增量行 + 最近一次 `done/total`）。队列按 `TASK_LOG_MAX_LINES` 截断。
 */
export async function runPending(queue, engine, options) {
    const limit = options.maxTasks ?? DEFAULT_RUN_PENDING_LIMIT;
    const reporter = progressReporterOf(queue);
    let claimed = 0;
    let succeeded = 0;
    let failed = 0;
    let retried = 0;
    /**
     * 落定一条任务；**任务在飞期间被取消**时队列已把它落成 `cancelled`，
     * `complete` / `fail` 会按契约抛 `task-state`。
     *
     * 那不是故障，是「用户按了取消」的正常收尾 —— 认它（返回 false），既不记成功也不记失败。
     * 修前那一版让这个异常穿出去：`runOnce` 整轮 reject → 宿主 500、「取消」看起来像
     * 同步失败，而且剩余分区再也不会被跑。
     */
    const settle = async (run) => {
        try {
            await run();
            return true;
        }
        catch (error) {
            if (isTaskStateRace(error))
                return false;
            throw error;
        }
    };
    const record = async (task, failure) => {
        const settled = await settle(() => queue.fail(task.id, failure));
        if (!settled)
            return false;
        if (failure.retryable)
            retried += 1;
        else
            failed += 1;
        return true;
    };
    for (;;) {
        if (options.signal?.aborted === true) {
            return { claimed, succeeded, failed, retried, stopped: 'aborted' };
        }
        if (claimed >= limit) {
            return { claimed, succeeded, failed, retried, stopped: 'limit' };
        }
        const task = await queue.claim();
        if (task === null) {
            return { claimed, succeeded, failed, retried, stopped: 'idle' };
        }
        claimed += 1;
        // 本任务的进度缓冲：只留「最近一次 done/total」+「尚未 flush 的新行」。
        let progress;
        const pendingLines = [];
        const flush = async () => {
            if (reporter === undefined)
                return;
            if (progress === undefined && pendingLines.length === 0)
                return;
            const lines = pendingLines.splice(0, pendingLines.length);
            const snapshot = progress;
            await reporter.reportProgress(task.id, {
                ...(snapshot === undefined ? {} : { progress: snapshot }),
                ...(lines.length === 0 ? {} : { log: lines }),
            });
        };
        const detach = options.attachProgress?.(task, (event) => {
            // `sectionId` 必须一起写回：分区粒度的 `done/total` 各自从 0 起算，丢了分区身份，
            // 界面只能把多个分区的计数当成一条进度条（会回跳），也画不出分区 badge。
            progress = { done: event.done, total: event.total, sectionId: event.sectionId };
            if (event.line !== undefined)
                pendingLines.push(event.line);
            // 到量就 flush 一次（不在这里 await：回调是同步签名；下一次 await 点会把它排空）。
            if (pendingLines.length >= PROGRESS_FLUSH_LINES)
                void flush();
        });
        try {
            // 触发档跟着**这一条任务**走：自动档下扫描作用域必须按 'auto' 求值（可选分区只放行 auto 档），
            // 手动任务按 'manual'。用 ALS 而不是改签名，是因为扫描在 diff 下面好几层（见 run-trigger.ts）。
            const triggerMode = scanTriggerOf(triggerOfTask(task));
            const result = await withScanTriggerAsync(triggerMode, async () => await engine.runSync(await options.buildRequest(task)));
            options.onTaskResult?.(task, result);
            await flush();
            const failure = verdictFailure(result);
            if (failure === null) {
                await options.onTaskSuccess?.(task, result);
                // 被取消的任务不记成功：队列已是 `cancelled`，这里只是不把异常抛出去。
                if (options.deferCompletion !== undefined) {
                    options.deferCompletion(task.id);
                    succeeded += 1;
                }
                else if (await settle(() => queue.complete(task.id)))
                    succeeded += 1;
            }
            else if (isAborted(options.signal)) {
                // 中止被报成 verdict 失败（执行器把剩下的对象记成 failed 而不是抛）：同样是取消，
                // 不能记进 failed —— 否则界面先弹「同步失败」再弹「已取消」。
                await settle(async () => { await queue.cancel(task.id); });
            }
            else {
                await record(task, failure);
            }
        }
        catch (error) {
            await flush();
            // **中止不是失败**：用户按了取消（或宿主正在收摊），这一条剩下的对象不再跑。
            // 队列里把它落成 `cancelled`（客户端若已先落，`settle` 认它的 `task-state`），
            // 绝不记成 failed —— 那会先弹「同步失败」再弹「已取消」，两句话互相打脸。
            if (isAborted(options.signal)) {
                await settle(async () => { await queue.cancel(task.id); });
            }
            else {
                await record(task, toTaskError(classifyError(error)));
            }
        }
        finally {
            detach?.();
        }
    }
}
//# sourceMappingURL=runner.js.map