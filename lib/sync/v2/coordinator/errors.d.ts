/**
 * 编排层错误分类与重试边界（WS-E）。
 *
 * 为什么需要这一层：v1 把「重试」交给调用方自觉（R-08/R-10 的共同成因），
 * 结果是「网络抖动」与「凭据失效」被一视同仁地重放 8 次，而「条件写冲突」
 * 被当成可重试项反复覆盖远端。v2 把分类收敛成一次纯函数判定：
 * 只有 `transient` / `rate-limited` 允许重试；`conflict` 必须换输入（重新比对）而不是重放，
 * 未知错误一律按 `permanent` 处理 —— 宁可让用户看到失败，也不要静默重放到把数据写坏。
 *
 * 退避参数取计划 §6.4：base 1s × 2^n、max 1h、抖动 ±20%、`attempts >= 8 → dead`。
 */
import type { SyncTask } from '../contracts.ts';
/** 失败分类。分类决定「能不能用同一份输入再试一次」。 */
export type SyncFailureClass = 'transient' | 'rate-limited' | 'auth' | 'conflict' | 'integrity' | 'unsupported' | 'permanent';
/** 分类结果。`kind` 保留原始错误码，便于日志定位；`message` 已截断，避免把载荷带进日志。 */
export interface ClassifiedFailure {
    class: SyncFailureClass;
    kind: string;
    message: string;
    retryable: boolean;
    statusCode?: number;
}
/** 计划 §6.4：第 8 次尝试仍失败即判 dead（留在队列里供 UI 重试，不自动删）。 */
export declare const MAX_ATTEMPTS = 8;
/** 退避基数。 */
export declare const BASE_BACKOFF_MS = 1000;
/** 退避上限 1 小时。 */
export declare const MAX_BACKOFF_MS = 3600000;
/** 抖动比例 ±20%。 */
export declare const BACKOFF_JITTER_RATIO = 0.2;
/**
 * 把任意错误收敛成 `ClassifiedFailure`。
 *
 * 判定顺序是刻意的：先用 HTTP 状态码（最可信），再看错误 `kind`/`code` 文本。
 * 任何认不出的错误都落到 `permanent` —— 未知错误重试的期望收益低于「把它记进日志让用户看」。
 */
export declare function classifyError(error: unknown): ClassifiedFailure;
/** `SyncTask.error` 的形状；错误文案在进 UI 前还要过 WS-D 的 `redact()`。 */
export declare function toTaskError(failure: ClassifiedFailure): NonNullable<SyncTask['error']>;
/**
 * 指数退避：`1s × 2^(failedAttempts-1)`，上限 1h，抖动 ±20%。
 *
 * `failedAttempts` 是「累计失败次数」（第一次失败传 1），不是「已重试次数」——
 * 两者差一会让首轮退避变成 2s，和计划写的 base 1s 对不上。
 * `random` 显式注入是为了让测试可复现，生产默认 `Math.random`。
 */
export declare function backoffDelayMs(failedAttempts: number, random?: () => number): number;
/** 一次失败后的重试裁决。 */
export interface RetryDecision {
    /** 分类是否允许重试（与 dead 分开：dead 是预算用尽，不是错误性质变了）。 */
    retryable: boolean;
    /** 是否已达 `MAX_ATTEMPTS`，必须停在 `dead` 等用户处理。 */
    dead: boolean;
    /** 本次失败后的累计失败次数。 */
    attemptsAfterFailure: number;
    /** 下一次尝试的绝对时间；不可重试或 dead 时为 undefined。 */
    nextAttemptAt?: string;
}
/**
 * 计算重试裁决。
 *
 * `attemptsSoFar` 是本次运行之前已失败的次数（首次运行传 0）。
 * 不可重试的错误不排期 —— 用同一份输入重放只会得到同一个结果。
 */
export declare function planRetry(attemptsSoFar: number, failure: ClassifiedFailure, nowMs: number, random?: () => number): RetryDecision;
