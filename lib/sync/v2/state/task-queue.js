/**
 * 同步 2.0 · 持久化任务队列（计划 §6.4；审计条目 R-10 / R-12 / R-14）。
 *
 * 为什么要有这个文件（v1 的病根）：R-10「重启即失忆」——队列与退避只活在内存里，
 * 桌面重开或 CLI 各跑一次就丢；R-12「跨进程状态互覆盖」——同一份队列被两个写者整份覆盖；
 * R-14「历史损坏拖垮整轮同步」——一份读不出/读半截的持久化文件把整轮同步打成失败。
 *
 * 落盘形态（与 §6.4 一致）：
 * - `<dir>/tasks.json`：压缩快照（`atomicWriteFile` 临时文件 + fsync + rename 原子替换）；
 * - `<dir>/tasks.journal.jsonl`：追加式事件账本，每行一条 `{seq, at, op, task}`；
 * - 加载顺序 = 先读快照、再回放 `seq > 快照 seq` 的账本行（last-wins），故「快照写失败但账本已落」
 *   仍然可重建；压缩阈值见 `TASK_JOURNAL_COMPACT_LINES`。
 *
 * 三道纪律：
 * 1. **单一写入者（本进程内）**：所有变更排进一条 promise 链，两笔写不交叠。
 *    **不做跨进程文件锁**（与 `src/sync/state-writes.ts` 同口径：跨进程互斥不属于本文件，
 *    不能在这里冒充；v2 的跨进程单写者由协调层/StateStore 承担）。
 * 2. **损坏 ≠ 空**（R-03 同族）：`tasks.json` 结构不对、账本中间行解析不了 → 抛
 *    `TaskQueueError('queue-corrupt')`，绝不静默当空队列继续跑（那会把待办任务全部当成不存在）。
 *    账本**末尾**的半截行是崩溃残留，允许跳过（追加写只会截断最后一行）。
 * 3. **payload 白名单（计划 §11.3 裁决 2）**：明文可接受，因为队列只放**引用**不放内容——
 *    `tasks.json` / journal 里只允许出现 `TASK_PAYLOAD_ALLOWED_KEYS` 的元数据键（id / kind /
 *    objectPath / hash / attempts / 时间戳这类），值只能是标量。出现白名单外的键、二进制、
 *    嵌套结构、超长字符串一律 `TaskQueueError('payload-not-allowed')`，且错误里只写**违禁键名**、
 *    绝不回显值（与日志脱敏同口径）。**内容保护不在这一层**：分区内容字节只经
 *    `src/sync/v2/security/sealed-blob.ts` 加封后外置，队列任何情况下都不承接明文内容。
 *    元数据（除 payload）超过 1 KB 同样拒绝入队（§6.4）。
 * 4. **读侧只告警、不 fail-closed（W21 附件 a）**：历史记录若带白名单外的 payload 键，`open()`
 *    照常加载并在 journal 里追加一条 `warn` 事件（只写键名 / 违规类型，不写值），**不抛错**。
 *    理由：队列是明文历史，一条旧记录不该让整条队列打不开（R-14 同族口径：历史读失败不得
 *    拖垮整轮）；真正的拒绝发生在写入侧（第 3 条），新数据进不来。同一条告警按「任务 id +
 *    告警内容」去重，重启不会无限追加。
 * 5. **打开即自愈（BUG-09）**：`recover()` 原来只在单测里被调用，生产里崩溃残留的 `running`
 *    任务永远不会被重排队 —— `enqueue()` 见同 `idempotencyKey` 处于 `running` 就合并（保持
 *    `running`），`claim()` 只认 `queued` 恒回 `null`，该分区静默空转（`claimed: 0, idle`）。
 *    现在首次读盘结束时自动回收一次。注入 `withRecoveryLock` 时回收在跨进程锁内执行
 *    （`engine/queue-registry.ts` 组装）；未注入时按「调用方已持锁」的口径直接回收 ——
 *    机制必须自足，不能靠「谁记得注入端口」。锁被别处持有时记 deferred、本次操作照常放行、
 *    下一次 `claim()` 再试。
 *
 * 退避（§6.4）：`base 1s × 2^(attempts-1)`，封顶 1h，抖动 ±20%，`attempts >= 8 → dead`。
 * `attempts` 在 `claim()` 时自增（一次 claim 就是一次尝试），故首次失败等 1s，第二次 2s……
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile } from '../../../utils/atomic-write.js';
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.js';
import { isENOENT } from '../../../utils/guards.js';
/** 快照文件 schema 标识（与 v1 的 `dsh-sync-state` 区分，避免误读）。 */
export const TASK_SNAPSHOT_SCHEMA = 'dsh-sync-tasks';
/** 快照文件格式版本。 */
export const TASK_SNAPSHOT_VERSION = 1;
/** 退避基数（§6.4：base 1s）。 */
export const TASK_BACKOFF_BASE_MS = 1_000;
/** 退避上限（§6.4：max 1h）。 */
export const TASK_BACKOFF_MAX_MS = 60 * 60 * 1_000;
/** 抖动比例（§6.4：±20%）。 */
export const TASK_BACKOFF_JITTER_RATIO = 0.2;
/** 达到该尝试次数后失败即 `dead`（§6.4：attempts >= 8 → dead，保留给 UI 重试）。 */
export const TASK_MAX_ATTEMPTS = 8;
/** 单条任务元数据上限（§6.4：≤ 1 KB，不含 payload）。 */
export const TASK_METADATA_MAX_BYTES = 1_024;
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
export const TASK_PAYLOAD_ALLOWED_KEYS = [
    'id',
    'kind',
    'groupId',
    'providerId',
    'snapshotId',
    'sectionId',
    'trigger',
    'direction',
    'objectPath',
    'hash',
    'size',
    'seq',
    'attempts',
    'createdAt',
    'updatedAt',
    'at',
];
/**
 * payload 里单个字符串值的长度上限。
 *
 * 定 512 的理由：白名单键的取值最长是 `objectPath`（深目录 + 长文件名也很少破千），而 512 已经
 * 远小于任何有意义的**内容**分片；超限说明调用方把内容塞进了元数据字段（典型是把文件正文塞进
 * `id`）。这里按字符数计（`String.length`），不按字节——元数据字段的语义是「标识」而非「数据」，
 * 字符口径已足够拦下内容。
 */
