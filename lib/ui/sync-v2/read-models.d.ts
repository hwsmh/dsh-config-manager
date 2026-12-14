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
import type { ContentHash, DeviceId, ObjectPath, SyncPhase, SyncTask, UndoPlan } from '../../sync/v2/contracts.ts';
import { computeConflictPlanId, computeUndoPlanId } from '../../sync/v2/view-types.ts';
export { computeConflictPlanId, computeUndoPlanId };
import type { SyncV2ConflictTriple, SyncV2DashboardCounts, SyncV2DiffClass, SyncV2DiffEntry, SyncV2Device, SyncV2RestoreResult, SyncV2UndoApplyResult } from '../../sync/v2/view-types.ts';
export { SYNC_V2_DIFF_CLASSES } from '../../sync/v2/view-types.ts';
export type { SyncV2ConflictSide, SyncV2ConflictTriple, SyncV2DashboardCounts, SyncV2DiffClass, SyncV2DiffEntry, SyncV2Device, SyncV2RestoreResult, } from '../../sync/v2/view-types.ts';
/** 任务 row：`SyncTask` 的白名单投影（去掉 `payload` / `idempotencyKey` 与内部字段）。 */
export interface SyncV2TaskRow {
    id: string;
    kind: SyncTask['kind'];
    groupId: string;
    providerId: string | null;
    priority: SyncTask['priority'];
    /** 队列状态（引擎原值，不做「成功 / 失败」的二次解释）。 */
    state: SyncTask['state'];
    /** FSM 阶段；任务尚未进入 FSM 时为 null —— 不补一个假的 'idle'。 */
    phase: SyncPhase | null;
    /**
     * R-08：`partially_completed` 是**一等终态**。
     *
     * 单独成字段而不是并进 `state`：队列状态（queued/running/succeeded…）与 FSM 阶段
     * （completed/partially_completed/conflict…）是两个正交维度，任何「phase==='completed'
     * 就算完事」的简写都会把部分成功读成全部成功。
     */
    partial: boolean;
    /** 终态判定：队列终态（succeeded/failed/cancelled/dead）或 FSM 四个终态（见 contracts）。 */
    terminal: boolean;
    /** 进度；`ratio` 为 null 表示分母为零（分母为零时给百分比就是编数），`done/total` 原值照给。 */
    progress: {
        done: number;
        total: number;
        ratio: number | null;
    } | null;
    attempts: number;
    /** R-10：退避计划必须可见（下次重试时刻），没有就是 null。 */
    nextAttemptAt: string | null;
    createdAt: string;
    updatedAt: string;
    error: {
        kind: string;
        message: string;
        retryable: boolean;
    } | null;
    /**
     * 队列 `pausedAt` 锚点：暂停中的任务 `state` 仍是 `'queued'`（队列靠这个布尔拒绝 claim），
     * 所以「暂停」不是第七种状态，而是 `queued` 上的一个标记 —— 这里如实投影它。
     */
    paused: boolean;
    /** 可取消：只在排队/运行中成立（已终态请走新任务而非取消）。 */
    canCancel: boolean;
    /** 可暂停：排队中且尚未暂停（`running` 会被队列拒成 `task-state`，故不算）。 */
    canPause: boolean;
    /**
     * 可恢复：排队中且带 `pausedAt` 锚点（暂停过、还没被恢复）。
     */
    canResume: boolean;
    /**
     * 执行日志（`SyncTask.log` 原样投影，契约已限 ≤ 100 行）。
     *
     * 为什么投影它：它是「这一轮到底对哪些对象做了什么」的唯一留痕，而 Mockup SY-13 的 `log` 态
     * 就是它。空数组 = 这个任务确实没写日志（引擎只在真正执行时追加），不是「读不出」。
     *
     * **行文本未脱敏**：契约要求渲染前过客户端 `redact()`（命令里可能内嵌远端地址与用户名），
     * 所以投影层不动它 —— 投影只做白名单与排序，脱敏属渲染职责（与 `error.message` 同口径）。
     */
    log: readonly string[];
}
/** 契约声明的任务状态全集（用于 query 参数与端口回传的运行时校验）。 */
export declare const SYNC_V2_TASK_STATES: readonly ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'dead'];
/** 是否是契约里的任务状态（`?state=` 与端口回传都过这一道）。 */
export declare function isSyncTaskState(value: unknown): value is SyncTask['state'];
/**
 * 单条任务 → row。
 *
 * 入参类型比 `SyncTask` 宽一点：队列在 `queued` 上加 `pausedAt` 锚点表示「暂停」，
 * 而 `SyncTask`（冻结契约）不含这个字段。端口 `listTasks` 是原样透传队列对象，
 * 所以运行时这个字段在 —— 这里只用它算一个布尔，不把它扩散进契约。
 */
