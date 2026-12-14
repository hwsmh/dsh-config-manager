/**
 * WebDAV provider（WS-C）。
 *
 * 与 v1 的关系：`src/sync/webdav-transport.ts` 是**快照级**（list/upload/download/delete 一次
 * 搬整包），没有对象级语义，也没有条件写 / 版本读取；本文件因此按对象级协议重写，
 * 但复用了 v1 的三样东西：统一错误类与 HTTP 状态分类（`transport.ts`）、底层请求原语
 * （`utils/proxy.ts` 的 `requestOnce`，v1 通道的 `defaultRequest` 未导出）、以及「缺省
 * 120s 超时」口径。
 *
 * 能力口径（必须与实现一一对应）：
 *  - list / read / write / delete：PROPFIND / GET / PUT / DELETE；
 *  - conditional-write：`If-Match` / `If-None-Match: *`（RFC 4918 + RFC 7232，WebDAV 服务端普遍支持）；
 *  - object-version：`getetag`（PROPFIND 拿）+ HEAD 的 `ETag`；
 *  - **不声明** encryption / atomic-batch / range-read / resumable（本文件没有对应实现，虚报即假成功）。
 */
import type { ContentHash, IntegrityVerdict, ProviderKind, ProviderProbeResult, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
/** 凭据读取口（v1 口径：只回读密码值，不回写、不落盘）。 */
export interface WebDavCredentials {
    getPassword(): Promise<string | undefined>;
}
/** 构造选项。 */
export interface WebDavProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
    /** 基地址（同步根集合），例如 https://dav.example.com/dsh/ */
    baseUrl: string;
    /** Basic 认证用户名 */
    username?: string;
    /** Basic 认证密码来源 */
    credentials?: WebDavCredentials;
    /** 实例标识缺省值：webdav:<baseUrl> */
    id?: string;
}
/** WebDAV provider。 */
export declare class WebDavProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
    readonly kind: ProviderKind;
    private readonly baseUrl;
    private readonly username;
    private readonly credentials;
    private password;
    constructor(options: WebDavProviderOptions);
    /**
     * 建立会话：校验基地址、预取凭据。
     *
     * 不做网络往返 —— 连通性由 `test()` 负责；`connect()` 只保证后续每个请求都带得上认证头。
     * 这是刻意的：v1 在 connect 里做 MKCOL 建根，一旦基地址填错就变成「连不上且没提示」。
     */
    connect(): Promise<void>;
    /** 连通性自检：PROPFIND Depth:0 打根集合。 */
    test(): Promise<ProviderProbeResult>;
    /**
     * 三态列表：missing 只在根集合 404/410 时给出；解析不出结构必须报 corrupt。
     *
     * P0-05：WebDAV `Depth: 1` 只返回直接子项；Sync v2 对象普遍位于子目录
     * （如 `config/settings.json`、`skills/...`），因此对子集合按广度优先递归 PROPFIND，
     * 带目录数/深度上限与 visited 去重防环。
     */
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    /** 冻结契约入口：missing / corrupt 都抛错，绝不返回 []。 */
    list(prefix: string): Promise<RemoteObjectRef[]>;
    /** 读对象；不存在归 notfound（冻结契约没有三态 read，故用错误类型承载）。 */
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
    /**
     * 写对象。
     *
     * 父集合不存在时先 MKCOL（WebDAV 的硬要求；v1 在 upload 里同样先建目录）。
     * `ifMatch` → `If-Match`；`ifNoneMatch` → `If-None-Match`（`'*'` = 必须不存在）。
     */
    write(key: string, body: Uint8Array, opts?: {
        ifMatch?: string;
        ifNoneMatch?: string;
    }): Promise<RemoteObjectRef>;
    /** 删对象；404 视为已删（幂等）。带 `ifMatch` 时用 `If-Match` 真做条件删。 */
    remove(key: string, opts?: {
        ifMatch?: string;
    }): Promise<void>;
    /** 版本 = ETag（裸值）。404 / 无 ETag 一律 undefined（「不知道」，不编造）。 */
    getVersion(key: string): Promise<string | undefined>;
    /**
     * 端到端复核（R-02）：hash 对**存储字节**算，不看内容语义 ⇒ 加密对象同样成立。
     * 通道没有 read 能力时如实返回 'unsupported'，不猜。
     */
    checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
    /** Basic 认证头（用户名缺省则不认证，交给服务端判 401）。 */
    private authHeaders;
    /** 对象 URL。 */
    private objectUrl;
    /** 集合 URL（始终带尾斜杠，否则部分服务端 301）。 */
    private collectionUrl;
    /** 逐级 MKCOL（已存在时服务端回 405/301，忽略）。 */
    private ensureParentCollections;
    /** href → 逻辑 key：必须是本 provider 基地址之下的路径，否则不属于本命名空间。 */
    private keyOfHref;
}
