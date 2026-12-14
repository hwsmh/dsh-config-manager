import type { ConfigAdapter } from '../../../core/types.ts';
import type { SyncConfig } from '../../sync-config.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import type { ContentHash, ObjectPath, SnapshotCipher, SyncProvider } from '../contracts.ts';
import type { SyncV2DiffSource } from './port.ts';
import type { LocalScanResult } from './scan.ts';
/** 凭据端口的最小面（宿主 `CredentialProvider` 的结构子集）。 */
export interface HostCredentialPort {
    resolve(ref: string): Promise<{
        value?: unknown;
    } | undefined>;
}
export interface SyncV2HostDiffOptions {
    readonly syncDir: string;
    /** 兼容旧调用：本工厂不再直接用 adapters（扫描器由调用方构造后传 scanLocal）。 */
    readonly adapters?: readonly ConfigAdapter<unknown>[];
    readonly credentials: HostCredentialPort;
    /** 本机扫描器（必须由宿主用 v1 适配器面构造，见文件头）。缺省 ⇒ 返回 undefined。 */
    readonly scanLocal?: (groupId: string | null) => Promise<LocalScanResult>;
    /** git 通道的工作副本（v1 GitTransport 管理）；缺省时 git 通道报 `provider-unavailable`。 */
    readonly gitWorkdir?: string;
    /** 测试注入：配置读取 / provider 构造。 */
    readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
    readonly providerFactory?: (spec: ProviderSpec) => SyncProvider;
}
/**
 * 为 WebDAV 派生 v2 隔离基地址：在原有路径下追加 `/v2`（幂等），
 * 避免与 v1 的 `<base>/dsh-config-manager/` 快照/索引混写同一目录。
 */
export declare function deriveWebDavV2BaseUrl(rawUrl: string): string;
/**
 * 为 S3 派生 v2 隔离前缀：在原有 prefix 下追加 `/v2`（幂等），
 * 避免 v2 对象列表扫出 v1 快照 JSON 或干扰 v1 `index.json`。
 */
export declare function deriveS3V2Prefix(rawPrefix?: string): string;
/** 通道是否加密：只看该通道加密密码槽位是否有值（同时供 runtime.ts 复用）。 */
export declare function isHostChannelEncrypted(options: {
    readonly syncDir: string;
    readonly credentials: HostCredentialPort;
    readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
}): Promise<boolean>;
/**
 * 解析当前通道的加密密码并构造内存态 `SnapshotCipher`（Phase 2）。
 * 密码仅在内存派生 AES-256 密钥，绝不落盘或进错误 detail。
 */
export declare function resolveHostChannelCipher(options: {
    readonly syncDir: string;
    readonly credentials: HostCredentialPort;
    readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
}): Promise<{
    readonly cipher: SnapshotCipher;
    readonly keyId: string;
} | null>;
/**
 * 通道配置 → provider spec（供运行时工厂 `runtime.ts` 复用同一套构造口径）。
 *
 * 未配置通道 ⇒ `null`（缺省即缺失，不猜默认通道）。凭据只在这里解析、只以 getter 形式
 * 交给 provider —— 值不落任何持久结构。
 */
export declare function resolveHostProviderSpec(options: SyncV2HostDiffOptions): Promise<ProviderSpec | null>;
/** 远端对象读源（供单对象恢复作为本机快照之后的第二字节来源）。 */
export interface HostRemoteObjectReader {
    hasObject(path: ObjectPath, hash: ContentHash): Promise<boolean>;
    readObjectBytes(path: ObjectPath, hash: ContentHash): Promise<Uint8Array | null>;
}
export interface HostRemoteReaderOptions {
    readonly syncDir: string;
    readonly credentials: HostCredentialPort;
    readonly gitWorkdir?: string;
    readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
    readonly providerFactory?: (spec: ProviderSpec) => SyncProvider;
}
/**
 * 构造远端对象读源：按配置构造 SyncProvider，经 `provider.list` + `provider.read` 拉取对象字节并强校验 sha256。
 *
 * 未配置通道或加密通道（远端密文不可直接当作明文对象字节）返回 `false`/`null`，绝不把错版本或密文写回本机。
 */
export declare function createHostRemoteReader(options: HostRemoteReaderOptions): HostRemoteObjectReader;
/**
 * 组装差异源。未配置通道 / 缺扫描器 ⇒ `undefined`（缺省即缺失，不抛）。
 */
export declare function makeHostDiffDeps(options: SyncV2HostDiffOptions): Promise<SyncV2DiffSource | undefined>;
/**
 * 同步装配点用的包装：配置文件是异步读的，而 `makeSyncV2Engine` 是同步 API。
 *
 * P1-02：每次 `observe` 重新解析最新通道配置与加密状态（绝不永久缓存 `undefined` 或旧通道），
 * 确保首配通道、切换通道、修改地址或开关加密后立即生效；同一轮的 `observe → preview`
 * 复用本次解析出的差异源，保证两步口径一致。
 */
export declare function createLazyHostDiffSource(options: SyncV2HostDiffOptions): SyncV2DiffSource;
