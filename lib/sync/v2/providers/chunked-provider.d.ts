import type { ContentHash, SyncProvider } from '../contracts.ts';
import type { DetailedListing } from './listing.ts';
/** 默认分块大小：16 MiB（远低于 64 MiB 单对象上限，兼顾请求数与内存峰值）。 */
export declare const SYNC_V2_CHUNK_SIZE_BYTES: number;
/** 分块命名空间根（按密钥域隔离的前缀都挂在它下面）。 */
export declare const SYNC_V2_CHUNKS_PREFIX = "chunks/";
/**
 * 分块对象的逻辑体积上限：超过就拒绝，绝不去分配一个等于远端声明的巨型缓冲。
 *
 * 必须显著大于 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB）—— 分块存在的理由就是突破单对象上限。
 */
export declare const SYNC_V2_MAX_CHUNKED_OBJECT_BYTES: number;
export declare const CHUNKED_POINTER_SCHEMA: 'dcm-sync-chunked-object';
export declare const CHUNKED_POINTER_VERSION: 1;
export interface ChunkDescriptor {
    readonly key: string;
    readonly hash: ContentHash;
    readonly size: number;
}
export interface ChunkedObjectPointer {
    readonly schema: typeof CHUNKED_POINTER_SCHEMA;
    readonly schemaVersion: typeof CHUNKED_POINTER_VERSION;
    readonly totalSize: number;
    readonly totalHash: ContentHash;
    readonly chunkSize: number;
    readonly chunks: readonly ChunkDescriptor[];
}
export interface ChunkedProviderOptions {
    /** 单块字节上限；缺省 16 MiB。 */
    readonly chunkSizeBytes?: number;
    /** 分块命名空间根；缺省 `chunks/`。按域隔离的段挂在它下面。 */
    readonly chunksPrefix?: string;
    /** 密钥域（档案/通道身份）；缺省 `default`。同域才可能命中同一批块键。 */
    readonly keyDomain?: {
        readonly id: string;
    };
    /** 逻辑对象体积上限；缺省 `SYNC_V2_MAX_CHUNKED_OBJECT_BYTES`。 */
    readonly maxObjectBytes?: number;
}
/** 分块层额外暴露的命名空间事实（供调用点过滤 `chunks/*` 与断言隔离）。 */
export interface ChunkedNamespace {
    /** 命名空间根，如 `chunks/`。 */
    readonly chunksPrefix: string;
    /** 本密钥域实际写入前缀，如 `chunks/profile-a/`（永远以 `chunksPrefix` 开头）。 */
    readonly chunkKeyPrefix: string;
}
/** 识别字节是否为分块指针对象（快速路径：仅当以 `{` 开头且体积 ≤ 2 MiB 时尝试解析）。 */
export declare function detectChunkedPointer(bytes: Uint8Array): ChunkedObjectPointer | null;
/** 汇总所有活跃分块指针引用的 chunk key，供 GC 安全过滤（守住 R-09）。 */
export declare function collectReferencedChunkKeys(pointers: readonly ChunkedObjectPointer[]): Set<string>;
export interface ChunkedPointerLimits {
    /** 本密钥域的写入前缀；块名必须落在它里面（跨域即拒）。 */
    readonly chunkKeyPrefix: string;
    readonly maxObjectBytes: number;
}
/**
 * 校验分块指针的结构、上限与块名边界；任一不合法即 fail-closed（`chunk-pointer-invalid`）。
 *
 * 指针来自远端，是**不可信输入**：声明 8 EiB 的 `totalSize` 能让读路径 OOM，
 * 塞一个 `../manifest.json` 或别家档案的 `chunk.key` 能把任意对象当块读。
 */
export declare function assertValidChunkedPointer(pointer: ChunkedObjectPointer, limits: ChunkedPointerLimits): void;
/**
 * 为任意 `SyncProvider` 透明叠加分块存储能力。
 *
 * 列表只给物理域摘要（同 `wrapEncryptedProvider`）：分块对象的通道摘要算的是指针 JSON，
 * 不是逻辑对象身份，所以 `hash`/`size` 留空、摘要走 `physicalHash`。
 */
export declare function wrapChunkedProvider(inner: SyncProvider, options?: ChunkedProviderOptions): SyncProvider & DetailedListing & ChunkedNamespace;
