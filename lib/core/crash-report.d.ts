/** boot-state 所在目录名（相对插件数据目录 dataDir）。与任何快照库无关。 */
export declare const BOOT_STATE_DIR_NAME = "boot-state";
/** 历史位置：boot-state 曾寄存在灾备快照库目录里（老用户升级时的搬迁来源）。 */
export declare const LEGACY_BOOT_STATE_DIR_NAME = "config-snapshots";
/** 上次启动结果（持久化到 <dir>/boot-state.json）。 */
export interface BootState {
    /** 本次启动开始时刻（ISO 字符串）。 */
    startedAt: string;
    /** 启动进程 pid。 */
    pid: number;
    /** 本次启动是否已判定成功。 */
    ok: boolean;
    /** 判定成功的时刻；未成功为 null。 */
    okAt: string | null;
    /** 最近一次「确认正常」的时刻（成功启动时推进）。 */
    lastGoodAt: string | null;
    /** 崩溃原因归因；无归因为 null。 */
    crashReason: CrashKind | null;
}
/** 崩溃原因分类（日志尾部签名 → 枚举；无匹配为 unknown）。 */
export type CrashKind = 'session-corrupt' | 'bundle-check' | 'patch-tree' | 'unknown';
/** 本次启动的 boot alert（结构化判定结果，无用户文案）。 */
export interface BootAlert {
    /** 是否判定为「上次启动崩溃」。 */
    crashed: boolean;
    /** 最近一次确认正常的时刻（供「恢复最后正常快照」使用）。 */
    lastGoodAt: string | null;
    /** 崩溃原因；未崩溃或无证据为 null。 */
    crashReason: CrashKind | null;
    /** 建议用户采取的动作，枚举而非文案。 */
    advice: CrashAdvice;
}
/** 建议动作（枚举码；文案由宿主 i18n 决定）。 */
export type CrashAdvice = 'none' | 'restore-last-good' | 'repair-session' | 'check-bundles' | 'check-patch-tree'
/** issue #162：崩溃但无归因证据（crashReason=null）→ 先看诊断/日志，不轻易覆盖现场。 */
 | 'check-diagnostics';
/** 按日志尾部签名分类崩溃原因；无匹配返回 'unknown'。 */
export declare function classifyCrashLog(text: string): CrashKind;
/**
 * advice 由 crashReason 决定：session-corrupt→repair-session, bundle-check→check-bundles,
 * patch-tree→check-patch-tree, unknown→restore-last-good。
 *
 * crashReason 为 null（崩溃但连日志尾部都拿不到）→ check-diagnostics（issue #162）：
 * 原因完全未知时「用备份覆盖现场」是最不该先做的一步 —— 它会先毁掉唯一能解释崩溃的证据；
 * 正确动作是先看诊断与日志。crashed=false 时 advice='none'。
 */
export declare function adviceFor(kind: CrashKind | null, crashed: boolean): CrashAdvice;
/** 只读读取 boot-state；缺失/损坏/非法一律返回 null（绝不抛）。 */
export declare function readBootState(dir: string): Promise<BootState | null>;
/**
 * 原子写入 boot-state（用 ../utils/atomic-write.ts 的 atomicWriteFile）。失败不抛。
 * 只落盘 BootState 的六个已知字段（避免调用方对象上的额外字段进入持久化文件）。
 */
export declare function writeBootState(dir: string, state: BootState): Promise<void>;
/**
 * 把旧位置的 boot-state 搬到新目录（一次性、幂等、best-effort）。
 *
 * 背景：boot-state 曾寄生在 <dataDir>/config-snapshots/（灾备快照库目录）。灾备线收敛
 * 下线后 boot-state 搬到独立目录，老用户那份可用状态若直接不读，会表现为「丢失上次是否
 * 正常」的记录（首次判定退化为无记录）。因此启动时补一次搬迁：
 *  新目录已有 → 不动；旧目录有可用状态且新目录没有 → 原样搬过去。
 *
 * 纪律：只读旧、只写新；任何失败都不抛（返回 false），绝不影响启动。
 */
