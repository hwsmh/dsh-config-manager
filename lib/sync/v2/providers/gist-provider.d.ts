/**
 * Gist provider（WS-C）。
 *
 * 与 v1 的关系：`src/sync/gist/gist-transport.ts` 是**快照级**（索引 + 快照文件，扁平文件名），
 * 没有对象级版本、没有条件写；其协议细节（`Authorization: Bearer`、`truncated` 回落
 * `raw_url`、raw 请求**不带** token、重定向上限）在本文件按同一口径复刻 —— 因为那些
 * 口径已经写在 v1 的注释与测试里（`gist-transport.test.ts` 覆盖截断与跨源跳转）。
 *
 * 能力口径（R-06）：
 *  - 只有 list / read / write / delete；
 *  - **不声明** conditional-write（PATCH 是整文件替换，没有 ETag CAS）；
 *  - **不声明** object-version（gist 的 `updated_at` 是整个 gist 的，不是对象级版本，
 *    拿它当对象版本会在多文件并发时误判）；
 *  - 因此所有写都会经 `write-guard.ts` 的「单写者 + 版本复核」降级路径。
 *
 * 文件名映射：gist 文件名是**扁平**的（不能带目录分隔符），而 v2 的对象 key 是路径形态。
 * 因此 `key → 文件名` 用 `encodeURIComponent(key)`（`/` → `%2F`，可逆、无歧义），
 * 前缀取 `<filePrefix>-`，与 v1 的 `dsh-sync-*.json` 平级但互不覆盖。
 */
import type { ContentHash, IntegrityVerdict, ProviderKind, ProviderProbeResult, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
/** GitHub 默认 API 基地址（与 v1 `GIST_DEFAULT_API_BASE_URL` 同值）。 */
export declare const GIST_DEFAULT_API_BASE_URL = "https://api.github.com";
/** v2 对象默认文件名前缀；与 v1 的 `dsh-sync` 区分，避免在同一个 gist 里互相覆盖。 */
export declare const GIST_DEFAULT_FILE_PREFIX = "dsh-sync-v2";
/** 读取 GitHub token（v1 口径：只从凭据槽读，不落盘）。 */
export interface GistCredentials {
    getToken(): Promise<string>;
}
/** 构造选项。 */
export interface GistProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
    /** gist id（必须已存在；本 provider 不代创建，避免隐式写远端） */
    gistId: string;
    credentials: GistCredentials;
    apiBaseUrl?: string;
    /** 文件名前缀（缺省 dsh-sync-v2） */
    filePrefix?: string;
    id?: string;
}
/** Gist provider。 */
export declare class GistProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
    readonly kind: ProviderKind;
    private readonly gistId;
    private readonly credentials;
    private readonly apiBaseUrl;
    private readonly filePrefix;
    private token;
    constructor(options: GistProviderOptions);
    /** 建立会话：预取 token。 */
    connect(): Promise<void>;
    /** 自检：GET gist 元数据（同时验证 token 有效与 gist 可见）。 */
    test(): Promise<ProviderProbeResult>;
    /** 三态列表：gist 404 = missing；JSON 解不出 / files 不是对象 = corrupt。 */
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    /** 冻结契约入口。 */
    list(prefix: string): Promise<RemoteObjectRef[]>;
    /** 读对象：优先用载荷里的 base64 文本；被截断则回落 raw_url（raw 不带 token）。 */
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
    /**
     * 写对象（整文件替换）。
     *
     * `opts` 在无 `conditional-write` 能力时按 §6.2 **忽略**（不是假装执行）：
     * 真正的并发保护由 `write-guard.ts` 的降级路径（写前核对 + 写后复核）承担。
     */
    write(key: string, body: Uint8Array, opts?: {
        ifMatch?: string;
        ifNoneMatch?: string;
    }): Promise<RemoteObjectRef>;
    /**
     * 删对象（PATCH 里把该文件置 null）。
     *
     * 调用方带 `ifMatch` 时报能力边界：gist 没有对象级版本，静默忽略就等于
     * 「无条件删除」——删除不可逆，不做这种假成功（见报告里的取舍说明）。
     */
    remove(key: string, opts?: {
        ifMatch?: string;
    }): Promise<void>;
    /** 无对象级版本：如实返回 undefined（不拿 gist 的 updated_at 冒充）。 */
    getVersion(key: string): Promise<string | undefined>;
    /** 端到端复核（R-02）：hash 对存储字节算。 */
    checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
    /** gist 元数据 URL。 */
    private gistUrl;
    /** 认证头（Bearer，与 v1 同口径）。 */
    private authHeaders;
    /** 载入 gist 载荷（列表与读取共用一次往返）。 */
    private loadPayload;
    /** 取文件文本：载荷内即可用；truncated 或 content 缺失 → raw_url（不带 token）。 */
    private readFileText;
    /** 逻辑 key → gist 文件名（可逆百分号编码）。 */
    private toFileName;
    /** gist 文件名 → 逻辑 key；不属于本前缀的返回 undefined。 */
    private toLogicalKey;
}
