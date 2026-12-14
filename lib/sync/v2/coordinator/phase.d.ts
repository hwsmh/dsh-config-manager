import type { SyncPhase } from '../contracts.ts';
/** 是否合法转移。表里没列出的边一律非法（白名单语义，不是黑名单）。 */
export declare function isLegalTransition(from: SyncPhase, to: SyncPhase): boolean;
/** 非法转移的错误名；测试与日志按这个名字过滤。 */
export declare const PHASE_VIOLATION_NAME = "SyncPhaseViolation";
/** 非法转移即抛。消息里带上 from/to，便于直接定位是哪一步调用越权。 */
export declare function assertLegalTransition(from: SyncPhase, to: SyncPhase): void;
/** 一次运行内的阶段控制器。 */
export interface PhaseController {
    readonly current: SyncPhase;
    /** 前进到下一态；非法即抛，当前态不变。 */
    to(next: SyncPhase): SyncPhase;
}
export declare function createPhaseController(initial?: SyncPhase): PhaseController;