export declare function adoptLegacyBootState(legacyDir: string, dir: string): Promise<boolean>;
/**
 * 计算本次启动的 boot alert。
 * - prev 为 null（首次启动）→ crashed=false，lastGoodAt=null，crashReason=null，advice='none'；
 * - prev.ok !== true → crashed=true（上次没走到「确认成功」）；
 * - crashReason 优先沿用 prev.crashReason（上次已算过），否则若给了 logTail 就用 classifyCrashLog；
 * - crashed=false 时 crashReason 恒为 null（健康启动不做归因，见文件头「语义决策」）。
 */
export declare function computeBootAlert(prev: BootState | null, logTail: string | null): BootAlert;
/**
 * 从候选日志文件里读尾部（最多 maxBytes，默认 262144），返回第一个非空日志的文本；
 * 无则 null。单个候选不可读（不存在/无权限/是目录）不抛，直接跳到下一个。
 */
export declare function readCrashLogTail(candidates: readonly string[], maxBytes?: number): Promise<string | null>;
/**
 * 列出候选日志路径：`<homeDir>/logs/*.log`（按文件名字典序，稳定可测）与
 * `<homeDir>/dsh.log`（存在才纳入）。`logs` 目录不存在/不可读时返回空数组
 * —— 与「无候选日志」同义（不抛）。
 */
export declare function listCandidateLogs(homeDir: string): Promise<string[]>;
/** 启动生命周期辅助：apply 时调用一次，写「正在启动」（ok:false）。 */
export declare function beginBoot(pid: number, prev: BootState | null, now?: () => Date): BootState;
/**
 * 30 秒后 / dispose 时调用：标记成功并推进 lastGoodAt（ok:true、okAt=lastGoodAt=now）。
 * 同时清空 crashReason：本次启动已确认正常，陈旧归因不得延续到下一次崩溃判定。
 */
export declare function markBootOk(state: BootState, now?: () => Date): BootState;
/**
 * 启动分类的默认等待上限（10s）。超过即按 fail-closed 处理：调度器不启动、SAFE MODE
 * 按既有语义置起；但 ok 的翻转照常发生 —— 「host 活着」与「环境是否干净」是两个结论。
 */
export declare const DEFAULT_STARTUP_CLASSIFY_TIMEOUT_MS = 10000;
/** 启动分类超时信号（调用方据此走 fail-closed，与 ok 翻转解耦）。 */
export declare class StartupClassifyTimeoutError extends Error {
    readonly code = "startup-classify-timeout";
    constructor(timeoutMs: number);
}
/**
 * 解析启动分类超时（毫秒）：缺省 / 非数字 → 默认 10s；其余夹到 [1s, 300s]。
 * 来源是宿主环境变量（DCM_STARTUP_CLASSIFY_TIMEOUT_MS），只在启动时读一次。
 */
export declare function resolveStartupClassifyTimeoutMs(raw?: string | null): number;
/**
 * 有界等待：work 在 timeoutMs 内结束就用它的结果，否则以 StartupClassifyTimeoutError 拒绝。
 * 晚到的结果 / 异常被丢弃（race 已挂处理器，不会变成未处理 rejection）。
 */
export declare function withBootTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T>;
/**
 * 把 boot-state 置 ok:true（读现有状态，缺失则以 beginBoot 起底）。
 * 单点收敛：成功、fail-closed、超时兜底三条路径都走这里，任何一条挂住都不得让 ok 永停 false。
 * best-effort：写入失败不抛，绝不反过来影响启动。
 */
export declare function writeBootOk(dir: string, pid: number, now?: () => Date): Promise<void>;
/** 串行执行器：保证 boot-state 的多次「读-改-写」按入队顺序落盘。 */
export type BootStateWriteQueue = <T>(task: () => Promise<T>) => Promise<T>;
/**
 * 建一个 boot-state 写入串行队列。
 *
 * 为什么必须串行（issue #162）：启动时有两条独立异步路径会读-改-写同一个文件 ——
 * `beginBoot`（写 ok:false）与分类完成后的 `markBootOk`（写 ok:true）。两者交错时，慢的
 * begin 会用「它读到的旧状态」覆盖已经翻好的 ok:true，于是 boot-state 恒为 false、下次启动
 * 继续误判崩溃。串行化后，后入队的一方必然看到前一方写完的状态。
 */
