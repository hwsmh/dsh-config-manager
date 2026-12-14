/**
 * v2 provider 层统一错误面（WS-C）。
 *
 * 为什么单独一层：v1 的 `SyncTransportError` 只按通道分（git / webdav / s3 / gist），
 * 上层要区分「可重试」「认证」「权限」「限流」「损坏」「冲突」时必须解析 message 或
 * 自己拼 status 判断。provider 是对象级语义，错误必须机器可判定（R-03 / R-06 都要用）。
 *
 * 与冻结契约的关系：`src/sync/v2/contracts.ts` §6.2 写「能力集里没有的项必须返回
 * 'unsupported' / 抛 SyncTransportError(kind:'unsupported')」，但 v1 `transport.ts:166`
 * 的 `SyncTransportErrorKind` 联合里没有 `'unsupported'`，两个文件都不归本 WS 改。
 * 因此这里用 **code 承载能力边界**（`provider-unsupported`）+ `kind:'protocol'`，
 * 并由 `isUnsupportedCapability()` 提供稳定判定，语义不丢、类型不破。
 */
import { SyncTransportError } from '../../transport.ts';
import type { ProviderCapability, SyncProvider } from '../contracts.ts';
/** 能力边界（不是故障）：调用方引用了 provider 未声明实现的能力。 */
export declare const PROVIDER_UNSUPPORTED_CODE = "provider-unsupported";
/** 对象索引/目录**确认不存在**（不是空）。R-03：缺失不得当空。 */
export declare const OBJECT_LIST_MISSING_CODE = "object-list-missing";
/** 对象索引/目录**存在但读不懂**（载荷损坏）。R-03：必须与 missing 分开。 */
export declare const OBJECT_LIST_CORRUPT_CODE = "object-list-corrupt";
/** 端到端复核发现内容与预期 hash 不一致（R-02：hash 走密文字节，这里只比字节）。 */
export declare const INTEGRITY_MISMATCH_CODE = "integrity-mismatch";
/** 条件写失败：调用方给的 expectedCurrentHash 与远端当前内容不符。 */
export declare const PROVIDER_CONFLICT_CODE = "provider-conflict";
/** 通道没有对象级版本语义，因此无法执行条件删。 */
export declare const PROVIDER_VERSION_UNAVAILABLE_CODE = "provider-version-unavailable";
/**
 * provider 层对外统一故障分类。
 *
 * 与 v1 `SyncTransportErrorKind` 的关系是**收窄不是替换**：kind 仍是传输层词汇，
 * `ProviderFailure` 才是协调层要的分流键（重试 / 换凭据 / 让人决策 / 报损坏）。
 */
export type ProviderFailure = 'retryable' | 'auth' | 'permission' | 'rate-limit' | 'corrupt' | 'conflict' | 'unsupported' | 'not-found' | 'fatal';
/** 构造「能力边界」错误：不重试、带稳定 code，UI 应按中性提示而非失败渲染。 */
export declare function unsupportedCapability(providerId: string, capability: ProviderCapability, detail?: string): SyncTransportError;
/** 判定是否为「引用了未声明能力」这类错误（区别于真实故障）。 */
export declare function isUnsupportedCapability(err: unknown): boolean;
/** 对象索引确认不存在。 */
export declare function objectListMissing(providerId: string, prefix: string): SyncTransportError;
/** 对象索引存在但损坏（解析失败 / 载荷不合契约）。 */
export declare function objectListCorrupt(providerId: string, prefix: string, detail: string): SyncTransportError;
/** 是否为「对象索引不存在」。 */
export declare function isObjectListMissing(err: unknown): boolean;
/** 是否为「对象索引损坏」。 */
export declare function isObjectListCorrupt(err: unknown): boolean;
/** 是否为「条件写 / 条件删冲突」。 */
export declare function isProviderConflict(err: unknown): boolean;
/** 构造条件写冲突错误。 */
export declare function providerConflict(providerId: string, key: string, detail: string): SyncTransportError;
/** 构造「通道无对象级版本，条件操作无法执行」错误。 */
export declare function versionUnavailable(providerId: string, key: string): SyncTransportError;
/** 构造端到端复核失败。 */
export declare function integrityMismatch(providerId: string, key: string, expected: string, actual: string): SyncTransportError;
/**
 * 把任意错误归一到 `ProviderFailure`。
 *
 * 顺序很重要：先看稳定 code（能力边界 / 三态 / 冲突都是我们自己造的，最精确），
 * 再看 HTTP status，最后才退回 kind。反过来会让 403 被 kind 吞成 auth。
 */
export declare function classifyProviderFailure(err: unknown): ProviderFailure;
/** 该故障是否值得重试（协调层唯一判据，避免各处自己判断 status）。 */
export declare function isRetryableProviderFailure(err: unknown): boolean;
/**
 * 能力断言：方法开头调用，禁用声明之外的能力。
 *
 * 这是「能力诚实性」的执行点 —— 声明与实现不一致时，宁可抛能力边界错误，
 * 也不许静默成功（§6.2 硬规则末尾）。
 */
export declare function assertCapability(provider: Pick<SyncProvider, 'id' | 'capabilities'>, capability: ProviderCapability): void;