export const TASK_PAYLOAD_MAX_STRING_LENGTH = 512;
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
export const TASK_TRIGGER_PATTERN = /^[a-z][a-z0-9-]{2,23}$/;
/** `trigger` 形状违规的提示（ASCII，不含值）。 */
const TRIGGER_SHAPE_VIOLATION = "'trigger' must match /^[a-z][a-z0-9-]{2,23}$/ (see TriggerSource in coordinator/types.ts)";
/** `direction` 枚举白名单（与 `SyncDirection` 同源，只放三档，不回显违禁值）。 */
const TASK_DIRECTION_VALUES = new Set(['pull', 'push', 'bidirectional']);
const DIRECTION_SHAPE_VIOLATION = "'direction' must be one of pull | push | bidirectional (see SyncDirection in coordinator/types.ts)";
const TASK_PAYLOAD_KEY_SET = new Set(TASK_PAYLOAD_ALLOWED_KEYS);
/** 账本压缩阈值：超过该行数就把账本清空（快照已是权威，清空即压缩）。 */
export const TASK_JOURNAL_COMPACT_LINES = 1_000;
/**
 * 任务日志窗口（`SyncTask.log`）：只留最后 N 行，超出丢最旧。
 *
 * 为什么是滚动窗口而不是全量：日志是**观测**，不是权威状态；任务可能写上万对象，
 * 全量存会把 tasks.json 撑成内容库（§6.4 明说队列只存 ≤1 KB 元数据）。
 */
