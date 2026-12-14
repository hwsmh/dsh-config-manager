/**
 * Sync 2.0 引擎端口的**装配点**（唯一一处：宿主组合根只调 `makeSyncV2Engine(syncDir)`）。
 *
 * 为什么单独一个文件而不是塞进 `routes/route-support.ts`：`port.ts` 为了取路由侧的形状类型
 * import 了 `routes/sync-v2.ts`，而后者 import `route-support.ts`。把装配放进 route-support
 * 立刻成环（实测 `no-circular: route-support.ts → engine/port.ts → routes/sync-v2.ts → route-support.ts`）。
 * 放在本文件后依赖方向是单向的：`index.ts → engine/assemble.ts → engine/port.ts → routes/sync-v2.ts`。
 *
 * 队列落 `<syncDir>/v2`，与 v1 的同步状态同树（同一把写锁、同一份 SAFE MODE 覆盖它）。
 *
 * **接了哪些源、为什么只接这些**（R-04：取不到就别接线，绝不 `available:true` 配空数组）：
 * - `devices`：本机磁盘上真有的两份数据 —— 历史快照 `manifest.json` 的 `deviceId/deviceName/createdAt`
 *   与 `sync-state.json` 的本机身份（`local-readers.ts`）。给的是「这台机器见过的设备」。
 * - `versions`：`resolve` 面接上了（本机快照里逐文件 hash 可查）；`restore` 是写路径，需要
 *   宿主注入 `restoreVersion` + `withMutationGate`，缺省时按 F9 由 `sources.ts` 如实报
 *   `version-restore-unavailable`，整个 versions 源仍然是可用的（读侧不该被写门拦）。
 * - `conflicts`：只接「分区级 pendingMerge」这一层事实。v1 没有对象级三侧 hash，所以
 *   `readConflict` 对 pending 分区返回**读不出**（`conflict-undetermined`），不是假三方；
 *   非 pending 分区返回 `null`（确知没有）。
 * - `undo`：账本（`ChangeRecord` 流）在 v2 里还没有生产者，装配点拿不到 `readChangeRecords`，
 *   因此 undo 源不出现、端点如实 `capability-missing`。**不**用 v1 文件凑账本。
 * - `diff` 需要**注入**才能接：它要本机扫描器（`scan.ts`，依赖分区适配器）与远端观测器
 *   （通道 observer），两者都由调用方按 profile 组装好传进来（`options.diff`，或
 *   `createSyncV2LocalDiffDeps` 工厂）。装配点自己造不出 provider 与凭据，也不该造 ——
 *   缺注入时照旧报 `capability-missing`、端点回 `state-unreadable`。
 * - `readCurrentHashes` / `readObjectBytes`：本机读入器的口径是「最近一份可读快照」。
 *   快照之后的改动它看不到，因此**只可用于预览/计划**；写前条件必须由宿主注入实时扫描器
 *   覆盖（`options.readCurrentHashes`），装配点在注释与报告里都写明这条边界。
 *
 * 惰性单例按 `syncDir` 分桶：`makeRouteEnv()` 被调多次时不得对同一目录开第二个队列实例
 * （journal 会被两个进程内写者同时追加）；不同 profile 各自的 `<syncDir>/v2` 各持一个。
 */
import { type SyncV2LocalReaders } from './local-readers.ts';
import { type SyncV2Engine } from './port.ts';
import type { SyncV2DiffSource } from './port.ts';
import type { SyncV2ConflictFacts } from './sources.ts';
import type { ChangeRecord, ContentHash, ObjectPath } from '../contracts.ts';
import type { HostCredentialPort } from './host-diff.ts';
export { makeHostRestoreVersion } from './host-restore.ts';
export type { HostRestore, HostRestoreFs, HostRestoreOptions } from './host-restore.ts';
import type { SyncV2RestoreResult } from '../view-types.ts';
export { getSyncV2Queue } from './queue-registry.ts';
/**
 * 装配注入点：默认只接「本机能读到」的源；需要宿主能力（通道观测、写路径、变更账本）的
 * 输入由调用方逐个传，**缺省即缺失**——没给就不构造该源，端口继续报 `capability-missing`，
 * 绝不造一个「可用但恒空」的假源。
 */
