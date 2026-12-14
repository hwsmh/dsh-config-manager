import type { ContentHash, RemoteObjectRef, SnapshotCipher, SyncProvider } from '../contracts.ts';
import type { DetailedListing } from '../providers/listing.ts';
/** 栈里的加密层参数：cipher 只进不出，`keyId` 进 AAD / 密封描述。 */
export interface ProviderStackEncryption {
    readonly cipher: SnapshotCipher;
    readonly keyId: string;
}
export interface ProviderStackChunking {
    readonly chunkSizeBytes?: number;
    /** 密钥域 id；缺省由 `defaultChunkKeyDomainId()` 从通道身份 + 观测前缀派生。 */
    readonly keyDomainId?: string;
}
export interface ProviderStackOptions {
    /** 观测前缀（参与默认密钥域派生，避免同一通道的不同前缀共用块键）。 */
    readonly objectsPrefix?: string;
    /** 通道加密参数；缺省 = 明文通道（不叠加密层）。 */
    readonly encryption?: ProviderStackEncryption;
    /** 分块层：`false`/缺省 = 不分块；`true` = 按默认参数分块；对象 = 带参分块。 */
    readonly chunking?: ProviderStackChunking | boolean;
}
export interface ComposedProviderStack {
    /** 装配好的 provider（含三态列表能力）。 */
    readonly provider: SyncProvider & DetailedListing;
    readonly encrypted: boolean;
    readonly chunked: boolean;
    /** 分块命名空间根（`chunks/`）。 */
    readonly chunksPrefix: string;
    /** 本密钥域实际写入前缀；未分块时为 `null`。 */
    readonly chunkKeyPrefix: string | null;
    /** 生效的密钥域 id（显式给出或从通道身份派生）。 */
    readonly keyDomainId: string;
    /** 对象身份（明文域摘要）= `read()` 返回字节的摘要；解不开则显式抛。 */
    logicalHashOf(ref: RemoteObjectRef): Promise<ContentHash>;
    /** 读逻辑明文并同时给出同域摘要，供 remoteReader / observer 一次拿全。 */
    readLogical(ref: RemoteObjectRef): Promise<{
        readonly bytes: Uint8Array;
        readonly hash: ContentHash;
    }>;
}
/**
 * 默认密钥域：由通道身份（`provider.id`）与观测前缀派生。
 *
 * 同一通道同一前缀必须稳定（否则每次重算都写到新命名空间、旧块全成孤儿），
 * 不同通道或不同前缀必须不同（否则两个档案会覆盖同一批块 —— BUG-14 的跨配置覆盖）。
 */
export declare function defaultChunkKeyDomainId(provider: Pick<SyncProvider, 'id'>, objectsPrefix: string): string;
/**
 * 装配包装栈 —— **唯一**决定层序与 chunk 命名空间的地方。
 *
 * 两个调用点（`makeSyncV2Runtime` 造执行器用的 provider、`createHostRemoteReader` 造远端读源，
 * 以及观测器）都应改成调它，而不是各自 `wrapEncryptedProvider` / `wrapChunkedProvider`。
 */
export declare function composeProviderStack(inner: SyncProvider, options?: ProviderStackOptions): ComposedProviderStack;
