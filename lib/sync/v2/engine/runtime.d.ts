import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { ManifestV2, SyncProvider, SyncTask } from '../contracts.ts';
import type { RemoteObservation as OrchestratorObservation } from '../coordinator/safety-gate.ts';
import type { SyncRunInput, SyncGroup } from '../coordinator/sync-group.ts';
import type { SyncDirection, TriggerSource } from '../coordinator/types.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import type { CapabilityAwareObserver } from '../providers/observe.ts';
import type { LocalSectionSource } from './executor.ts';
import type { ScanScopeProvider } from './section-scan.ts';
import type { SyncV2Engine } from './port.ts';
import type { RunPendingReport } from './runner.ts';
import type { PersistentTaskQueue } from '../state/task-queue.ts';
import type { SyncV2HostDiffOptions } from './host-diff.ts';
import type { LocalBaselineAdvanceInput, RemoteManifestBuildInput } from './landed-baseline.ts';
export interface SyncV2RuntimeOptions {
    readonly syncDir: string;
    readonly adapters: readonly ConfigAdapter<unknown>[];
    readonly host: HostContext;
    readonly credentials: SyncV2HostDiffOptions['credentials'];
    /** git 通道工作副本；缺省由 `host-diff` 报 `provider-unavailable`（不猜 `syncDir/work`）。 */
    readonly gitWorkdir?: string;
    /** 活取扫描作用域（提供 `includeItems` 白名单，使 run 与 dashboard/diff 扫描范围一致）。 */
    readonly scope?: ScanScopeProvider;
    /** 同步组 id；缺省 `default`（与 baseline-store 的默认组同名）。 */
    readonly groupId?: string;
    /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
    readonly objectsPrefix?: string;
    readonly now?: () => number;
    /** 测试注入：配置读取与 provider 构造（生产用缺省实现）。 */
    readonly readConfig?: SyncV2HostDiffOptions['readConfig'];
    readonly providerFactory?: (spec: ProviderSpec) => SyncProvider;
    /** 测试注入：观测器构造（缺省按 kind 选真实 observer）。 */
    readonly observerFactory?: (spec: ProviderSpec, objectsPrefix: string) => CapabilityAwareObserver | undefined;
    /** 测试注入：本机分区面（缺省由 v1 适配器构造）。 */
    readonly local?: LocalSectionSource;
}
/** 一次同步意图（通道由运行时决定，调用方只说「哪些分区」）。 */
export interface SyncV2RuntimeIntent {
    readonly sections: readonly SectionId[];
    readonly trigger?: TriggerSource;
    readonly direction?: SyncDirection;
    readonly priority?: 0 | 1 | 2;
}
/**
 * 本轮一次提交的**两段调用形状**（R1 冻结面；BUG-02 / BUG-05 / BUG-07 的接口）。
 *
 * 分家的判据就一句话：本机基线只按「本轮逐对象落地记录」推进（`baselineAdvance`），
 * 远端新清单只按「执行前捕获的远端 + 本轮已提交对象」构造（`manifestBuild`）。
 * 两段共用同一批对象记录，但**输入的历史来源互不相交** —— 混用正是三条 P0 的来源。
 * 本体在 `landed-baseline.ts`；在 BUG-02/05/07 把 `computeNextBaseline` 拆掉之前，
 * 本接口只声明形状，不接线。
 */
export interface SyncV2CommitShape {
    readonly baselineAdvance: LocalBaselineAdvanceInput;
    readonly manifestBuild: RemoteManifestBuildInput;
}
export interface SyncV2Runtime {
    readonly engine: SyncV2Engine;
    readonly queue: PersistentTaskQueue;
    readonly providerId: string;
    enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>;
    runOnce(options?: {
        readonly maxTasks?: number;
        readonly signal?: AbortSignal;
    }): Promise<RunPendingReport>;
    /** 直接观测远端（诊断/预览可用）；失败即抛，不返回「空远端」。 */
    observe(): Promise<OrchestratorObservation>;
    /** 把一条任务翻成 `runSync` 入参（诊断/测试可单看「这一条会带着什么观测去跑」）。 */
    buildRequestFor(task: SyncTask): Promise<SyncRunInput & {
        groupId: string;
        runKey: string;
    }>;
    /** 取该组的编排实例（与 `runSync` 用的是同一个；同样的 runKey 在飞去重才成立）。 */
    group(groupId: string): import('../coordinator/sync-group.ts').SyncGroup;
    baseline(): Promise<ManifestV2 | null>;
}
export declare function makeSyncV2Runtime(options: SyncV2RuntimeOptions): Promise<SyncV2Runtime>;
/**
 * 给 `src/index.ts` 用的**同步** groups 工厂（index 那一行不能 await）。
 *
 * 构造期不读配置、不解析凭据：第一次 `run()` 才 `await makeSyncV2Runtime(options)`，
 * 之后把真正的 SyncGroup 换进缓存，后续 `runSync` 直接命中同一个实例（在飞去重才成立）。
 *
 * 代价（必须知道）：通道未配置时，错误发生在**第一轮同步**而不是装配期；表现为该轮任务失败
 * （`channel-unconfigured`，非可重试），不是「静默不干活」。要装配期就报错，用异步版
 * `makeSyncV2Runtime(...)`。
 */
export declare function makeLazySyncV2Groups(options: SyncV2RuntimeOptions): (groupId: string) => SyncGroup | undefined;