export declare function createBootStateWriteQueue(): BootStateWriteQueue;
/** 启动 ok 兜底闸的句柄。 */
export interface BootOkWatchdog {
    /** 分类链已自行把 ok 落定（成功 / fail-closed / 超时）→ 取消兜底（已兜底后调用无副作用）。 */
    settled(): void;
    /** 兜底是否真的触发（true = 独立闸在 deadline 上写了 ok:true）。主要给测试与诊断用。 */
    readonly done: Promise<boolean>;
}
/** 兜底闸的配置。 */
export interface BootOkWatchdogOptions {
    /** 分类链拿到结论的上限（与 withBootTimeout 用同一个值）。 */
    timeoutMs: number;
    /** 额外宽限：让「超时 → catch 写 ok」这条正常路径先落地，再轮到兜底。 */
    graceMs?: number;
    /** 写 ok:true（通常就是 `() => queueBootStateWrite(() => writeBootOk(...))`）。 */
    writeOk: () => Promise<void>;
    /** 兜底触发后的诊断出口（日志通道；抛错不影响兜底）。 */
    onFire?: (detail: {
        waitedMs: number;
    }) => void;
}
/**
 * 启动 ok 兜底闸（issue #162）。
 *
 * 为什么必须是独立定时器，而不是分类链尾部的 `.finally()`：`.finally()` 只在同一条 Promise
 * settle 时触发；分类链任一前置 await 挂住（initFingerprint / 锁自检 / 残留锁回收…）时它
 * 永不 settle，兜底也跟着永不执行，ok 就还是永停 false。所以兜底挂在**独立时钟**上：
 * 到点直接写 ok:true，与分类链的最终结论彻底解耦。
 *
 * 语义边界：兜底只翻 ok（「host 活着」），不改 fail-closed 结论 —— 分类未出结论时
 * `startupVerdictRef` 保持 null，调度器本就不启动，SAFE MODE 也由原路径决定。
 * best-effort：写失败 / 诊断抛错都不影响启动；定时器 unref，绝不拖住进程退出。
 */
export declare function armBootOkWatchdog(options: BootOkWatchdogOptions): BootOkWatchdog;
/** 启动期 boot-state 句柄：写入串行 + ok 兜底（issue #162 的装配单点）。 */
export interface BootStateLifecycle {
    /** 分类的等待上限（withBootTimeout 与兜底闸共用同一个值）。 */
    readonly timeoutMs: number;
    /** 入队一次「读-改-写」：beginBoot 与 markOk 都经它，保证落盘顺序。 */
    readonly enqueue: BootStateWriteQueue;
    /** 把 ok 置 true（成功 / fail-closed / 超时三条路径共用）。best-effort，不抛。 */
    markOk(): Promise<void>;
    /** 分类链已自行落定 ok → 取消兜底（幂等）。 */
    settle(): void;
    /** 兜底是否真的触发（诊断 / 测试用）。 */
    readonly done: Promise<boolean>;
}
/**
 * 装配启动期 boot-state 句柄：串行写入队列 + 独立 ok 兜底闸。
 *
 * 把「怎么排队、怎么兜底」留在 core，宿主侧只表达意图（enqueue / markOk / settle），
 * 免得启动路径里散落三份读-改-写与两个定时器。
 */
export declare function createBootStateLifecycle(options: {
    /** boot-state 目录。 */
    dir: string;
    /** 本进程 pid（写进状态，供下次启动判活）。 */
    pid: number;
    /** 分类等待上限，见 resolveStartupClassifyTimeoutMs。 */
    timeoutMs: number;
    /** 兜底触发后的诊断出口（日志通道；抛错不影响兜底）。 */
    onFire?: (detail: {
        waitedMs: number;
    }) => void;
}): BootStateLifecycle;
/** 「正在启动」落盘所需的一切（宿主只提供路径与 pid）。 */
export interface BeginBootStateOptions {
    /** boot-state 目录（`<dataDir>/boot-state`）。 */
    dir: string;
    /** 老位置（`<dataDir>/config-snapshots`），迁移来源。 */
    legacyDir: string;
    /** 本进程 pid。 */
    pid: number;
    /** 宿主 home（日志尾部在这里找）。 */
    homeDir: string;
}
/**
 * 写「正在启动」（ok:false）：搬老位置状态 → 读现有 → beginBoot → 尽量补一次崩溃归因 → 落盘。
 *
 * 全程不抛：每一步都是 best-effort（readBootState / writeBootState / 日志归因各自吞错），
 * 诊断数据写不成绝不影响挂载。
 */
export declare function beginBootState(options: BeginBootStateOptions): Promise<void>;
