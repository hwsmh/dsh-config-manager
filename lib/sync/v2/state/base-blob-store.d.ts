import type { ContentHash, SnapshotCipher } from '../contracts.ts';
export declare const BASE_BLOBS_DIR_NAME: 'base-blobs';
export type SyncV2BaseBlobErrorCode = 'invalid-hash' | 'base-blob-corrupt';
export declare class SyncV2BaseBlobStoreError extends Error {
    readonly code: SyncV2BaseBlobErrorCode;
    constructor(code: SyncV2BaseBlobErrorCode, detail: string, options?: {
        cause?: unknown;
    });
}
export interface SyncV2BaseBlobEncryption {
    readonly cipher: SnapshotCipher;
    readonly keyId: string;
}
export interface SyncV2BaseBlobStoreOptions {
    /** 同步根目录；祖先仓落在 `<syncDir>/v2/base-blobs/`。 */
    readonly syncDir: string;
    /** 加密通道必传：祖先副本只落密文（`<hex>.sealed`），读回时解密并校验明文 sha256。 */
    readonly encryption?: SyncV2BaseBlobEncryption;
    readonly now?: () => number;
}
export interface SyncV2BaseBlobStore {
    /** 写入祖先字节并返回其 `sha256:<64-hex>`（幂等：同 hash 已存在则不重写）。 */
    put(bytes: Uint8Array, expectedHash?: ContentHash): Promise<ContentHash>;
    /** 按明文 hash 读回祖先字节并校验 sha256；不存在返回 `null`，损坏抛 `base-blob-corrupt`。 */
    get(hash: ContentHash): Promise<Uint8Array | null>;
    /** 检查该 hash 的祖先副本是否存在。 */
    has(hash: ContentHash): Promise<boolean>;
    /** 清理不在 `keepHashes` 且超过保护窗口的陈旧祖先副本，返回删除条数。 */
    prune(keepHashes: ReadonlySet<ContentHash>, options?: {
        readonly minAgeMs?: number;
    }): Promise<number>;
}
export declare function createSyncV2BaseBlobStore(options: SyncV2BaseBlobStoreOptions): SyncV2BaseBlobStore;
