import type { SyncPhase, SyncTask, TaskQueue } from '../contracts.ts';
/** 快照文件 schema 标识（与 v1 的 `dsh-sync-state` 区分，避免误读）。 */
export declare const TASK_SNAPSHOT_SCHEMA = "dsh-sync-tasks";
/** 快照文件格式版本。 */
export declare const TASK_SNAPSHOT_VERSION = 1;
/** 退避基数（§6.4：base 1s）。 */
export declare const TASK_BACKOFF_BASE_MS = 1000;
/** 退避上限（§6.4：max 1h）。 */
export declare const TASK_BACKOFF_MAX_MS: number;
/** 抖动比例（§6.4：±20%）。 */
export declare const TASK_BACKOFF_JITTER_RATIO = 0.2;
/** 达到该尝试次数后失败即 `dead`（§6.4：attempts >= 8 → dead，保留给 UI 重试）。 */
export declare const TASK_MAX_ATTEMPTS = 8;
/** 单条任务元数据上限（§6.4：≤ 1 KB，不含 payload）。 */
export declare const TASK_METADATA_MAX_BYTES = 1024;
/**
 * payload 允许出现的键（计划 §11.3 裁决 2 的白名单）。
 *
 * 存在的理由：队列是**明文**（`tasks.json` + journal），所以进队列的只能是「指向内容的引用」，
 * 不能是内容本身。白名单 = 「这条任务要动哪个对象、叫什么、多大、第几次尝试、何时」——
 * 这些字段让任务在崩溃后可重建，同时不含任何分区字节。
 *
 * 逐键含义（多一个键就要能说出它为什么不是内容是元数据）：
 * - `id` / `groupId` / `providerId` / `snapshotId` / `sectionId`：标识符，只说明身份；
 * - `kind`：任务种类（与 `SyncTask.kind` 同义，便于账本行自解释）；
 * - `objectPath` / `hash` / `size` / `seq`：远端对象引用（路径、内容哈希、体积、序号）；
 * - `attempts`：重试次数（与任务字段冗余，便于跨重启对照）；
 * - `createdAt` / `updatedAt` / `at`：时间戳；
 * - `trigger`：触发源（`manual` / `timer` / `startup` / …）。它出现在这里是因为
 *   `coordinator/sync-group.ts` 的 `taskDraft()` 把它写进 payload；**值必须过
 *   `TASK_TRIGGER_PATTERN` 收形**（小写字母数字连字符、3–24 字符），不是任意字符串放行——
 *   白名单的判据是「元数据」，一个 8 KB 的自由文本塞进 `trigger` 同样是内容。权威枚举在
 *   `src/sync/v2/coordinator/types.ts` 的 `TriggerSource`；这里**不 import 它**（`state/`
 *   不得反向依赖 `coordinator/`，否则队列又会拖上编排层），形状校验是这一侧的独立底线。
 *
 * 明确**不在**白名单里的（来了就 `payload-not-allowed`）：`sections` / `content` / `base64` /
 * `bytes` / `data` 这类会带内容或聚合结构的键。需要动多个分区时**一个任务只带一个 `sectionId`**，
 * 由调用方拆成多条任务——这既符合白名单，也让账本粒度与恢复粒度一致。
 */
export declare const TASK_PAYLOAD_ALLOWED_KEYS: readonly string[];
/**
 * payload 里单个字符串值的长度上限。
 *
 * 定 512 的理由：白名单键的取值最长是 `objectPath`（深目录 + 长文件名也很少破千），而 512 已经
 * 远小于任何有意义的**内容**分片；超限说明调用方把内容塞进了元数据字段（典型是把文件正文塞进
 * `id`）。这里按字符数计（`String.length`），不按字节——元数据字段的语义是「标识」而非「数据」，
 * 字符口径已足够拦下内容。
 */
export declare const TASK_PAYLOAD_MAX_STRING_LENGTH = 512;
/**
 * `trigger` 值的形状（D-1：`sync-group.ts` 的 `taskDraft()` 把触发源写进 payload，白名单原来没有它，
 * 于是**每一次**真实入队都会被自己的白名单拒掉）。
 *
 * 收形而不是放行任意字符串的理由：`trigger` 是**枚举身份**，不是自由文本。权威枚举在
 * `coordinator/types.ts` 的 `TriggerSource`（manual / timer / startup / remote-change /
 * local-change / network-recovery / resume，最长 16 字符）；这里按「小写字母开头、小写字母数字
 * 连字符、总长 3–24」判，既覆盖全部枚举值，也给未来加触发源留余量，同时把「把 8 KB 文本塞进
 * trigger」这类内容搬运在最外一层拦下。`state/` 不 import `coordinator/`，所以形状是独立判据，
 * 不跟枚举同源漂移——枚举新增一个不合形状的值时，这一侧会当场拒而不是静默放进明文队列。
 */
