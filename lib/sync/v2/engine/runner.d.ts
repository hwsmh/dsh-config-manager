/**
 * 队列的**生产者 + 消费者**（D2）。
 *
 * 上轮 D1 只做了 `SectionExecutor`：`runSync` 能跑，但没有任何一处往队列里放任务，
 * `GET /sync/v2/tasks` 永远是空的。本文件补的就是这个调度环，两件事：
 *
 * 1. `enqueueSyncTask` —— 把一次「通道 + 分区集合」的同步意图拆成**每分区一条**任务入队。
 *    为什么按分区拆：队列的 payload 白名单明确不收 `sections` 这类聚合键，且「一条任务一个分区」
 *    让退避、暂停、恢复的粒度与账本粒度一致（`TASK_PAYLOAD_ALLOWED_KEYS` 的注释已把这条写死）。
 * 2. `runPending` —— 循环 `claim → engine.runSync → 记账`，复用队列既有的退避、pause、dead 语义：
 *    - `claim()` 本身跳过 `pausedAt` 的任务，所以暂停不需要在这里再判一次；
 *    - 可重试失败交回 `queue.fail`，由队列排 `nextAttemptAt`（本文件不自己算退避）；
 *    - 不可重试失败直接落终态，不占用重试预算。
 *
 * 循环是**有界**的：单轮任务上限 + 空闲即退出 + `AbortSignal` 中止，绝不写成死循环。
 */
import type { SectionId } from '../../../schema/types.ts';
import type { SyncTask, TaskQueue } from '../contracts.ts';
import type { SyncRunInput, SyncRunResult } from '../coordinator/sync-group.ts';
import type { SyncDirection, TriggerSource } from '../coordinator/types.ts';
import type { SectionProgressEvent } from './executor.ts';
/** 只依赖 `runSync` 的结构面：`port.ts` 的 `SyncV2Engine` 天然满足，测试也不必造整个端口。 */
export interface SyncRunnerEngine {
    runSync(request: SyncRunInput & {
        readonly groupId: string;
        readonly runKey: string;
    }): Promise<SyncRunResult>;
}
/** 一次同步意图：一个通道 + 一组分区。 */
export interface SyncIntent {
    readonly groupId: string;
    readonly providerId: string;
    readonly sections: readonly SectionId[];
    /** 缺省 `manual`；必须是小写字母数字连字符（队列对 payload.trigger 收形）。 */
    readonly trigger?: TriggerSource;
    /** 同步方向（pull / push / bidirectional）；缺省由运行时按既有默认（push）处理。 */
    readonly direction?: SyncDirection;
    /** 缺省 1（0 最高）；队列按 priority → createdAt → id 取任务。 */
    readonly priority?: 0 | 1 | 2;
}
/**
 * 把同步意图拆成任务入队（每个分区一条）。
 *
 * 幂等由队列的 `idempotencyKey` 决定：同 key 且仍 `queued`/`running` 时队列会合并，不会重复入队。
 */
export declare function enqueueSyncTask(queue: TaskQueue, intent: SyncIntent): Promise<SyncTask[]>;
/** 从任务恢复出「这一条要同步哪个分区」。 */
export declare function sectionOfTask(task: SyncTask): SectionId | null;
/**
 * 从任务恢复出「这一条是谁触发的」。
 *
 * 缺省 `timer`（= 自动档）：队列里没有 trigger 字段的历史任务不可能是用户刚点的那一下，
 * 按自动档处理才是 fail-closed —— 少带插件数据可以补一次手动同步，多带一次则是隐私事故。
 */
