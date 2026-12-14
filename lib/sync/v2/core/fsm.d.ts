import type { SyncPhase, SyncTask } from '../contracts.ts';
/** 终态：不得跳回进行中态，只能经新任务回到 `detecting` / `recovering`（§6.3 末句）。 */
export declare const TERMINAL_PHASES: readonly SyncPhase[];
/** 主链进行中态（11 个），顺序即主链顺序。 */
export declare const IN_PROGRESS_PHASES: readonly SyncPhase[];
/** 控制态：非 idle、非 failed、非终态；与主链一起构成 14 个「进行中态」。 */
export declare const CONTROL_PHASES: readonly SyncPhase[];
/**
 * 提交阶段：会产生需要补偿的落地副作用（快照/远端写入/校验落定）。
 * 从这些阶段失败过的任务在 `recovering` 期不允许取消——取消只能把半落地状态留给下一个人。
 * `merging` 不在其中：它在内存里算合并结果，不落盘。
 */
export declare const COMMIT_PHASES: readonly SyncPhase[];
/** `run` 级字段：跨任务不应继承的进度信息。 */
export type RunResetField = 'progress' | 'error';
/** 非法转移（assertTransition / planTransition / planResume 的守卫）。 */
export declare class IllegalPhaseTransitionError extends Error {
    readonly code = "illegal-phase-transition";
    readonly from: SyncPhase;
    readonly to: SyncPhase;
    constructor(from: SyncPhase, to: SyncPhase);
}
/** `planResume` 收到不可续跑的阶段（不是 retrying / paused / failed / recovering）。 */
export declare class ResumeNotApplicableError extends Error {
    readonly code = "resume-not-applicable";
    readonly phase: SyncPhase;
    constructor(phase: SyncPhase);
}
/** 一次转移的执行计划。 */
export interface PhasePlan {
    /** 目标阶段 */
    readonly phase: SyncPhase;
    /** true = 新任务首态（终态 → detecting），调用方必须清掉上一轮 run 级字段 */
    readonly startsNewRun: boolean;
    /** 需要一并清空的字段；非新任务时为空 */
    readonly resetFields: readonly RunResetField[];
}
/**
 * 续跑锚点：由持久化的任务记录提供（`SyncTask` 冻结字段里没有这几个，
 * 故用最小结构类型，不新增/不改 `contracts.ts`；落盘扩展字段见 `state/task-queue.ts`）。
 */
export interface RunAnchors {
    readonly phase: SyncPhase;
    /** 上一轮失败时刻（ISO-8601）；缺省 = 没有可证明的失败锚点 */
    readonly failedAt?: string;
    /** 失败发生时所处阶段；缺省 = 未知（保守处理） */
    readonly failedPhase?: SyncPhase;
    /** 暂停时刻（ISO-8601）；缺省 = 没有可证明的暂停锚点 */
    readonly pausedAt?: string;
    /** 失败/暂停前所处的主链阶段（续跑目标） */
    readonly resumePhase?: SyncPhase;
}
/** 续跑计划：`route` 每一跳都必须合法，最后一跳即续跑目标。 */
export interface ResumePlan {
    readonly route: readonly SyncPhase[];
    readonly target: SyncPhase;
    /** 锚点缺失原因；正常续跑为 undefined */
    readonly anchorMissing?: 'failedAt' | 'pausedAt' | 'resumePhase';
}
/** 是否终态。 */
export declare function isTerminalPhase(phase: SyncPhase): boolean;
/**
 * 表驱动的合法性判定。
 *
 * - 同态恒 `false`（表无自环；同态赋值请走 `assertTransition` 的幂等放行）；
 * - 未知阶段（外部 JSON 读进来的脏值）一律 `false`，不抛。
 */
export declare function canTransition(from: SyncPhase, to: SyncPhase): boolean;
/**
 * 非法即抛。
 *
 * 例外：`from === to` 视为同态赋值（重复上报同一阶段），幂等放行、不抛。
 */
export declare function assertTransition(from: SyncPhase, to: SyncPhase): void;
/** 是否「新任务首态」：终态 → detecting。 */
export declare function startsNewRun(from: SyncPhase, to: SyncPhase): boolean;
/**
 * 生成一次转移的执行计划（非法即抛）。
 *
 * `startsNewRun=true` 时，`resetFields` 给出必须清空的字段：上一轮的 `progress`（假百分比）
 * 与 `error`（旧失败原因）不得带进新任务——UI 只渲染持久化进度，带旧值就是假状态。
 */
export declare function planTransition(from: SyncPhase, to: SyncPhase): PhasePlan;
/** 把转移计划落到一条任务上（返回新对象，不改入参）。 */
export declare function applyPhasePlan(task: SyncTask, plan: PhasePlan): SyncTask;
/**
 * `recovering → cancelled` 的运行时（务必不变）量。
 *
 * 计划 §6.3 把 recovering 计入进行中态、因此表上允许它转 cancelled；但恢复可能在补偿半落地的
 * 提交副作用，取消会把「半落地」原样留给下一次运行。故加这条闸：
 *
 * - 只有 `phase === 'recovering'` 才讨论本规则；
 * - 没有 `failedAt`（不是由失败进入的恢复）→ 不放行：无法证明上一轮在哪失败；
 * - 没有 `failedPhase`（失败阶段未知）→ 不放行（fail-closed）；
 * - `failedPhase` 落在 `COMMIT_PHASES` 里 → 不放行，必须继续恢复。
 */
export declare function canCancelFromRecovering(anchors: RunAnchors): boolean;
/**
 * 续跑计划。
 *
 * 规则（captain 裁决 ③）：`retrying` / `paused` 必须由持久化锚点决定回到哪一态；
 * 有 `failedAt`/`pausedAt` + 合法的 `resumePhase` → 一跳直达；
 * 缺任何一个 → **不得直跳**，沿 `failed → recovering → (resumePhase|idle)` 落地
 * （这两跳在冻结表里都是合法边；`failed` 记录的原因由调用方写成 `resume-anchor-missing`，
 * 不冒充血统失败原因）。
 *
 * `failed` → `recovering`（§6.3 明文）；`recovering` → `idle` 或任一主链态（§6.3 明文）。
 */
export declare function planResume(anchors: RunAnchors): ResumePlan;
/** 续跑目标（`planResume` 的最后一跳）。 */
export declare function resolveResumeTarget(anchors: RunAnchors): SyncPhase;
