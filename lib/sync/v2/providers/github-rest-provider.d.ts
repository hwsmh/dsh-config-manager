/**
 * GitHub Contents API provider（WS-C）。
 *
 * 为什么单独一条通道而不是复用 gist：gist 是扁平文件 + 整文件替换，**没有对象级版本**；
 * Contents API 每个文件都有 blob `sha`，天然能当版本令牌（`If-Match` 的等价物），
 * 因此本通道可以**如实**声明 `conditional-write` —— 这正是 R-06 要求的「能保护才声明」。
 *
 * 与 v1 的关系：v1 没有这条通道（v1 只有 git / webdav / s3 / gist 四条）。
 * 这里不是「重写协议栈」，而是 GitHub 官方 REST 契约的薄适配：GET / PUT / DELETE / HEAD
 * 四个动作，全部字段来自 API 文档。之所以能在 v2 内独立实现，理由与证据：
 *   - v1 `GitTransport` 走的是本地 git 二进制 + 工作副本（快照级），无法只读引用出
 *     「单文件 CAS」语义；强行复用会变成「为了一次单文件写去 clone 整个仓库」；
 *   - Contents API 的 sha 即对象级版本，`conditional-write` 因此可诚实声明。
 *
 * 能力口径：list / read / write / delete / conditional-write / object-version。
 */
import type { ContentHash, IntegrityVerdict, ProviderKind, ProviderProbeResult, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
/** GitHub 默认 API 基地址。 */
export declare const GITHUB_DEFAULT_API_BASE_URL = "https://api.github.com";
/** 读取 GitHub token。 */
export interface GitHubRestCredentials {
    getToken(): Promise<string>;
}
/** 构造选项。 */
export interface GitHubRestProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
    owner: string;
    repo: string;
    credentials: GitHubRestCredentials;
    apiBaseUrl?: string;
    /** 对象根目录（仓库内相对路径，缺省 dsh-sync-v2/objects） */
    pathPrefix?: string;
    /** 分支（缺省用仓库默认分支） */
    branch?: string;
    /** 提交信息前缀 */
    commitMessage?: string;
    id?: string;
}
/** GitHub Contents provider。 */
export declare class GitHubRestProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
    readonly kind: ProviderKind;
    private readonly owner;
    private readonly repo;
    private readonly credentials;
    private readonly apiBaseUrl;
    private readonly pathPrefix;
    private readonly branch;
    private readonly commitMessage;
    private token;
    constructor(options: GitHubRestProviderOptions);
    /** 建立会话：预取 token。 */
    connect(): Promise<void>;
    /** 自检：GET 仓库元数据。 */
    test(): Promise<ProviderProbeResult>;
    /**
     * 三态列表。
     *
     * 注意 git 的事实约束：**空目录不存在**。因此 404 在这里无法区分
     * 「目录为空」与「目录不存在」——两者都按 `missing` 报（这是 git 的语义决定的，
     * 不是我们把读不出当不存在）。上层据此走「首次同步」，与真实情况一致。
     */
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    /** 冻结契约入口。 */
    list(prefix: string): Promise<RemoteObjectRef[]>;
    /** 读对象：走 raw media type（>1MB 的文件用 JSON 形态会拿到空 content）。 */
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
    /**
     * 写对象。
     *
     * `ifMatch`（version = blob sha）→ 放进 body 的 `sha` 字段：GitHub 会在 sha 不匹配时
     * 返回 409/422，这就是真正的 CAS；`ifNoneMatch === '*'` → 不带 sha（要求文件不存在）。
     */
    write(key: string, body: Uint8Array, opts?: {
        ifMatch?: string;
        ifNoneMatch?: string;
    }): Promise<RemoteObjectRef>;
    /** 删对象：Content API 必须带 sha（这就是它的条件删）。 */
    remove(key: string, opts?: {
        ifMatch?: string;
    }): Promise<void>;
    /** 版本 = blob sha。 */
    getVersion(key: string): Promise<string | undefined>;
    /** 端到端复核（R-02）。 */
    checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
    /** 读文件元数据（sha/size）；404 → undefined。 */
    private readMeta;
    /** 仓库 URL。 */
    private repoUrl;
    /** contents URL（path 可为空 = 仓库根）。 */
    private contentsUrl;
    /** 逻辑 key → 仓库内文件路径。 */
    private filePathOf;
    /** 逻辑前缀 → 目录路径。 */
    private dirPathOf;
    /** 仓库内路径 → 逻辑 key；不在对象根下返回 undefined。 */
    private toLogicalKey;
    /** 认证头。 */
    private authHeaders;
}
