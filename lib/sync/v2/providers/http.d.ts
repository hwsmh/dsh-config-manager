/**
 * provider 层 HTTP 通道（webdav / s3 / gist / github-rest / rest 共用）。
 *
 * 为什么在这一层重写而不是继续组合 v1 通道：v1 的 webdav/s3/gist 通道把
 * `defaultRequest` 声明为模块私有 const，**没有导出**（见各 transport 文件），
 * 所以 v2 无法直接拿到它们的请求层。能复用的最底层真实网络原语是
 * `src/utils/proxy.ts` 的 `requestOnce()` —— 它支持 `timeoutMs` 与 `AbortSignal`，
 * 正是「有界 + 可取消」需要的两个能力。本文件只做三件 v1 没暴露的事：
 *   1. 统一句柄（`ProviderHttpFn`）+ 统一错误映射（超时/取消 → 传输层错误）；
 *   2. 有界重定向跟随（GitHub raw / gist raw_url 会 302 到 CDN，requestOnce 不跟随）；
 *   3. 大小写不敏感的响应头读取（ETag 在不同实现里大小写不一致）。
 */
import { requestOnce } from '../../../utils/proxy.ts';
import { SyncTransportError } from '../../transport.ts';
/** 调用方主动取消（AbortSignal 触发）。与「超时」分开，因为不该自动重试。 */
export declare const PROVIDER_ABORTED_CODE = "provider-aborted";
/** 单次请求句柄。 */
export interface ProviderHttpRequest {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: Uint8Array;
    /** 调用方取消通道（冻结契约的 9 个方法没有 signal 参数，故由 provider 实例持有）。 */
    signal?: AbortSignal;
    timeoutMs?: number;
}
/** 单次响应；`url` 是**跟随重定向之后**的最终地址。 */
export interface ProviderHttpResponse {
    status: number;
    headers: Record<string, string>;
    body: Uint8Array;
    url: string;
}
/** provider 层唯一网络句柄类型（测试注入假实现即可脱离网络）。 */
export type ProviderHttpFn = (req: ProviderHttpRequest) => Promise<ProviderHttpResponse>;
/** 该状态是否属于 2xx。 */
export declare function isSuccessStatus(status: number): boolean;
/** 底层单次请求原语签名（便于单测注入，生产固定走 `requestOnce`）。 */
export type ProviderHttpTransport = typeof requestOnce;
/** 大小写不敏感地取响应头（不同服务端 ETag 写法不同）。 */
export declare function headerValue(headers: Record<string, string>, name: string): string | undefined;
/**
 * 构造 provider HTTP 函数（BUG-24）：
 *
 * - 只读请求（GET / HEAD）：允许跟随 301/302/303/307/308（最多 `MAX_REDIRECTS` 跳）；
 *   若跨域（origin 变化），剥离 `Authorization` / `Cookie` / `Proxy-Authorization`，防止令牌泄露到 CDN。
 * - 写/非幂等请求（PUT / POST / PATCH / DELETE / MKCOL 等）：
 *   - 301/302/303：**绝不静默降级成 GET**（降级成 GET 返回 200 会造出「零写入的假成功」），直接报 `write-redirect-refused`；
 *   - 307/308：仅允许**同源**跟随并原样保留 method / body / headers；跨域一律报 `write-redirect-cross-origin`。
 */
export declare function createProviderHttp(transport?: ProviderHttpTransport): ProviderHttpFn;
export declare const defaultProviderHttp: ProviderHttpFn;
/** 解析 `Retry-After` 响应头（秒整数或 HTTP 日期），返回非负毫秒数；无效返回 undefined。 */
export declare function parseRetryAfterMs(headers: Record<string, string>, nowMs?: number): number | undefined;
/**
 * 非 2xx 响应 → 传输层错误（分类复用 v1 `classifyHttpStatus`）。
 *
 * BUG-26：显式识别 HTTP 429 与 GitHub 403 限流（`X-RateLimit-Remaining: 0` 或带 `Retry-After`），
 * 归类为可重试 `rate-limited`，避免把限流误判为不可重试鉴权失败而永久杀掉同步任务。
 *
 * 刻意**不带响应体片段**：对象存储的错误体可能回显请求细节，落进日志就等于绕过脱敏。
 */
export declare function httpFailure(providerId: string, what: string, res: ProviderHttpResponse): SyncTransportError;
/** 把 Uint8Array 解成 UTF-8 文本（BOM 不处理，调用方按需 trim）。 */
export declare function decodeText(bytes: Uint8Array): string;
/** 把 UTF-8 文本编成字节。 */
export declare function encodeText(text: string): Uint8Array;
/** base64 编码（gist 的 content 字段要求 base64，S3/GitHub contents 同样）。 */
export declare function toBase64(bytes: Uint8Array): string;
/** base64 解码。 */
export declare function fromBase64(text: string): Uint8Array;
/** 组装 query（值一律 uri 编码；S3 签名要求与 canonical query 同序，故保持插入顺序）。 */
export declare function buildQuery(params: readonly (readonly [string, string])[]): string;
/** 拼接路径段并逐段 uri 编码（key 里可能含空格与中文）。 */
export declare function encodeKeyPath(key: string): string;
/**
 * 回填 ETag 到条件头时补回引号。
 *
 * 为什么需要：`getVersion()` 对外返回的是**裸值**（比较方便、日志干净），
 * 但 HTTP 的 `If-Match` 语法要求 entity-tag 带引号；`*` 表示任意值，也同样不能加引号。
 */
export declare function quoteEtag(value: string): string;
