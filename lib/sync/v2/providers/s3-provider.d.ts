/**
 * S3 兼容 provider（AWS S3 / 阿里云 OSS / 腾讯云 COS / MinIO / 七牛）。
 *
 * 与 v1 的关系：`src/sync/s3/s3-transport.ts` 是**快照级**（整包 + 索引对象），
 * 但它的三块底座是可复用的真实实现，本文件直接组合而不是重写协议栈：
 *   - `s3-providers.ts`：`resolveS3Target`（校验 + 变体默认 + 端点归一）、`objectUrl`、
 *     `canonicalObjectPath`（OSS4 的 CanonicalURI 恒含 bucket，issue #109）；
 *   - `sigv4.ts`：`signRequest`（SigV4 / OSS4 双方言）；
 *   - `transport.ts`：错误分类与超时口径。
 *
 * 能力口径（R-06 的关键点）：
 *   - `conditional-write` **只在变体支持 etag 语义时声明**（`conditionalWrite === 'etag'`）；
 *   - OSS 是 `forbid-overwrite`：`x-oss-forbid-overwrite` 只能表达「不许覆盖已存在对象」
 *     （等价 `If-None-Match: *`），表达不了「必须匹配某个版本」⇒ **不声明** conditional-write，
 *     由 `write-guard.ts` 走「单写者 + 版本复核」降级，绝不在这里假装保护了并发。
 */
import type { ContentHash, IntegrityVerdict, ProviderKind, ProviderProbeResult, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { S3CompatProvider } from '../../sync-config.ts';
import type { SigV4DialectId } from '../../s3/sigv4.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
/** 凭据读取口（缺省值由调用方从 DSH 凭据槽填入）。 */
export interface S3Credentials {
    getSecretAccessKey(): Promise<string>;
}
/** 构造选项。 */
export interface S3ProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
    /** 变体：s3 / oss / cos / minio / kodo */
    provider: S3CompatProvider;
    bucket: string;
    endpoint?: string;
    region?: string;
    prefix?: string;
    pathStyle?: boolean;
    /** 覆盖方言（自建网关用 AWS SigV4 对接 OSS 兼容层时有用） */
    dialectId?: SigV4DialectId;
    accessKeyId: string;
    credentials: S3Credentials;
    /** 签名时刻注入（测试用；缺省当前时间） */
    now?: () => Date;
    id?: string;
}
/** S3 兼容 provider。 */
export declare class S3Provider extends BaseHttpProvider implements SyncProvider, DetailedListing {
    readonly kind: ProviderKind;
    private readonly target;
    private readonly accessKeyId;
    private readonly credentials;
    private readonly now;
    private secret;
    constructor(options: S3ProviderOptions);
    /** 变体是否支持对象级 etag 条件写（对外暴露给协调层做提示，不改变能力集）。 */
    get supportsConditionalWrite(): boolean;
    /** 建立会话：预取 secret（只读一次，之后请求复用）。 */
    connect(): Promise<void>;
    /** 连通性自检：列 1 个键（能同时验证签名与 ListBucket 权限）。 */
    test(): Promise<ProviderProbeResult>;
    /** 三态列表（分页走 continuation-token，超过上限报错不截断）。 */
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    /** 冻结契约入口。 */
    list(prefix: string): Promise<RemoteObjectRef[]>;
    /** 读对象。 */
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
    /**
     * 写对象。
     *
     * etag 方言 → `if-match` / `if-none-match`；forbid-overwrite 方言只能表达后者，
     * 收到 `ifMatch` 必须报能力边界（否则就是无条件覆盖 = R-06 的假成功）。
     */
    write(key: string, body: Uint8Array, opts?: {
        ifMatch?: string;
        ifNoneMatch?: string;
    }): Promise<RemoteObjectRef>;
    /** 删对象；404 幂等。`ifMatch` 只在 etag 方言下真实执行，否则报能力边界。 */
    remove(key: string, opts?: {
        ifMatch?: string;
    }): Promise<void>;
    /** 版本 = ETag（裸值）；无 ETag / 404 → undefined。 */
    getVersion(key: string): Promise<string | undefined>;
    /** 端到端复核（R-02）：hash 对存储字节算，密文同样适用。 */
    checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
    /** 逻辑 key → 桶内对象键（叠加配置的前缀）。 */
    private toObjectKey;
    /** 桶内对象键 → 逻辑 key；不在本前缀下的键不属于本 provider。 */
    private toLogicalKey;
    /** 构造 ListObjectsV2 URL（query 顺序固定，签名与请求用同一个字符串）。 */
    private buildListUrl;
    /** 条件头：etag 方言全支持；forbid-overwrite 只支持「必须不存在」。 */
    private conditionalHeaders;
    /** 签名 + 发送；网络错误归一（超时 → timeout，其余按文本分类）。 */
    private send;
}
