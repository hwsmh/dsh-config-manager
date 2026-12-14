/**
 * 通用 REST provider（WS-C）。
 *
 * 用途：给「用户自建/自托管的极简对象 HTTP 端点」接同步，而不必先支持 WebDAV / S3 方言。
 *
 * ## 端点的最小契约（本文件就是这份契约的唯一实现与文档）
 *
 * - `GET  {listUrl}` → `200` + JSON：`{ "objects": [{ "key": "...", "size"?: n, "version"?: "...", "hash"?: "sha256:..." }] }`
 *   或 `{ "keys": ["..."] }`。请求里会带 `?prefix=<逻辑前缀>`（listUrl 已含 `?` 时用 `&`）。
 * - `GET  {baseUrl}/{key}` → 对象字节
 * - `PUT  {baseUrl}/{key}` → 写入；可选 `If-Match` / `If-None-Match`
 * - `DELETE {baseUrl}/{key}` → 删除；可选 `If-Match`
 * - `HEAD {baseUrl}/{key}` → 版本头（缺省 `ETag`，可用 `versionHeader` 改）
 *
 * ## 能力如何声明（不许虚报）
 *
 * - `list` 仅当配置了 `listUrl`（没有列表端点却声明 list，就是假能力）；
 * - `conditional-write` 仅当 `conditionalWrite: true`（端点必须真的实现了 If-Match 语义，
 *   配置项是「我知道我的端点支持」的显式声明，不是我们替它保证）；
 * - `object-version` 恒声明 —— 只要端点回 `ETag` 就成立；不回时 `getVersion` 返回 `undefined`，
 *   上层按「拿不到版本令牌」处理（write-guard 会转降级并如实告警）。
 *
 * ## 与 v1 的关系
 *
 * v1 没有 REST 通道，也没有可复用的对象级客户端；本文件只做到「薄适配」：
 * 请求层复用 `defaultProviderHttp`（`src/utils/proxy.ts` 的 requestOnce，带 AbortSignal 与超时），
 * 错误分类复用 `classifyHttpStatus`，哈希复用 `hashBytes`，不重写协议栈。
 */
import type { ContentHash, IntegrityVerdict, ProviderKind, ProviderProbeResult, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
/** 构造选项。 */
export interface RestProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
    /** 对象 URL 前缀（不含尾斜杠亦可；`{baseUrl}/{key}` 拼接） */
    baseUrl: string;
    /** 列表端点；缺省则 list 能力不声明 */
    listUrl?: string;
    /** 端点是否真的实现 If-Match 语义（显式声明，不替端点保证） */
    conditionalWrite?: boolean;
    /** 额外请求头（如自定义认证） */
    headers?: Record<string, string>;
    /** 版本头名（缺省 ETag） */
    versionHeader?: string;
    /** 可选凭据：拿到则作为 Bearer 头 */
    credentials?: {
        getToken(): Promise<string | undefined>;
    };
    id?: string;
}
/** 通用 REST provider。 */
export declare class RestProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
    readonly kind: ProviderKind;
    private readonly baseUrl;
    private readonly listUrl;
    private readonly extraHeaders;
    private readonly versionHeader;
    private readonly credentials;
    private token;
    constructor(options: RestProviderOptions);
    /** 建立会话：可选预取 token。 */
    connect(): Promise<void>;
    /**
     * 自检：有列表端点就打列表端点；否则 `HEAD` 集合根。
     * 405 视为「端点可达但 HEAD 不被允许」，不算失败（如实写进 message）。
     */
    test(): Promise<ProviderProbeResult>;
    /** 三态列表（需要 listUrl；没配就按「不支持」处理，不是返回空数组）。 */
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    /** 冻结契约入口。 */
    list(prefix: string): Promise<RemoteObjectRef[]>;
    /** 读对象。 */
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
    /** 写对象：条件头只在端点声明支持时才发。 */
    write(key: string, body: Uint8Array, opts?: {
        ifMatch?: string;
        ifNoneMatch?: string;
    }): Promise<RemoteObjectRef>;
    /** 删对象：条件删不支持时拒绝（删除不可逆，不收假的 ifMatch）。 */
    remove(key: string, opts?: {
        ifMatch?: string;
    }): Promise<void>;
    /** 版本：HEAD 的版本头。 */
    getVersion(key: string): Promise<string | undefined>;
    /**
     * 版本令牌归一：去掉 ETag 的 `W/` 与引号。
     *
     * 存下来的是**不带引号**的令牌（与 s3 / webdav 一致），发条件头时由 `quoteEtags()` 重新加引号；
     * 否则同一个版本在「读出来」和「写回去」两个方向会不一致，看起来像每次都变。
     */
    private versionOf;
    /** 端到端复核（R-02）。 */
    checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
    /** 对象 URL。 */
    private objectUrl;
    /** 列表 URL（追加 prefix 查询参数）。 */
    private listUrlWithPrefix;
    /** 请求头（认证 + 自定义 + JSON 接受）。 */
    private headers;
}
