/**
 * SyncV2EnginePort 的宿主侧实现（WS-H）。
 *
 * 职责边界（刻意收窄，与 coordinator 同一条纪律）：
 * - 本文件**不扫描、不合并、不算差异、不算进度、不直接读写通道字节**；
 *   所有事实都来自注入的数据源，所有编排都委托 `coordinator` 的 `SyncGroup`。
 *   端口一旦自己算，就会出现第二份口径，UI 的「进度只由引擎给」守卫随即失效。
 * - 端口只做三件事：把注入源的结果搬给路由；把远端安全门（R-01/R-02/R-03）放在
 *   任何 \"给人看的差异\" 之前，拒绝时**零副作用**；把每一类失败翻成机器原因码，
 *   绝不吞成空数组、绝不返回 `available:true` 配空数据。
 *
 * 为什么数据源是注入而不是在本文件实现：扫描/合并/冲突登记/版本保留分属 WS-A/B/C/D，
 * 端口内联它们会变成第二个 v1 引擎。缺哪个源就报 `capability-missing`，让端点如实
 * 变成 `state-unreadable`，而不是 501 之后又假装成功。
 *
 * i18n：新增字面量全部为 ASCII 机器码；面向用户的文案由路由/UI 侧按码映射。
 */
import type { ContentHash, ManifestV2, ObjectPath, SyncTask, UndoPlan } from '../contracts.ts';
import type { SyncGroup, SyncRunInput, SyncRunResult } from '../coordinator/sync-group.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import type { SyncV2ConflictResolutionChoice, SyncV2ConflictResolveResult, SyncV2ConflictSummary, SyncV2ConflictTriple, SyncV2DashboardCounts, SyncV2DiffEntry, SyncV2Device, SyncV2RestoreResult, SyncV2UndoApplyResult, SyncV2UndoTxSummary } from '../view-types.ts';
/**
 * Sync 2.0 数据面端口：由 v2 引擎的产物实现（队列 / 设备表 / 差异引擎 / 撤销器）。
 *
 * 凡是**会产出数据**的语义都写在这里，路由自己不算任何东西 —— 路由只会做三件事：
 * 校验参数、把端口给的原始结构交给 `src/ui/sync-v2/read-models.ts` 投影、把答案写出去。
 *
 * 端口约定：
 * - 「没有这条记录」抛 `SyncV2NotFoundError`（→ 404 `not-found`）；
 * - 其它异常一律视为「读不出」（→ 503 `state-unreadable` + detail），**不得**返回空数组顶替；
 * - 写方法（`cancelTask` / `setPaused` / `restoreVersion`）由 `withMutationGate` 包住后调用。
 *
 * 为什么定义在 engine 侧而不是 `routes/sync-v2.ts`：本文件实现它（`SyncV2Engine` 就 extends 它），
 * 若接口留在路由文件，本文件必须反向 import 路由，立刻成环
 * （`routes/sync-v2.ts → engine/snapshot-objects.ts → … → engine/port.ts → routes/sync-v2.ts`，
 * arch:check no-circular）。依赖方向固定为 route → engine，路由侧改为 import 本文件并 re-export。
 */