export declare const TASK_TRIGGER_PATTERN: RegExp;
/** 账本压缩阈值：超过该行数就把账本清空（快照已是权威，清空即压缩）。 */
export declare const TASK_JOURNAL_COMPACT_LINES = 1000;
/**
 * 任务日志窗口（`SyncTask.log`）：只留最后 N 行，超出丢最旧。
 *
 * 为什么是滚动窗口而不是全量：日志是**观测**，不是权威状态；任务可能写上万对象，
 * 全量存会把 tasks.json 撑成内容库（§6.4 明说队列只存 ≤1 KB 元数据）。
 */
export declare const TASK_LOG_MAX_LINES = 100;
/** 进度观测每写多少条账本才落一次快照（进度是高频事件，逐条重写整份快照代价过高）。 */
export declare const TASK_PROGRESS_SNAPSHOT_EVERY = 25;
/** 快照文件名。 */
export declare const TASK_SNAPSHOT_FILE = "tasks.json";
/** 追加式账本文件名。 */
export declare const TASK_JOURNAL_FILE = "tasks.journal.jsonl";
/** 队列错误码（`TaskQueueError.code`）。 */
export type TaskQueueErrorCode = 'queue-corrupt' | 'task-not-found' | 'task-state' | 'metadata-too-large' | 'payload-not-allowed' | 'idempotency-conflict';
/** 队列的显式失败：带机器可读 code，调用方不必解析 message。 */
export declare class TaskQueueError extends Error {
    readonly code: TaskQueueErrorCode;
    constructor(code: TaskQueueErrorCode, message: string);
}
/**
 * 持久化任务记录：`SyncTask` 的冻结字段 + 运行锚点。
 *
 * 为什么锚点不写进 `contracts.ts`：`contracts.ts` 已冻结（提交 fd0e5768），`SyncTask` 的字段集
 * 是跨 WS 接口，不得为 WS-A 的实现细节加字段。锚点是**持久化实现**的一部分，由本文件持有；
 * fsm 的 `RunAnchors` 刻意用最小结构类型，两者靠结构兼容对接。
 */
export interface PersistedSyncTask extends SyncTask {
    /** 进入失败的时刻（ISO-8601）；`retrying` 续跑与 `recovering` 取消闸门的依据 */
    failedAt?: string;
    /** 失败发生时所处阶段（供 `canCancelFromRecovering` 判定是否进过提交阶段） */
    failedPhase?: SyncPhase;
    /** 暂停时刻（ISO-8601）；由编排层在进入 `paused` 时写入 */
    pausedAt?: string;
    /** 失败/暂停前所处的主链阶段（`retrying`/`paused` 的续跑目标） */
    resumePhase?: SyncPhase;
    /** 最近一次 claim 的时刻（诊断用，不参与调度） */
    claimedAt?: string;
}
/** 退避策略（可注入，便于测边界；缺省即 §6.4 的取值）。 */
export interface TaskBackoffPolicy {
    readonly baseMs: number;
    readonly maxMs: number;
    readonly jitterRatio: number;
    readonly maxAttempts: number;
}
/**
 * 首开崩溃回收的守卫（BUG-09）：包住一次 `recoverLocked()`。
 *
 * 生产注入的是 `runWithMutationLock` 端口（`engine/queue-registry.ts` 组装）；测试可直接给直通。
 * **未注入 = 无锁环境**：仍会回收（机制自足），锁由调用方持有 —— `sync-v2-run` 的门本来就是
 * 全程持锁的；注入端口的意义是让队列**自己核验**，覆盖 `GET /tasks` 这类不在门内的首开。
 */