export interface SyncV2AssembleOptions {
    readonly readers?: SyncV2LocalReaders;
    readonly now?: () => number;
    /** 差异源（本机扫描器 + 远端观测器 + 基线存储的成品）；缺省时用 host diff 懒源。 */
    readonly diff?: SyncV2DiffSource;
    /** 凭据端口（host 传）：给 provider 用；缺省时不构造差异源。 */
    readonly credentials?: HostCredentialPort;
    /** 本机扫描器（host 传，通常来自 `makeSectionScanLocal`）；缺省时不构造差异源。 */
    readonly scanLocal?: (groupId: string | null) => Promise<import('./scan.ts').LocalScanResult>;
    /** git 通道工作副本；缺省 `join(syncDir, 'v2', 'work')`（BUG-13：与 v1 `work` 隔离）。 */
    readonly gitWorkdir?: string;
    /** 冲突源：按对象路径取未裁决冲突；缺省时 `conflicts` 报 `capability-missing`。 */
    readonly readConflict?: (path: ObjectPath) => Promise<SyncV2ConflictFacts | null>;
    /** 版本写路径（恢复某一版）；缺省时 `versions.restore` 报 `version-restore-unavailable`。 */
    readonly restoreVersion?: (path: ObjectPath, hash: ContentHash) => Promise<SyncV2RestoreResult>;
    /** 精确撤销删除写路径；缺省时撤销仅允许不含 deletions 的计划。 */
    readonly removeLocalObject?: (path: ObjectPath, expectedHash: ContentHash) => Promise<void>;
    /** 与路由同一道写门；缺省时 `restore` 不可用（读侧不受影响）。 */
    readonly withMutationGate?: <T>(operation: string, run: () => Promise<T>) => Promise<T>;
    /** 撤销账本：该 tx 的变更记录；缺省时 `undo` 报 `capability-missing`。 */
    readonly readChangeRecords?: (txId: string) => Promise<readonly ChangeRecord[]>;
    /** 当前对象 hash（撤销前置条件）；缺省时用本机读入器的「最近快照」口径。 */
    readonly readCurrentHashes?: () => Promise<Readonly<Record<ObjectPath, ContentHash>>>;
    /** 读某一版对象字节（撤销的可执行面）；缺省时用本机读入器的快照口径。 */
    readonly readObjectBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
    /**
     * groupId → SyncGroup（`runSync` 的唯一入口）。缺省时端口报 `run-unknown-group`，
     * 即「同步动作还没有可执行的编排」——启动一个假组会让用户以为在同步。
     */
    readonly groups?: (groupId: string) => import('../coordinator/sync-group.ts').SyncGroup | undefined;
}
export declare function makeSyncV2Engine(syncDir: string, options?: SyncV2AssembleOptions): SyncV2Engine;
/**
 * 转出扫描器工厂，让宿主接线只 import 一个模块。
 *
 * 为什么在这里转一道：`src/index.ts` 受文件体量棘轮约束（上限写死在
 * `tests/file-size-ratchet.test.ts`），每多一行 import 都要挤掉别的预算。
 * 集合点本来就是装配层，转出与 `makeSyncV2Engine` 同源的工厂不算多一层抽象。
 */
export { makeSectionScanLocal } from './section-scan.ts';
export { makeScanScope } from './scan-scope.ts';
export type { ScanScopeOptions, SyncScanScope } from './scan-scope.ts';
export { makeSyncV2Groups } from './groups.ts';
export type { SyncV2GroupsOptions } from './groups.ts';
export { createSectionExecutor, makeAdapterSectionSource } from './executor.ts';
export type { LocalSectionSnapshot, LocalSectionSource, SectionExecutorOptions } from './executor.ts';
export { DEFAULT_RUN_PENDING_LIMIT, enqueueSyncTask, runPending, sectionOfTask } from './runner.ts';
export type { RunPendingOptions, RunPendingReport, SyncIntent, SyncRunnerEngine } from './runner.ts';
export { makeSyncV2Runtime } from './runtime.ts';
export type { SyncV2Runtime, SyncV2RuntimeIntent, SyncV2RuntimeOptions } from './runtime.ts';
export { makeLazySyncV2Groups } from './runtime.ts';
export { createSyncV2RunHost } from './host-run.ts';
export type { SyncV2RunHost, SyncV2RunHostOptions, SyncV2RunOutcome, SyncV2RunRuntime } from './host-run.ts';
