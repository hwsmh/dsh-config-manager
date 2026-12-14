/**
 * 可选 I/O 超时与协同取消原语（P2-7 / F4-11 · F4-12）。
 *
 * 缺省语义：调用方不传 `timeoutMs`（或 `<= 0`）且不传 `signal` 时，
 * `withIoTimeout` 零分配直接透传原 Promise，保证既有路径零开销、行为逐字不变。
 */
export declare class IoTimeoutError extends Error {
    readonly code: 'IO_TIMEOUT';
    readonly timeoutMs: number;
    readonly label: string;
    constructor(label: string, timeoutMs: number);
}
export declare class IoAbortedError extends Error {
    readonly code: 'IO_ABORTED';
    readonly label?: string;
    readonly partial?: unknown;
    constructor(label?: string, partial?: unknown);
}
export declare function isIoControlError(err: unknown): err is IoTimeoutError | IoAbortedError;
export declare function assertNotAborted(signal?: AbortSignal, label?: string, partial?: unknown): void;
/**
 * 为异步操作施加可选超时与 `AbortSignal` 取消。
 * 未传有效 `timeoutMs` 且无 `signal` 时零开销直接返回原 Promise。
 */
export declare function withIoTimeout<T>(op: Promise<T>, timeoutMs: number | undefined, label: string, signal?: AbortSignal): Promise<T>;
