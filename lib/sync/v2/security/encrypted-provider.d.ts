import type { ContentHash, RemoteObjectRef, SealedBlob, SnapshotCipher, SyncProvider } from '../contracts.ts';
import type { DetailedListing } from '../providers/listing.ts';
/** 默认密码派生密钥 id（用于单密码通道的 keyId 标识）。 */
export declare const CHANNEL_PASSWORD_KEY_ID: 'CHANNEL_PASSWORD';
/**
 * 从通道同步密码确定性派生 32 字节 AES-256 密钥（scrypt）。
 * 密钥字节仅在调用方闭包内流转，绝不持久化。
 */
export declare function deriveChannelAesKey(password: string, scopeLabel: string): Uint8Array;
/**
 * 基于同步密码构造 `SnapshotCipher`（带进程内 NonceLedger 防重用）。
 */
export declare function createPasswordSnapshotCipher(password: string, scopeLabel: string, keyId?: string): SnapshotCipher;
/** 将 `SealedBlob` 编码为稳定 UTF-8 字节写往远端。 */
export declare function encodeSealedBlobBytes(blob: SealedBlob): Uint8Array;
/** 加密层额外能力：按需解析对象身份（明文域摘要），供 remoteReader / observer 接线。 */
export interface LogicalHashReader {
    logicalHashOf(ref: RemoteObjectRef): Promise<ContentHash>;
}
/**
 * 为任意 `SyncProvider` 叠加透明的对象级加密层（并声明 `encryption` 能力位）。
 *
 * - `write(key, body, opts)`：加密成 `SealedBlob` 写入底层 provider；`hash` 记密文摘要（R-02），
 *   明文摘要放 `logicalHash`；
 * - `read(ref)`：从底层读回后验证 `SealedBlob` 形状与 AAD 路径并解密；
 * - `list` / `listDetailed`：透传对象清单，但只给物理域摘要（见文件头）；
 * - `checkIntegrity(ref, expected)`：`expected` 是明文域哈希，本层解密后比对。
 */
export declare function wrapEncryptedProvider(inner: SyncProvider, cipher: SnapshotCipher, keyId?: string): SyncProvider & DetailedListing & LogicalHashReader;
