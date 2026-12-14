/**
 * autosync v2 触发器（WS-E）。
 *
 * 与 v1 的差别（对应审计 R-08 / R-10）：
 * - 「排队的触发」与「退避计划」在 v1 只活在内存里，重启即丢；v2 在这里把**决策**
 *   变成可断言的值（`TriggerDecision`），落库由 `SyncTask` / `TaskQueue` 负责，
 *   本模块不假装自己持久化。
 * - 判定全部用注入时钟，不读 `Date.now()`：同一条触发序列在任何机器上得到同一结果，
 *   否则「最小间隔」这类规则没法测。
 *
 * 七种触发源（计划 §10 A4）：
 * - manual：用户显式触发，绕过自动同步开关、暂停、防抖与最小间隔（人是最终裁决者）；
 * - timer：定时轮次，受 `timerIntervalMs` 与最小间隔约束；
 * - startup：进程启动触发，一次进程只消费一次；
 * - local-change / remote-change：防抖合并，避免编辑器连续保存触发连推；
 * - network-recovery / resume：补跑，立即执行（这段时间的变更不能等下一个轮次）。
 *
 * 共同约束：同一时刻只允许一轮在跑；运行中到达的触发一律 `defer` 到结束后，
 * 不丢、不并发 —— 并发是 R-12「两个写者互相覆盖」的入口。
 */
import type { TriggerSource } from './types.ts';
export interface AutosyncConfig {
    /** 自动同步总开关；关闭后只有 manual 放行。 */
    enabled: boolean;
    /** 暂停（冲突未决或用户手动暂停）；manual 仍放行。 */
    paused: boolean;
    /** 本地/远端连续变化的合并窗口。 */
    debounceMs: number;
    /** 两轮之间的最小间隔（从上一轮开始计）。 */
    minIntervalMs: number;
    /** 定时轮询间隔；<= 0 表示关闭定时轮次。 */
    timerIntervalMs: number;
}
export declare const DEFAULT_AUTOSYNC_CONFIG: AutosyncConfig;
export type TriggerAction = 'run' | 'defer' | 'drop';
/** 一次触发裁决。`defer` 一定带 `runAt`，调用方据此排定时器。 */
export interface TriggerDecision {
    action: TriggerAction;
    source: TriggerSource;
    reason: string;
    /** action === 'defer' 时的目标时间（epoch ms）。 */
    runAt?: number;
}
export interface AutosyncSnapshot {
    running: boolean;
    lastRunAt: number | null;
    lastRunSource: TriggerSource | null;
    pendingAt: number | null;
    pendingSource: TriggerSource | null;
    startupConsumed: boolean;
}
export interface AutosyncController {
    /** 外部事件到达（文件变化、网络恢复、用户点击…）。 */
    notify(source: TriggerSource): TriggerDecision;
    /** 时钟推进：到点的排队项与定时轮次在这里兑现。 */
    tick(): TriggerDecision;
    beginRun(source: TriggerSource): void;
    endRun(): void;
    snapshot(): AutosyncSnapshot;
    setConfig(patch: Partial<AutosyncConfig>): void;
}
export interface AutosyncDeps {
    now?: () => number;
}
export declare function createAutosyncController(initial?: AutosyncConfig, deps?: AutosyncDeps): AutosyncController;