export declare function projectTaskRow(task: SyncTask & {
    readonly pausedAt?: string;
}): SyncV2TaskRow;
/** 多任务 → rows（顺序：`createdAt` 倒序，同刻按 `id` 升序；确定性，与引擎给出的顺序无关）。 */
export declare function projectTaskRows(tasks: readonly SyncTask[]): SyncV2TaskRow[];
/** 仪表盘视图：五项原值 + 两个**只做加法**的派生量（不含任何估算）。 */
export interface SyncV2DashboardView extends SyncV2DashboardCounts {
    /** 需要人来处理的多寡（冲突 + 失败）。 */
    attention: number;
    /** 有没有待处理工作量（五项任一非零）。 */
    busy: boolean;
}
/** 五计数 → 视图（逐项校验，非法即抛，绝不夹取）。 */
export declare function projectDashboard(counts: SyncV2DashboardCounts): SyncV2DashboardView;
/** 差异视图：`byClass` **恒含每个类别键**（确实是 0 就写 0 —— 这是枚举过后的真实计数）。 */
export interface SyncV2DiffView {
    total: number;
    byClass: Record<SyncV2DiffClass, number>;
    entries: SyncV2DiffEntry[];
}
/** 是否是六类之一（端口回传的运行时校验：未知类别不得静默计 0）。 */
export declare function isSyncV2DiffClass(value: unknown): value is SyncV2DiffClass;
/** 差异条目 → 视图（按 path 升序，同一 path 重复出现即抛：去重是引擎的责任）。 */
export declare function projectDiff(entries: readonly SyncV2DiffEntry[]): SyncV2DiffView;
/** 设备视图：排序后的列表 + 总数 + 当前设备 id（引擎没标就是 null）。 */
export interface SyncV2DevicesView {
    devices: SyncV2Device[];
    total: number;
    current: DeviceId | null;
}
/** 设备列表 → 视图（顺序：当前设备优先，其次 `lastSeenAt` 倒序且 null 垫底，再按 id 升序）。 */
export declare function projectDevices(devices: readonly SyncV2Device[]): SyncV2DevicesView;
/** 三方冲突视图：三值 + 哪几侧有原文 + 能否渲染行级视图 + 三段式裁决指纹。 */
export interface SyncV2ConflictView extends SyncV2ConflictTriple {
    /** 三段式裁决指纹（与 `POST /sync/v2/conflict { action: 'resolve' }` 校验同源）。 */
    planId: string;
    /** 有原文的侧（顺序固定 ancestor → local → remote）。 */
    sidesWithText: Array<'ancestor' | 'local' | 'remote'>;
    /** `local` 与 `remote` 都有原文才算「可以渲染行级冲突」；缺一侧就是 false，绝不假装一致。 */
    lineDiffReady: boolean;
}
/** 三方冲突 → 视图。 */
export declare function projectConflictTriple(triple: SyncV2ConflictTriple): SyncV2ConflictView;
/** 一条恢复项：原文只以**字节数**出口（`Uint8Array` 进 JSON 会变成 `{"0":…}` 的假对象）。 */
export interface SyncV2UndoRestore {
    path: ObjectPath;
    /** `null` = if-none-exists：要求该路径当前不存在（撤销一次删除时重建对象）。 */
    expectedCurrentHash: ContentHash | null;
    bytes: number | null;
}
/** 审计 §3.3 第 7 项：`planUndo(txId)` 的只读视图（`UndoPlan` 的 `bytes` 换成长度，并附带写前确认指纹 `planId`）。 */
export interface SyncV2UndoView {
    txId: string;
    planId: string;
    restores: SyncV2UndoRestore[];
    deletions: Array<{
        path: ObjectPath;
        expectedCurrentHash: ContentHash | null;
    }>;
    /** `not-recreatable` = 该事务删除了此文件，但内容版本已不在本地 —— 撤不了，不是文件丢了。 */
    skipped: Array<{
        path: ObjectPath;
        reason: 'moved-on' | 'missing' | 'conflict' | 'not-recreatable';
    }>;
    counts: {
        restore: number;
        delete: number;
        skipped: number;
    };
}
/** 撤销计划 → 视图。 */
export declare function projectUndoPlan(plan: UndoPlan): SyncV2UndoView;
/** 撤销执行结果 → 视图（白名单重建）。 */
export declare function projectUndoApplyResult(result: SyncV2UndoApplyResult): SyncV2UndoApplyResult;
/** 恢复结果 → 视图（白名单重建，端口多给的字段一律不出口）。 */
export declare function projectRestoreResult(result: SyncV2RestoreResult): SyncV2RestoreResult;