export interface SyncV2EnginePort {
    /** 计划 §6.4 `TaskQueue.list`。 */
    listTasks(filter?: {
        state: SyncTask['state'];
    }): Promise<SyncTask[]>;
    /** 单任务详情（审计 §3.3 第 1 项的「单任务详情」）；不存在抛 `SyncV2NotFoundError`。 */
    getTask(id: string): Promise<SyncTask>;
    /** 计划 §6.4 `TaskQueue.cancel`。 */
    cancelTask(id: string): Promise<void>;
    /** 计划 §6.4 的 paused 阶段落库（`setPaused(id, true)` = 暂停，`false` = 恢复）。 */
    setPaused(id: string, paused: boolean): Promise<void>;
    /** 审计 §3.3 第 2 项：五个计数一次给全（给不全就是 unavailable，不允许给一半）。 */
    dashboardCounts(): Promise<SyncV2DashboardCounts>;
    /** 计划 §10 A7 的五类差异；`groupId` 为 null 表示「当前活动组」。 */
    previewDiff(groupId: string | null): Promise<SyncV2DiffEntry[]>;
    /** 审计 §3.3 第 4 项（`lastSeenAt` 未知给 null）。 */
    listDevices(): Promise<SyncV2Device[]>;
    /** 审计 §3.3 第 6 项；该 path 没有冲突抛 `SyncV2NotFoundError`。 */
    conflictTriple(path: ObjectPath): Promise<SyncV2ConflictTriple>;
    /** BUG-11：列出所有未裁决的对象级冲突（含三段式 `planId`）。 */
    listConflicts?(): Promise<readonly SyncV2ConflictSummary[]>;
    /** BUG-11：三段式冲突裁决（锁内校验 `planId` 与前置条件，不符拒写）。 */
    resolveConflict?(input: {
        readonly path: ObjectPath;
        readonly choice: SyncV2ConflictResolutionChoice;
        readonly planId: string;
    }): Promise<SyncV2ConflictResolveResult>;
    /** 审计 §3.3 第 5 项：按 `(path, hash)` 恢复一版内容，并交出恢复前安全副本的凭证（可选带写前条件）。 */
    restoreVersion(path: ObjectPath, hash: ContentHash, expected?: {
        readonly current: ContentHash | null;
    }): Promise<SyncV2RestoreResult>;
    /** 计划 §10 A10 `planUndo`；tx 不存在抛 `SyncV2NotFoundError`。 */
    planUndo(txId: string): Promise<UndoPlan>;
    /** 精确撤销执行（三段式：锁内按当前盘面重算 planId 比对，不符即拒）。 */
    applyUndo?(txId: string, planId: string): Promise<SyncV2UndoApplyResult>;
    /** 列出最近已提交（含 `.done`）的可撤销事务摘要（供同步历史「撤销」入口使用）。 */
    listUndoTxs?(limit?: number): Promise<readonly SyncV2UndoTxSummary[]>;
}
/** 端口自身的失败码。安全门拒绝时直接用 `SafetyRefusal.code`（远程清空/骤降/加密等）。 */
export type SyncV2EngineErrorCode = 'capability-missing' | 'queue-failed' | 'queue-corrupt' | 'diff-source-failed' | 'device-source-failed' | 'conflict-source-failed' | 'conflict-plan-changed' | 'conflict-choice-invalid' | 'conflict-precondition-failed' | 'undo-source-failed' | 'undo-plan-changed' | 'undo-apply-unavailable' | 'restore-aborted' | 'restore-precondition-failed' | 'restore-source-failed' | 'task-pause-unsupported' | 'run-unknown-group' | 'run-key-missing';
/**
 * 引擎侧结构化错误。
 *
 * `code` 是机器码（ASCII），消息前缀也是它 —— 路由把错误翻成
 * `state-unreadable` 时只回传 `message`，因此码必须能从这里被读出来。
 */
export declare class SyncV2EngineError extends Error {
    readonly code: string;
    readonly detail: string | null;
    constructor(code: string, detail?: string | null, options?: {
        cause?: unknown;
    });
}
export declare function isSyncV2EngineError(error: unknown): error is SyncV2EngineError;
/**
 * 任务队列的最小结构面（`PersistentTaskQueue` 天然满足）。
 * `get` / `setPaused` 缺省时可退化成 `list()` 查找 / 明确不支持，不退化成猜。
 */
export interface SyncV2TaskQueueSource {
    list(filter?: {
        state: SyncTask['state'];
    }): Promise<SyncTask[]>;
    get?(id: string): Promise<SyncTask | null>;
    cancel(id: string): Promise<void>;
    setPaused?(id: string, paused: boolean): Promise<void>;
}
/**
 * 差异源：`observe` 给「上次基线 + 本轮远端观测 + 是否加密」，`preview` 才算差异。
 *
 * 拆成两步是为了把安全门放在算差异**之前**：远端被清空时不能先算出一份
 * 「本地全删」的差异再让 UI 去展示。
 */