export const TASK_LOG_MAX_LINES = 100;
/** 进度观测每写多少条账本才落一次快照（进度是高频事件，逐条重写整份快照代价过高）。 */
export const TASK_PROGRESS_SNAPSHOT_EVERY = 25;
/** 快照文件名。 */
export const TASK_SNAPSHOT_FILE = 'tasks.json';
/** 追加式账本文件名。 */
export const TASK_JOURNAL_FILE = 'tasks.journal.jsonl';
/** 队列的显式失败：带机器可读 code，调用方不必解析 message。 */
export class TaskQueueError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'TaskQueueError';
        this.code = code;
    }
}
const TASK_STATES = [
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'dead',
];
const TASK_KINDS = ['sync', 'push', 'pull', 'verify', 'undo', 'migrate'];
const DEFAULT_POLICY = {
    baseMs: TASK_BACKOFF_BASE_MS,
    maxMs: TASK_BACKOFF_MAX_MS,
    jitterRatio: TASK_BACKOFF_JITTER_RATIO,
    maxAttempts: TASK_MAX_ATTEMPTS,
};
/** 持久化任务队列（§6.4 `TaskQueue` 的实现）。 */
export class PersistentTaskQueue {
    dir;
    snapshotPath;
    journalPath;
    now;
    random;
    policy;
    tasks = new Map();
    seq = 0;
    journalLinesSinceSnapshot = 0;
    /** 进度观测自上次快照以来的条数（见 `TASK_PROGRESS_SNAPSHOT_EVERY`）。 */
    progressWritesSinceSnapshot = 0;
    loaded = false;
    chain = Promise.resolve();
    /** 首开回收守卫（可后置注入，见 `attachRecoveryLock`）；undefined = 无锁环境。 */
    withRecoveryLock;
    /** BUG-20：队列写操作跨进程锁守卫（可后置注入，见 `attachWriteLock`）。 */
    withWriteLock;
    /** 首开回收是否已了结（成功或确认无残留）；false 时每次 `claim()` 都会重试。 */
    recoverySettled = false;
    /** 最近一次回收被推迟的原因（`null` = 没推迟）；诊断面，测试也按它断言。 */
    recoveryDeferred = null;
    /** 读到的历史告警键（任务 id + 告警内容），避免同一条告警重启后反复追加。 */
    warnedNotes = new Set();
    constructor(opts) {
        this.dir = opts.dir;
        this.snapshotPath = path.join(this.dir, TASK_SNAPSHOT_FILE);
        this.journalPath = path.join(this.dir, TASK_JOURNAL_FILE);
        this.now = opts.now ?? Date.now;
        this.random = opts.random ?? Math.random;
        this.policy = { ...DEFAULT_POLICY, ...(opts.backoff ?? {}) };
        this.withRecoveryLock = opts.withRecoveryLock;
        this.withWriteLock = opts.withWriteLock;
    }
    /**
     * 注入/更新首开回收守卫（BUG-09）。
     *
     * 为什么允许后置：`assemble` 在 boot 期就 `getSyncV2Queue(syncDir)` 建了实例，
     * 那时 `host.mutationLock` 还没赋值（`index.ts` 锁在更后面才创建）；真正的端口是
     * `runtime` 首轮跑之前才拿得到的。后置注入让同一个实例在拿到锁之后补上守卫，
     * 不必为了一个端口把队列拆成两代实例（那会让「一条任务只被跑一次」失效）。
     */
    attachRecoveryLock(guard) {
        this.withRecoveryLock = guard;
    }
    /** 注入/更新队列写操作跨进程锁守卫（BUG-20）。 */
    attachWriteLock(guard) {
        this.withWriteLock = guard;
    }
    /** 诊断：上一次首开回收被推迟的原因（`null` = 未推迟过）。 */
    get lastRecoveryDeferral() {
        return this.recoveryDeferred;
    }
    async enqueue(task) {
        return this.serialWrite(() => this.enqueueLocked(task));
    }
    async claim() {
        return this.serialWrite(() => this.claimLocked());
    }
    async complete(id, result) {
        // `result` 不入队列记录：任务结果由编排层落自己的账本（§6.4 明确队列只存 ≤1 KB 元数据）
        void result;
        await this.serialWrite(() => this.completeLocked(id));
    }
    async fail(id, error) {
        await this.serialWrite(() => this.failLocked(id, error));
    }
    async cancel(id) {
        await this.serialWrite(() => this.cancelLocked(id));
    }
    /**
     * 报告运行中任务的进度与日志**增量**。
     *
     * 语义要点：
     * - `log` 只收**新增行**（队列侧追加并按 `TASK_LOG_MAX_LINES` 截断）。累计数组会在
     *   重启回放后翻倍，增量才是幂等形状；
     * - 只有 `running` 任务接受进度：终态任务再报就是竞态（complete/fail 已落账），静默忽略；
     * - 账本先行，快照按 `TASK_PROGRESS_SNAPSHOT_EVERY` 节流：每个对象都重写整份快照不可接受。
     */
    async reportProgress(id, patch) {
        await this.serialWrite(() => this.reportProgressLocked(id, patch));
    }
    /**
     * 暂停 / 恢复一个**排队中**的任务（端口 `setPaused` 落到这里）。
     *
     * 为什么不用 `state: 'paused'`：`SyncTask.state` 是 `contracts.ts` 冻结的六值联合（无 `paused`），
     * 暂停是「排队中但不许被 claim」的标记，落 `pausedAt` 锚点最省语义 —— 状态仍是 `queued`，
     * 恢复时清锚点即回到可调度。非 `queued` 态（`running` / 终态）暂停无意义且会与在飞执行打架，
     * 故显式报 `task-state`，绝不静默成功。
     */
    async setPaused(id, paused) {
        await this.serialWrite(() => this.setPausedLocked(id, paused));
    }
    async list(filter) {
        return this.serial(async () => {
            await this.ensureLoaded();
            const state = filter?.state;
            const rows = [...this.tasks.values()].filter((task) => state === undefined || task.state === state);
            return rows.sort(compareTasks).map(cloneTask);
        });
    }
    async recover() {
        await this.serialWrite(() => this.recoverLocked());
    }
    /** `list()` 的带锚点版本（`SyncTask` 冻结字段里没有 `failedAt`，编排层需要它做续跑判定）。 */
    async get(id) {
        return this.serial(async () => {
            await this.ensureLoaded();
            const task = this.tasks.get(id);
            return task === undefined ? null : cloneTask(task);
        });
    }
    // ── 串行链 ────────────────────────────────────────────────
    serial(op) {
        const run = this.chain.then(op, op);
        this.chain = run.then(() => undefined, () => undefined);
        return run;
    }
    serialWrite(op) {
        if (this.withWriteLock === undefined)
            return this.serial(op);
        return this.serial(() => this.withWriteLock(async () => {
            // BUG-27：跨进程持锁写前必须从盘面刷新快照与账本，防止多进程各自缓存旧内存态互相覆盖（lost update）。
            if (this.loaded) {
                this.loaded = false;
                this.tasks.clear();
                this.seq = 0;
                this.journalLinesSinceSnapshot = 0;
                this.warnedNotes.clear();
            }
            return await op();
        }));
    }
    // ── 入队 / 去重合并 ────────────────────────────────────────
    async enqueueLocked(input) {
        await this.ensureLoaded();
        assertMetadataSize(input);
        assertPayloadWhitelisted(input.payload);
        const nowMs = this.now();
        const nowIso = toIso(nowMs);
        const existing = [...this.tasks.values()].find((task) => task.idempotencyKey === input.idempotencyKey && (task.state === 'queued' || task.state === 'running'));
        if (existing !== undefined) {
            // 去重合并只认「同 key 同 kind 同 group」：三者任一不同即调用方把不同的活塞进了同一个 key，
            // 静默合并会把两个任务的目标搅在一起，故显式拒绝（宁可炸也不猜）。
            if (existing.kind !== input.kind || existing.groupId !== input.groupId) {
                throw new TaskQueueError('idempotency-conflict', `idempotencyKey ${input.idempotencyKey} already used by kind=${existing.kind} groupId=${existing.groupId}`);
            }
            const merged = {
                ...existing,
                priority: minPriority(existing.priority, input.priority),
                providerId: input.providerId ?? existing.providerId,
                payload: input.payload,
                phase: input.phase ?? existing.phase,
                updatedAt: nowIso,
            };
            this.tasks.set(merged.id, merged);
            await this.commit('merge', merged);
            return cloneTask(merged);
        }
        const created = {
            ...input,
            id: crypto.randomUUID(),
            state: 'queued',
            attempts: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        this.tasks.set(created.id, created);
        await this.commit('enqueue', created);
        return cloneTask(created);
    }
    // ── claim / complete / fail / cancel / recover ────────────
    async claimLocked() {
        await this.ensureLoaded();
        // 首开那次可能因为锁不在手上被推迟（见 `autoRecover`）：claim 是「僵尸能不能复活」的
        // 唯一关口，每次到这里都再试一次 —— 生产里的形状是「首开在门内被推迟、下一轮拿到锁后自愈」，
        // 只试一次等于把 P0 原样留下。
        await this.autoRecover();
        const nowMs = this.now();
        const candidates = [...this.tasks.values()].filter((task) => task.state === 'queued' && task.pausedAt === undefined && isDue(task, nowMs));
        candidates.sort(compareTasks);
        const picked = candidates[0];
        if (picked === undefined)
            return null;
        const claimed = {
            ...picked,
            state: 'running',
            attempts: picked.attempts + 1,
            claimedAt: toIso(nowMs),
            updatedAt: toIso(nowMs),
        };
        delete claimed.nextAttemptAt;
        this.tasks.set(claimed.id, claimed);
        await this.commit('claim', claimed);
        return cloneTask(claimed);
    }
    async completeLocked(id) {
        await this.ensureLoaded();
        const task = this.mustGet(id);
        if (task.state !== 'running') {
            throw new TaskQueueError('task-state', `cannot complete task ${id} in state ${task.state}`);
        }
        const done = { ...task, state: 'succeeded', updatedAt: toIso(this.now()) };
        delete done.nextAttemptAt;
        this.tasks.set(id, done);
        await this.commit('complete', done);
    }
    async failLocked(id, error) {
        await this.ensureLoaded();
        const task = this.mustGet(id);
        if (task.state !== 'running') {
            throw new TaskQueueError('task-state', `cannot fail task ${id} in state ${task.state}`);
        }
        const nowMs = this.now();
        const nowIso = toIso(nowMs);
        const failed = {
            ...task,
            error,
            // 运行锚点：失败时刻 + 失败时所处阶段。recovering 期能否取消（canCancelFromRecovering）
            // 与 retrying 能否直达续跑目标（planResume）都靠这两项，故在这里落，不留给调用方补。
            failedAt: nowIso,
            updatedAt: nowIso,
        };
        if (task.phase !== undefined)
            failed.failedPhase = task.phase;
        delete failed.claimedAt;
        if (error === undefined || error.retryable === false) {
            failed.state = 'failed';
            delete failed.nextAttemptAt;
        }
        else if (task.attempts >= this.policy.maxAttempts) {
            failed.state = 'dead';
            delete failed.nextAttemptAt;
        }
        else {
            failed.state = 'queued';
            failed.nextAttemptAt = toIso(nowMs + this.computeBackoffMs(task.attempts));
        }
        this.tasks.set(id, failed);
        await this.commit('fail', failed);
    }
    async reportProgressLocked(id, patch) {
        await this.ensureLoaded();
        const task = this.tasks.get(id);
        // 只有 running 接受观测：终态再报就是竞态（complete/fail 已落账），静默忽略而不是抛。
        if (task === undefined || task.state !== 'running')
            return;
        const next = { ...task, updatedAt: toIso(this.now()) };
        if (patch.progress !== undefined)
            next.progress = { ...patch.progress };
        const incoming = patch.log ?? [];
        if (incoming.length > 0) {
            const merged = [...(task.log ?? []), ...incoming];
            next.log = merged.length <= TASK_LOG_MAX_LINES ? merged : merged.slice(merged.length - TASK_LOG_MAX_LINES);
        }
        this.tasks.set(id, next);
        await this.appendJournal('progress', next);
        this.progressWritesSinceSnapshot += 1;
        if (this.progressWritesSinceSnapshot >= TASK_PROGRESS_SNAPSHOT_EVERY) {
            this.progressWritesSinceSnapshot = 0;
            await this.writeSnapshot();
        }
    }
    async cancelLocked(id) {
        await this.ensureLoaded();
        const task = this.mustGet(id);
        // 已落定的任务不回退：succeeded/cancelled/dead 再取消是空操作（也不写账本，免造无变更事件）。
        if (task.state === 'succeeded' || task.state === 'cancelled' || task.state === 'dead')
            return;
        const cancelled = { ...task, state: 'cancelled', updatedAt: toIso(this.now()) };
        delete cancelled.nextAttemptAt;
        delete cancelled.claimedAt;
        this.tasks.set(id, cancelled);
        await this.commit('cancel', cancelled);
    }
    async setPausedLocked(id, paused) {
        await this.ensureLoaded();
        const task = this.mustGet(id);
        if (task.state !== 'queued') {
            throw new TaskQueueError('task-state', `cannot pause task ${id} in state ${task.state}`);
        }
        // 幂等：同值重复调用不写第二条账本（否则「点两次暂停」会造出两条无变更事件）。
        const currentlyPaused = task.pausedAt !== undefined;
        if (currentlyPaused === paused)
            return;
        const nowIso = toIso(this.now());
        const next = { ...task, updatedAt: nowIso };
        if (paused) {
            next.pausedAt = nowIso;
            // 暂停前的阶段是恢复目标；没有 phase 的旧记录不凭空编一个（缺省即不写）。
            if (task.phase !== undefined)
                next.resumePhase = task.phase;
        }
        else {
            delete next.pausedAt;
            // `resumePhase` 是锚点不是标记：保留，记录「从哪一阶段续跑」，供后续失败判定追溯。
        }
        this.tasks.set(id, next);
        await this.commit('pause', next);
    }
    async recoverLocked() {
        await this.ensureLoaded();
        const running = [...this.tasks.values()].filter((task) => task.state === 'running');
        if (running.length === 0)
            return;
        const nowIso = toIso(this.now());
        const revived = [];
        for (const task of running) {
            const next = { ...task, state: 'queued', updatedAt: nowIso };
            delete next.claimedAt;
            // 立即重新排队：崩溃的不是「失败」，不该继承失败退避；attempts 保留，重复崩溃仍会触顶。
            delete next.nextAttemptAt;
            this.tasks.set(next.id, next);
            revived.push(next);
        }
        await this.commitAll('recover', revived);
    }
    // ── 持久化 ────────────────────────────────────────────────
    async ensureLoaded() {
        if (this.loaded)
            return;
        await fs.mkdir(this.dir, { recursive: true });
        const snapshot = await readSnapshot(this.snapshotPath);
        if (snapshot !== null) {
            this.seq = snapshot.seq;
            for (const task of snapshot.tasks)
                this.tasks.set(task.id, task);
        }
        const { entries: journal, repair } = await readJournal(this.journalPath);
        // 已发过的告警（task id + 内容）用来去重：重启不该把同一条历史告警反复追加进账本。
        const warned = new Set();
        for (const entry of journal) {
            if (entry.op === 'warn') {
                if (entry.note !== undefined)
                    warned.add(warnKey(entry.task.id, entry.note));
                if (entry.seq > this.seq)
                    this.seq = entry.seq;
                // 告警行不是状态变更：回放时**不**应用它的 task，避免用它覆盖快照里的真实状态。
                continue;
            }
            // 快照已包含的事件不重放；账本比快照新的才是「快照写失败/崩溃」留下的增量。
            if (entry.seq <= this.seq)
                continue;
            this.seq = entry.seq;
            this.tasks.set(entry.task.id, entry.task);
        }
        this.loaded = true;
        this.warnedNotes = warned;
        // 残行修复必须早于任何 append：`appendLine` 是 `'a'` 直写，残行还在时下一次追加会把
        // 残行和新行粘成一行 —— 那一行既非首行也非尾行，下次加载按「中间行坏」直接
        // `queue-corrupt` 把整队 fail-closed。崩溃两次就永久坏，故在这里当场修掉。
        await applyJournalRepair(this.journalPath, repair);
        await this.warnPayloadAnomalies(warned);
        // 首开崩溃回收（BUG-09）：必须放在 `loaded = true` 之后，否则 `recoverLocked()`
        // 会再进一次 `ensureLoaded()`（这里已是 loaded，直接返回，不会递归）。
        await this.autoRecover();
    }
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
    async autoRecover() {
        if (this.recoverySettled)
            return;
        const running = [...this.tasks.values()].filter((task) => task.state === 'running');
        if (running.length === 0) {
            this.recoverySettled = true;
            this.recoveryDeferred = null;
            return;
        }
        const guard = this.withRecoveryLock ?? (async (run) => await run());
        const carrier = running[0];
        const deferred = this.recoveryDeferred;
        try {
            await guard(async () => {
                await this.recoverLocked();
                // 「上次因为没锁所以没自愈」这条痕迹要在**持锁时**写进账本（告警行也是写），
                // 否则生产的不可诊断性问题只是从一个静默点挪到另一个静默点。
                if (deferred !== null && carrier !== undefined)
                    await this.appendRecoveryNotice(carrier, deferred);
            });
        }
        catch (error) {
            if (error instanceof EnvironmentLockUnavailableError) {
                this.recoveryDeferred = error.reason;
                return;
            }
            throw error;
        }
        this.recoverySettled = true;
        this.recoveryDeferred = null;
    }
    /** 把「回收被推迟」记成一条账本告警（只在持锁调用路径里用；同一条按任务 id + 内容去重）。 */
    async appendRecoveryNotice(task, reason) {
        const note = `${TASK_RECOVERY_DEFERRED_PREFIX}${reason}`;
        const key = warnKey(task.id, note);
        if (this.warnedNotes.has(key))
            return;
        this.warnedNotes.add(key);
        await this.appendWarning(task, note);
    }
    /**
     * 读侧非阻塞告警（W21 附件 a）：历史 payload 带白名单外的键时，往 journal 记一条 `warn`，
     * 但不拒载、不抛错、不回显值。
     *
     * 为什么写进 journal 而不是只 `console.warn`：队列自己的账本才是「发生过什么」的唯一
     * 载体（诊断接口按账本读），进程日志会随重启消失；而 `warn` 行带 `note`，回放时可跳过，
     * 不参与状态重建。
     */
    async warnPayloadAnomalies(alreadyWarned) {
        const pending = [];
        for (const task of [...this.tasks.values()].sort(compareTasks)) {
            const anomalies = describePayloadAnomalies(task.payload);
            if (anomalies.length === 0)
                continue;
            const note = `${TASK_PAYLOAD_WARNING_PREFIX}${anomalies.join('; ')}`;
            if (alreadyWarned.has(warnKey(task.id, note)))
                continue;
            pending.push({ task, note });
        }
        for (const item of pending)
            await this.appendWarning(item.task, item.note);
    }
    async commit(op, task) {
        await this.appendJournal(op, task);
        await this.writeSnapshot();
    }
    async commitAll(op, tasks) {
        for (const task of tasks)
            await this.appendJournal(op, task);
        await this.writeSnapshot();
    }
    /** 账本先行：先落可回放的事件，再写压缩快照（顺序反了会让「快照写了、账本没写」的崩溃丢事件）。 */
    async appendJournal(op, task) {
        this.seq += 1;
        await this.appendLine({ seq: this.seq, at: toIso(this.now()), op, task: cloneTask(task) });
    }
    /** 只追加一条 `warn` 行（不动快照：告警不是状态，写快照等于把读侧变成写路径）。 */
    async appendWarning(task, note) {
        this.seq += 1;
        // 嵌入的任务记录必须**剥掉 payload**：告警行若带着旧 payload，就等于把违规内容
        // （可能正是分区字节）又抄进账本一遍 —— 告警只该说明「哪条任务、什么键」，不该复制数据。
        // 回放时 warn 行本就跳过（不应用 task），所以剥掉不影响状态重建。
        const stripped = { ...cloneTask(task), payload: undefined };
        await this.appendLine({ seq: this.seq, at: toIso(this.now()), op: 'warn', task: stripped, note });
    }
    async appendLine(entry) {
        await fs.mkdir(this.dir, { recursive: true });
        const handle = await fs.open(this.journalPath, 'a');
        try {
            await handle.writeFile(`${JSON.stringify(entry)}\n`, 'utf8');
            await handle.sync();
        }
        finally {
            await handle.close();
        }
        this.journalLinesSinceSnapshot += 1;
    }
    async writeSnapshot() {
        const snapshot = {
            schema: TASK_SNAPSHOT_SCHEMA,
            schemaVersion: TASK_SNAPSHOT_VERSION,
            seq: this.seq,
            updatedAt: toIso(this.now()),
            tasks: [...this.tasks.values()].sort(compareTasks).map(cloneTask),
        };
        await atomicWriteFile(this.snapshotPath, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
        if (this.journalLinesSinceSnapshot > TASK_JOURNAL_COMPACT_LINES) {
            await atomicWriteFile(this.journalPath, '', { mode: 0o600 });
            this.journalLinesSinceSnapshot = 0;
        }
    }
    // ── 内部工具 ──────────────────────────────────────────────
    mustGet(id) {
        const task = this.tasks.get(id);
        if (task === undefined)
            throw new TaskQueueError('task-not-found', `task not found: ${id}`);
        return task;
    }
    /** §6.4 退避：base × 2^(attempts-1)，封顶 max，±jitter。 */
    computeBackoffMs(attempts) {
        const exponent = Math.max(0, Math.min(attempts - 1, 30));
        const raw = Math.min(this.policy.baseMs * 2 ** exponent, this.policy.maxMs);
        const jitter = (this.random() * 2 - 1) * this.policy.jitterRatio;
        return Math.max(0, Math.round(raw * (1 + jitter)));
    }
}
// ── 纯工具 ──────────────────────────────────────────────────
function cloneTask(task) {
    return structuredClone(task);
}
function toIso(ms) {
    return new Date(ms).toISOString();
}
function minPriority(a, b) {
    return a <= b ? a : b;
}
/** 优先级升序（0 最高）→ createdAt → id，保证同优先级 FIFO 且顺序可复现。 */
function compareTasks(a, b) {
    if (a.priority !== b.priority)
        return a.priority - b.priority;
    const byCreated = a.createdAt.localeCompare(b.createdAt);
    if (byCreated !== 0)
        return byCreated;
    return a.id.localeCompare(b.id);
}
/** 到期判定：缺 `nextAttemptAt` 即可取；解析不了视为到期（宁可立刻重试，也不让队列永久卡死）。 */
function isDue(task, nowMs) {
    if (task.nextAttemptAt === undefined)
        return true;
    const due = Date.parse(task.nextAttemptAt);
    return Number.isNaN(due) || due <= nowMs;
}
function assertMetadataSize(task) {
    const meta = JSON.stringify({ ...task, payload: undefined }) ?? '';
    const bytes = Buffer.byteLength(meta, 'utf8');
    if (bytes > TASK_METADATA_MAX_BYTES) {
        throw new TaskQueueError('metadata-too-large', `task metadata ${bytes} bytes exceeds ${TASK_METADATA_MAX_BYTES} bytes (payload excluded)`);
    }
}
/**
 * payload 白名单校验（计划 §11.3 裁决 2）。
 *
 * 拒收三类：白名单外的键；值不是标量（对象 / 数组 = 嵌套结构）；值像内容载荷（二进制、超长字符串）。
 * `undefined` / `null` 视为「这条任务没带元数据」，放行（JSON 序列化也不产生字节）。
 *
 * 错误信息只写**键名与违规类型**，绝不回显值：校验跑在明文队列上，若把值抄进 message，
 * 日志与报告就成了第二条泄漏通道（与 `redactValue` 同一条纪律）。
 */
function assertPayloadWhitelisted(payload) {
    if (payload === undefined || payload === null)
        return;
    if (isBinaryLike(payload)) {
        throw new TaskQueueError('payload-not-allowed', 'task payload must be a metadata object, not binary');
    }
    if (typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TaskQueueError('payload-not-allowed', `task payload must be a plain metadata object, got ${describeType(payload)}`);
    }
    const offenders = [];
    for (const [key, value] of Object.entries(payload)) {
        if (!TASK_PAYLOAD_KEY_SET.has(key)) {
            offenders.push(`'${key}' is not an allowed payload key`);
            continue;
        }
        const violation = describeValueViolation(key, value);
        if (violation !== null)
            offenders.push(violation);
    }
    if (offenders.length > 0) {
        throw new TaskQueueError('payload-not-allowed', `task payload rejected: ${offenders.join('; ')} (allowed keys: ${TASK_PAYLOAD_ALLOWED_KEYS.join(', ')})`);
    }
}
/** 读侧告警前缀（journal `warn` 行 `note` 的可检索标记；测试与诊断按它定位）。 */
export const TASK_PAYLOAD_WARNING_PREFIX = 'payload-not-whitelisted: ';
/**
 * 「崩溃残留回收被推迟」的告警前缀（BUG-09 的可观测面）。
 *
 * 只在**持锁**时写：没有锁就写账本等于把 INV-11 反过来踩。它回答的是生产上最要紧的那个
 * 问题——「明明有僵尸任务，为什么这一轮没自愈」。
 */
export const TASK_RECOVERY_DEFERRED_PREFIX = 'recovery-deferred: ';
/** 告警去重键：任务 id + 告警内容（同一任务的不同告警互不吞并）。 */
function warnKey(taskId, note) {
    return `${taskId}\u0000${note}`;
}
/**
 * 读侧非抛出版本的白名单检查：回违规片段列表（ASCII、只含键名与类型 / 长度）。
 *
 * 与 `assertPayloadWhitelisted` 的分工：那个在**写入侧**拒绝新数据（抛错），这个在**读取侧**
 * 只描述存量异常（不抛），供 `open()` 记告警。两者共用 `TASK_PAYLOAD_KEY_SET` 与
 * `describeValueViolation`，口径不会漂。
 */
function describePayloadAnomalies(payload) {
    if (payload === undefined || payload === null)
        return [];
    if (isBinaryLike(payload))
        return ['payload is binary'];
    if (typeof payload !== 'object' || Array.isArray(payload)) {
        return [`payload is ${describeType(payload)}, not a metadata object`];
    }
    const anomalies = [];
    for (const [key, value] of Object.entries(payload)) {
        const label = describeKeyForNote(key);
        if (!TASK_PAYLOAD_KEY_SET.has(key)) {
            anomalies.push(`${label} is not an allowed key`);
            continue;
        }
        const violation = describeValueViolation(key, value);
        if (violation !== null)
            anomalies.push(violation);
    }
    return anomalies;
}
/**
 * 键名进 `note` 前的净化：截断 + 非可打印 ASCII 转 `\uXXXX`。
 *
 * 历史文件里的键名可能带任意字节；原样写进账本会让「ASCII 诊断日志」这条纪律失效，
 * 也会给终端渲染带控制序列。键名不是秘密（它本来就写在 payload 里），值才是。
 */
function describeKeyForNote(key) {
    const escaped = key.replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
    return escaped.length > 80 ? `${escaped.slice(0, 80)}...` : escaped;
}
function describeValueViolation(key, value) {
    if (value === undefined || value === null)
        return null;
    const type = typeof value;
    if (type === 'string') {
        const length = value.length;
        if (length > TASK_PAYLOAD_MAX_STRING_LENGTH) {
            return `'${key}' is a ${length}-char string (limit ${TASK_PAYLOAD_MAX_STRING_LENGTH})`;
        }
        // `trigger` 是枚举身份：形状不对就是内容搬运，长度合规也不放行（提示语只写形状，不回显值）。
        if (key === 'trigger' && !TASK_TRIGGER_PATTERN.test(value))
            return TRIGGER_SHAPE_VIOLATION;
        if (key === 'direction' && !TASK_DIRECTION_VALUES.has(value))
            return DIRECTION_SHAPE_VIOLATION;
        return null;
    }
    if (type === 'number') {
        return Number.isFinite(value) ? null : `'${key}' is a non-finite number`;
    }
    if (type === 'boolean')
        return null;
    if (isBinaryLike(value))
        return `'${key}' is binary`;
    if (type === 'object')
        return `'${key}' is a nested ${Array.isArray(value) ? 'array' : 'object'}`;
    return `'${key}' is a ${type}`;
}
/** 二进制判定：`Buffer` / 各类 `TypedArray` 都是 `Uint8Array` 子类，`ArrayBuffer` 单独判。 */
function isBinaryLike(value) {
    return value instanceof Uint8Array || value instanceof ArrayBuffer;
}
/** 类型名（只用于错误信息，不含值）。 */
function describeType(value) {
    if (Array.isArray(value))
        return 'array';
    if (isBinaryLike(value))
        return 'binary';
    return typeof value;
}
function isRecord(value) {
    return typeof value === 'object' && value !== null;
}
async function readSnapshot(file) {
    let text;
    try {
        text = await fs.readFile(file, 'utf8');
    }
    catch (err) {
        if (isENOENT(err))
            return null;
        throw err;
    }
    let raw;
    try {
        raw = JSON.parse(text);
    }
    catch {
        throw new TaskQueueError('queue-corrupt', `tasks snapshot is not valid JSON: ${file}`);
    }
    return parseSnapshot(raw, file);
}
function parseSnapshot(raw, file) {
    if (!isRecord(raw))
        throw new TaskQueueError('queue-corrupt', `tasks snapshot is not an object: ${file}`);
    if (raw['schema'] !== TASK_SNAPSHOT_SCHEMA || raw['schemaVersion'] !== TASK_SNAPSHOT_VERSION) {
        throw new TaskQueueError('queue-corrupt', `unexpected tasks snapshot schema in ${file}`);
    }
    const seq = raw['seq'];
    if (typeof seq !== 'number' || !Number.isFinite(seq)) {
        throw new TaskQueueError('queue-corrupt', `tasks snapshot seq is invalid: ${file}`);
    }
    const tasks = raw['tasks'];
    if (!Array.isArray(tasks)) {
        throw new TaskQueueError('queue-corrupt', `tasks snapshot tasks is not an array: ${file}`);
    }
    return {
        schema: TASK_SNAPSHOT_SCHEMA,
        schemaVersion: TASK_SNAPSHOT_VERSION,
        seq,
        updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : '',
        tasks: tasks.map((task, index) => parsePersistedTask(task, `${file}#tasks[${index}]`)),
    };
}
async function readJournal(file) {
    let buffer;
    try {
        buffer = await fs.readFile(file);
    }
    catch (err) {
        if (isENOENT(err))
            return { entries: [], repair: null };
        throw err;
    }
    if (buffer.length === 0)
        return { entries: [], repair: null };
    const text = buffer.toString('utf8');
    const endsWithNewline = buffer[buffer.length - 1] === 0x0a;
    const lines = text.split('\n');
    const entries = [];
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (line === undefined || line === '')
            continue;
        const isTailFragment = index === lines.length - 1 && !endsWithNewline;
        try {
            entries.push(parseJournalEntry(JSON.parse(line), `${file}:${index + 1}`));
        }
        catch (err) {
            // 追加写的唯一可预期残缺是文件末尾半行：**修掉**（截断回最后一个换行），不是跳过。
            if (isTailFragment) {
                const lastNewline = buffer.lastIndexOf(0x0a);
                return { entries, repair: { kind: 'truncate', bytes: lastNewline < 0 ? 0 : lastNewline + 1 } };
            }
            if (err instanceof TaskQueueError)
                throw err;
            throw new TaskQueueError('queue-corrupt', `malformed journal line ${index + 1} in ${file}`);
        }
        // 尾行能解析但缺换行（写了一半后崩溃：JSON 完整、`\n` 没落盘）：补一个换行即可，
        // 不要截断 —— 截断会丢掉一条合法事件。
        if (isTailFragment)
            return { entries, repair: { kind: 'append-newline' } };
    }
    return { entries, repair: null };
}
/** 按 `readJournal` 的结论就地修复尾行（幂等：修完再读就是 `repair = null`）。 */
async function applyJournalRepair(file, repair) {
    if (repair === null)
        return;
    if (repair.kind === 'append-newline') {
        await fs.appendFile(file, '\n');
        return;
    }
    await fs.truncate(file, repair.bytes);
}
function parseJournalEntry(raw, where) {
    if (!isRecord(raw))
        throw new TaskQueueError('queue-corrupt', `journal entry is not an object: ${where}`);
    const seq = raw['seq'];
    if (typeof seq !== 'number' || !Number.isFinite(seq)) {
        throw new TaskQueueError('queue-corrupt', `journal seq is invalid: ${where}`);
    }
    const op = raw['op'];
    if (typeof op !== 'string')
        throw new TaskQueueError('queue-corrupt', `journal op is invalid: ${where}`);
    const at = raw['at'];
    const task = parsePersistedTask(raw['task'], `${where}.task`);
    const note = raw['note'];
    return {
        seq,
        at: typeof at === 'string' ? at : '',
        op: op,
        task,
        ...(typeof note === 'string' ? { note } : {}),
    };
}
function parsePersistedTask(raw, where) {
    if (!isRecord(raw))
        throw new TaskQueueError('queue-corrupt', `task record is not an object: ${where}`);
    const id = raw['id'];
    const kind = raw['kind'];
    const groupId = raw['groupId'];
    const priority = raw['priority'];
    const idempotencyKey = raw['idempotencyKey'];
    const state = raw['state'];
    const attempts = raw['attempts'];
    const createdAt = raw['createdAt'];
    const updatedAt = raw['updatedAt'];
    const valid = typeof id === 'string' &&
        id !== '' &&
        typeof kind === 'string' &&
        TASK_KINDS.includes(kind) &&
        typeof groupId === 'string' &&
        (priority === 0 || priority === 1 || priority === 2) &&
        typeof idempotencyKey === 'string' &&
        typeof state === 'string' &&
        TASK_STATES.includes(state) &&
        typeof attempts === 'number' &&
        Number.isFinite(attempts) &&
        typeof createdAt === 'string' &&
        typeof updatedAt === 'string';
    if (!valid)
        throw new TaskQueueError('queue-corrupt', `task record is invalid: ${where}`);
    return raw;
}
//# sourceMappingURL=task-queue.js.map