export declare function triggerOfTask(task: SyncTask): TriggerSource;
/** 从任务恢复出同步方向；历史/未显式声明方向的任务缺省按 `push` 处理（保持向后兼容）。 */
export declare function directionOfTask(task: SyncTask): SyncDirection;
export interface RunPendingOptions {
    /**
     * 把队列里的一条任务翻译成 `runSync` 的入参（远端观测、基线、执行计划都在这里成形）。
     *
     * 为什么必须由调用方给：`remote` 是**观测结果**，要 provider 与凭据；runner 拿不到，
     * 也不该猜一个 `missing` 冒充「远端没有内容」（那是 R-01 的入口）。
     * 允许返回 Promise：观测本身是异步的（`runtime.ts` 就是这么用的）。
     */
    readonly buildRequest: (task: SyncTask) => (SyncRunInput & {
        readonly groupId: string;
        readonly runKey: string;
    }) | Promise<SyncRunInput & {
        readonly groupId: string;
        readonly runKey: string;
    }>;
    /** 单轮最多消费多少条；缺省 10。不是「无限跑」，避免一次请求把队列抽干。 */
    readonly maxTasks?: number;
    /** 中止信号：已 claim 的那一条会跑完并记账，队列里剩下的不动。 */
    readonly signal?: AbortSignal;
    readonly onTaskResult?: (task: SyncTask, result: SyncRunResult) => void;
    /** 单条 PASS 任务落地后的异步收尾钩子（写基线/墓碑等）；抛错则该任务按失败记账，绝不假装完成。 */
    readonly onTaskSuccess?: (task: SyncTask, result: SyncRunResult) => Promise<void>;
    /**
     * 把「PASS 任务的完成」推迟给调用方（BUG-08）：给了这个回调就**不**立刻 `queue.complete`，
     * 由调用方在远端清单 CAS 提交成功之后再完成。清单没提交却把任务记成 done，
     * 会让「任务成功、远端没接受」这种半写状态再也无法被发现。
     */
    readonly deferCompletion?: (taskId: string) => void;
    /**
     * 把「本任务的进度通道」接到执行器上，返回清理函数（runPending 在该任务结束后调用）。
     *
     * 为什么是这个形状：执行器只认一个 `onProgress` 回调（D4），但它不知道自己在跑哪条任务；
     * 由运行时在这层做「当前任务」的绑定，runner 只管把事件记进任务并写回队列。
     */
    readonly attachProgress?: (task: SyncTask, report: (event: SectionProgressEvent) => void) => (() => void) | undefined;
}
export interface RunPendingReport {
    readonly claimed: number;
    readonly succeeded: number;
    /** 落终态（不可重试）的条数。 */
    readonly failed: number;
    /** 交回队列等退避的条数（可重试）。 */
    readonly retried: number;
    readonly stopped: 'idle' | 'limit' | 'aborted';
    /** 仅当本轮为 pull 且远端尚未初始化 v2 清单（`remote.status === 'missing'`）时置 true，供前端平滑回退到 v1 合并向导。 */
    readonly remoteMissing?: boolean;
    /**
     * 远端清单 CAS 的实际尝试次数（BUG-08）；仅 >1（发生过冲突重试）时出现。
     * 留给 R4 崩溃注入与诊断：重试是收敛行为，不是错误，但必须可观测。
     */
    readonly manifestCasAttempts?: number;
    /** BUG-21：本轮触发的降级或非致命告警提示（去重后透出，绝不静默吞掉）。 */
    readonly notices?: readonly string[];
}
/** 默认单轮上限。做成常量而不是散落魔数：调用方可用 `maxTasks` 覆盖。 */
export declare const DEFAULT_RUN_PENDING_LIMIT = 10;
/** 每次 flush 最多带多少行（与队列的 `TASK_LOG_MAX_LINES` 同量级，避免一次写太大）。 */
export declare const PROGRESS_FLUSH_LINES = 25;
/**
 * 消费队列：一轮最多 `maxTasks` 条，空闲即退出。
 *
 * 记账口径：`queue.complete` 只在 `PASS` 时调用；其余结果与抛错都走 `queue.fail`，
 * 由队列决定「排下一次」还是「落终态」—— runner 不自己算退避、不自己写 dead。
 *
 * 进度/日志：执行器的对象级事件先进本任务的缓冲，按 `PROGRESS_FLUSH_LINES` 与任务收尾各 flush 一次
 * 到 `queue.reportProgress`（增量行 + 最近一次 `done/total`）。队列按 `TASK_LOG_MAX_LINES` 截断。
 */
export declare function runPending(queue: TaskQueue, engine: SyncRunnerEngine, options: RunPendingOptions): Promise<RunPendingReport>;
