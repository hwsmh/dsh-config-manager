/**
 * v2 的**宿主运行入口**（D3）：把「入队」与「跑一轮」变成宿主可调用的两个动作。
 *
 * 为什么需要这一层（而不是直接让路由拿 `makeSyncV2Runtime`）：
 * 1. **惰性**：`makeSyncV2Runtime` 会读 `sync-config.json` 与凭据槽位，装配期不该做（宿主启动
 *    不该因为同步通道没配就变慢或报错）。首用才建、之后复用同一实例，口径与
 *    `makeLazySyncV2Groups` 一致 —— 同一个队列实例才谈得上「一条任务只被跑一次」。
 * 2. **并发防重**：`runOnce` 一轮会真读写用户配置。两条并发请求各跑一轮 = 同一分区被两轮
 *    同时写，条件写断言基于同一份旧观测 ⇒ 后到的那轮必然写出「基于过期前提」的结果。
 *    所以同一时刻只许一轮，第二次调用**如实返回 busy**，不排队、不改语义。
 * 3. **错误口径**：通道未配置就抛 `channel-unconfigured`，且在**入队之前**抛（`makeSyncV2Runtime`
 *    里 `resolveHostProviderSpec` 先跑）—— 队列里不会留下一条「注定失败」的任务。
 *
 * 本文件不碰 v1（`src/sync/*.ts`）、不改同步主按钮走向：它只多出一个可显式调用的入口。
 */
import type { SyncTask } from '../contracts.ts';
import type { SyncV2RuntimeIntent, SyncV2RuntimeOptions } from './runtime.ts';
import type { RunPendingReport } from './runner.ts';
/**
 * 宿主真正需要运行时提供的两件事。
 *
 * 收窄成这两个方法（而不是要求整个 `SyncV2Runtime`）的目的是让测试不必造出 engine /
 * baseline / observer 一整套：本层只负责「惰性 + 防重 + 错误透传」，那些能力由运行时自己保证。
 */
export interface SyncV2RunRuntime {
    enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>;
    runOnce(options?: {
        readonly maxTasks?: number;
        readonly signal?: AbortSignal;
    }): Promise<RunPendingReport>;
}
/** 运行时工厂；生产缺省 `makeSyncV2Runtime`，测试可注入假实现。 */
export type SyncV2RuntimeFactory = (options: SyncV2RuntimeOptions) => Promise<SyncV2RunRuntime>;
export interface SyncV2RunHostOptions extends SyncV2RuntimeOptions {
    /** 测试注入：替代 `makeSyncV2Runtime`（用于断言惰性次数与并发行为）。 */
    readonly runtimeFactory?: SyncV2RuntimeFactory;
    /** BUG-13：v2 首轮激活时通知宿主停用 v1 `AutoSyncScheduler`，避免双调度器抢同一仓库/分支。 */
    readonly onV2Active?: () => void;
}
/**
 * 一轮的结果。
 *
 * `busy` 是**返回值**不是异常：并发不是错误，调用方需要的是「这一轮没跑到」这个事实；
 * 用抛错表达会让调用方把「有轮在跑」当成故障去重试，从而把并发问题放大。
 */
export type SyncV2RunOutcome = {
    readonly kind: 'ran';
    readonly report: RunPendingReport;
} | {
    readonly kind: 'busy';
};
export interface SyncV2RunHost {
    /** 排任务（只入队，不消费）。通道未配置时抛 `channel-unconfigured`。 */
    enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>;
    /** 消费一轮；已有轮在跑时回 `busy`。 */
    runOnce(options?: {
        readonly maxTasks?: number;
        readonly signal?: AbortSignal;
    }): Promise<SyncV2RunOutcome>;
    /** 中止当前活跃轮次（无阻塞；不在跑时 no-op，解决 P1-11 取消被写锁阻塞问题）。 */
    abort(): void;
    /** 诊断用：当前是否有轮在跑。 */
    readonly isRunning: () => boolean;
}
export declare function createSyncV2RunHost(options: SyncV2RunHostOptions): SyncV2RunHost;