export interface SyncV2DiffSource {
    observe(groupId: string | null): Promise<SyncV2RemoteView>;
    preview(groupId: string | null): Promise<readonly SyncV2DiffEntry[]>;
}
export interface SyncV2RemoteView {
    readonly baseline: ManifestV2 | null;
    readonly remote: RemoteObservation;
    readonly encrypted: boolean;
    /** 骤降阈值；缺省用 safety-gate 的 0.3（计划 §10 B7），端口不另立一套。 */
    readonly maxDropRatio?: number;
}
/** 设备源：活跃数由设备源给（活跃窗口/心跳协议属于它），端口不猜阈值。 */
export interface SyncV2DeviceSource {
    list(): Promise<readonly SyncV2Device[]>;
    activeCount(): Promise<number>;
}
export interface SyncV2ConflictSource {
    get(path: ObjectPath): Promise<SyncV2ConflictTriple | null>;
}
/**
 * 版本源。
 *
 * `restore` 抛错一律按「可能半写」处理：端口不重试、不返回成功结果。
 */
export interface SyncV2VersionSource {
    resolve(path: ObjectPath, hash: ContentHash): Promise<boolean>;
    restore(path: ObjectPath, hash: ContentHash, expected?: {
        readonly current: ContentHash | null;
    }): Promise<SyncV2RestoreResult>;
}
export interface SyncV2UndoSource {
    plan(txId: string): Promise<UndoPlan | null>;
}
export interface SyncV2EngineOptions {
    readonly queue: SyncV2TaskQueueSource;
    readonly diff?: SyncV2DiffSource;
    readonly devices?: SyncV2DeviceSource;
    readonly conflicts?: SyncV2ConflictSource;
    /** BUG-11：列出所有未裁决冲突；缺省时 `listConflicts` 报 `capability-missing`。 */
    readonly listConflicts?: () => Promise<readonly SyncV2ConflictSummary[]>;
    /** BUG-11：三段式冲突裁决执行；缺省时 `resolveConflict` 报 `capability-missing`。 */
    readonly resolveConflict?: (input: {
        readonly path: ObjectPath;
        readonly choice: SyncV2ConflictResolutionChoice;
        readonly planId: string;
    }) => Promise<SyncV2ConflictResolveResult>;
    readonly versions?: SyncV2VersionSource;
    readonly undo?: SyncV2UndoSource;
    /** 列出最近已提交可撤销事务摘要；缺省时 `listUndoTxs` 报 `capability-missing`。 */
    readonly listUndoTxs?: (limit?: number) => Promise<readonly SyncV2UndoTxSummary[]>;
    /** 撤销删除写路径（校验 expectedCurrentHash 后删除）；缺省时仅允许不含 deletions 的撤销。 */
    readonly removeLocalObject?: (path: ObjectPath, expectedHash: ContentHash) => Promise<void>;
    /** groupId → SyncGroup（`createSyncGroup` 的产物）；只给 runSync 用。 */
    readonly groups?: (groupId: string) => SyncGroup | undefined;
}
/**
 * 一次同步请求。
 *
 * `runKey` 是 R-12 的幂等锚：**并发**同键只执行一次（返回同一个 Promise）；
 * 完成后键即释放，允许用户稍后主动重跑同一组。
 */
export interface SyncV2RunRequest extends SyncRunInput {
    readonly groupId: string;
    readonly runKey: string;
}
/** 路由端口 + 一个不属于路由接口的编排入口（供 worker/autosync 复用）。 */
export interface SyncV2Engine extends SyncV2EnginePort {
    runSync(request: SyncV2RunRequest): Promise<SyncRunResult>;
}
export declare function createSyncV2Engine(options: SyncV2EngineOptions): SyncV2Engine;