export type RecoveryLockGuard = <T>(run: () => Promise<T>) => Promise<T>;
/** 队列构造参数。 */
export interface TaskQueueOptions {
    /** 落盘目录（生产为 `<DSH_HOME>/sync/v2`，测试为临时目录） */
    readonly dir: string;
    /** 时钟（毫秒）；测试注入以验证退避边界 */
    readonly now?: () => number;
    /** 抖动源，返回 [0,1)；缺省 `Math.random`。测试注入 0.5 得到零抖动 */
    readonly random?: () => number;
    /** 退避策略覆盖 */
    readonly backoff?: Partial<TaskBackoffPolicy>;
    /** 首开回收守卫（见 `RecoveryLockGuard`）；缺省按「调用方已持锁」直接回收 */
    readonly withRecoveryLock?: RecoveryLockGuard;
    /** BUG-20：写操作跨进程环境锁守卫；缺省按「调用方已持锁」直接写盘 */
    readonly withWriteLock?: RecoveryLockGuard;
}
/** 持久化任务队列（§6.4 `TaskQueue` 的实现）。 */
export declare class PersistentTaskQueue implements TaskQueue {
    private readonly dir;
    private readonly snapshotPath;
    private readonly journalPath;
    private readonly now;
    private readonly random;
    private readonly policy;
    private readonly tasks;
    private seq;
    private journalLinesSinceSnapshot;
    /** 进度观测自上次快照以来的条数（见 `TASK_PROGRESS_SNAPSHOT_EVERY`）。 */
    private progressWritesSinceSnapshot;
    private loaded;
    private chain;
    /** 首开回收守卫（可后置注入，见 `attachRecoveryLock`）；undefined = 无锁环境。 */
    private withRecoveryLock;
    /** BUG-20：队列写操作跨进程锁守卫（可后置注入，见 `attachWriteLock`）。 */
    private withWriteLock;
    /** 首开回收是否已了结（成功或确认无残留）；false 时每次 `claim()` 都会重试。 */
    private recoverySettled;
    /** 最近一次回收被推迟的原因（`null` = 没推迟）；诊断面，测试也按它断言。 */
    private recoveryDeferred;
    /** 读到的历史告警键（任务 id + 告警内容），避免同一条告警重启后反复追加。 */
    private warnedNotes;
    constructor(opts: TaskQueueOptions);
    /**
     * 注入/更新首开回收守卫（BUG-09）。
     *
     * 为什么允许后置：`assemble` 在 boot 期就 `getSyncV2Queue(syncDir)` 建了实例，
     * 那时 `host.mutationLock` 还没赋值（`index.ts` 锁在更后面才创建）；真正的端口是
     * `runtime` 首轮跑之前才拿得到的。后置注入让同一个实例在拿到锁之后补上守卫，
     * 不必为了一个端口把队列拆成两代实例（那会让「一条任务只被跑一次」失效）。
     */
    attachRecoveryLock(guard: RecoveryLockGuard): void;
    /** 注入/更新队列写操作跨进程锁守卫（BUG-20）。 */
    attachWriteLock(guard: RecoveryLockGuard): void;
    /** 诊断：上一次首开回收被推迟的原因（`null` = 未推迟过）。 */
    get lastRecoveryDeferral(): string | null;
    enqueue(task: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>): Promise<SyncTask>;
    claim(): Promise<SyncTask | null>;
    complete(id: string, result?: unknown): Promise<void>;
    fail(id: string, error: SyncTask['error']): Promise<void>;
    cancel(id: string): Promise<void>;
    /**
     * 报告运行中任务的进度与日志**增量**。
     *
     * 语义要点：
     * - `log` 只收**新增行**（队列侧追加并按 `TASK_LOG_MAX_LINES` 截断）。累计数组会在
     *   重启回放后翻倍，增量才是幂等形状；
     * - 只有 `running` 任务接受进度：终态任务再报就是竞态（complete/fail 已落账），静默忽略；
     * - 账本先行，快照按 `TASK_PROGRESS_SNAPSHOT_EVERY` 节流：每个对象都重写整份快照不可接受。
     */
    reportProgress(id: string, patch: {
        readonly progress?: SyncTask['progress'];
        readonly log?: readonly string[];
    }): Promise<void>;
    /**
     * 暂停 / 恢复一个**排队中**的任务（端口 `setPaused` 落到这里）。
     *
     * 为什么不用 `state: 'paused'`：`SyncTask.state` 是 `contracts.ts` 冻结的六值联合（无 `paused`），
     * 暂停是「排队中但不许被 claim」的标记，落 `pausedAt` 锚点最省语义 —— 状态仍是 `queued`，
     * 恢复时清锚点即回到可调度。非 `queued` 态（`running` / 终态）暂停无意义且会与在飞执行打架，
     * 故显式报 `task-state`，绝不静默成功。
     */
    setPaused(id: string, paused: boolean): Promise<void>;
    list(filter?: {
        state?: SyncTask['state'];
    }): Promise<SyncTask[]>;
    recover(): Promise<void>;
    /** `list()` 的带锚点版本（`SyncTask` 冻结字段里没有 `failedAt`，编排层需要它做续跑判定）。 */
    get(id: string): Promise<PersistedSyncTask | null>;
    private serial;
    private serialWrite;
    private enqueueLocked;
    private claimLocked;
    private completeLocked;
    private failLocked;
    private reportProgressLocked;
    private cancelLocked;
    private setPausedLocked;
    private recoverLocked;
    private ensureLoaded;
    /**
     * 首次加载后的崩溃残留回收（BUG-09 的真正接线点）。
     *
     * 为什么必须在这里、而不是「启动时调一次 `recover()`」：队列实例是**惰性**打开的
     * （`assemble` 只构造、首次 `claim()/enqueue()/list()` 才读盘），生产里没有任何一个
     * 「启动时」能保证跑在 claim 之前。把它挂在首开上，等价于「打开 = 自愈」。
     *
     * 语义：
     * - 无 `running` 残留 → 直接了结，不取锁（不给正常路径加一次跨进程 IO）。
     * - 有残留 → 走守卫（生产是跨进程环境锁）：**锁在手上才重排队**。理由：v2 跑一轮会全程
     *   持同一把锁（`withMutationGate('sync-v2-run')`），所以「我拿到了锁」就等于「没有
     *   别的进程真的在跑这条任务」，此时残留只可能是崩溃留下的僵尸。
     * - **未注入守卫 ≠ 不回收**：机制必须自足（否则「谁忘了注入端口」就等于缺陷复发）。
     *   未注入时按既有口径直接回收 —— 此时锁由调用方持有（`sync-v2-run` 的门、
     *   `utils/env-lock` 的约定），队列不替它再抢一次。
     * - 守卫抛 `EnvironmentLockUnavailableError`（锁被别处持有 / 残留锁 / 端口还没就绪）→
     *   记 deferred 并**放行本次操作**：一次并发的正常写不该把队列读挂掉；下一次 `claim()`
     *   还会再试（见 `claimLocked`）。这与 `queue-corrupt` 的上抛口径不同：坏文件必须炸，
     *   锁竞争只是「这次没轮到」。
     */
    private autoRecover;
    /** 把「回收被推迟」记成一条账本告警（只在持锁调用路径里用；同一条按任务 id + 内容去重）。 */
    private appendRecoveryNotice;
    /**
     * 读侧非阻塞告警（W21 附件 a）：历史 payload 带白名单外的键时，往 journal 记一条 `warn`，
     * 但不拒载、不抛错、不回显值。
     *
     * 为什么写进 journal 而不是只 `console.warn`：队列自己的账本才是「发生过什么」的唯一
     * 载体（诊断接口按账本读），进程日志会随重启消失；而 `warn` 行带 `note`，回放时可跳过，
     * 不参与状态重建。
     */
    private warnPayloadAnomalies;
    private commit;
    private commitAll;
    /** 账本先行：先落可回放的事件，再写压缩快照（顺序反了会让「快照写了、账本没写」的崩溃丢事件）。 */
    private appendJournal;
    /** 只追加一条 `warn` 行（不动快照：告警不是状态，写快照等于把读侧变成写路径）。 */
    private appendWarning;
    private appendLine;
    private writeSnapshot;
    private mustGet;
    /** §6.4 退避：base × 2^(attempts-1)，封顶 max，±jitter。 */
    computeBackoffMs(attempts: number): number;
}
/** 读侧告警前缀（journal `warn` 行 `note` 的可检索标记；测试与诊断按它定位）。 */
export declare const TASK_PAYLOAD_WARNING_PREFIX = "payload-not-whitelisted: ";
/**
 * 「崩溃残留回收被推迟」的告警前缀（BUG-09 的可观测面）。
 *
 * 只在**持锁**时写：没有锁就写账本等于把 INV-11 反过来踩。它回答的是生产上最要紧的那个
 * 问题——「明明有僵尸任务，为什么这一轮没自愈」。
 */
export declare const TASK_RECOVERY_DEFERRED_PREFIX = "recovery-deferred: ";
