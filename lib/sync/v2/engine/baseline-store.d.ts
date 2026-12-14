import type { ManifestV2 } from '../contracts.ts';
import type { StateWriteLockGuard } from '../state/state-lock.ts';
/** 文件里的 schema 标记：形状变了就换版本号，读侧按「不认识就是坏」处理。 */
export declare const BASELINE_SCHEMA: 'dcm-sync-baseline-v1';
/** 基线目录（相对 `<syncDir>/v2`）。 */
export declare const BASELINE_DIR: 'baseline';
/** `groupId === null` 时的文件名；与真实 groupId 不冲突（白名单要求首字符是字母或数字）。 */
export declare const DEFAULT_BASELINE_GROUP: 'default';
/** 允许拼进文件名的 groupId：首字符字母/数字，其后字母、数字、`.`、`_`、`-`，最长 64。 */
export declare const BASELINE_GROUP_PATTERN: RegExp;
export type BaselineStoreErrorCode = 'invalid-group-id' | 'baseline-corrupt' | 'baseline-unwritable';
export declare class BaselineStoreError extends Error {
    readonly code: BaselineStoreErrorCode;
    constructor(code: BaselineStoreErrorCode, detail: string, options?: {
        cause?: unknown;
    });
}
export interface StoredBaseline {
    readonly schema: typeof BASELINE_SCHEMA;
    readonly groupId: string;
    readonly savedAt: number;
    readonly manifest: ManifestV2;
}
export interface BaselineStore {
    /** 上次一致的清单；没建过返回 `null`，**读不出就抛**（见文件头第 2 条）。 */
    read(groupId: string | null): Promise<ManifestV2 | null>;
    write(groupId: string | null, manifest: ManifestV2): Promise<void>;
}
export interface BaselineStoreOptions {
    /** 同步根；文件落在 `<syncDir>/v2/baseline/`。 */
    readonly syncDir: string;
    /** 写入时间戳来源（测试注入固定时钟；缺省 `Date.now`）。 */
    readonly now?: () => number;
    /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
    readonly writeLock?: StateWriteLockGuard;
}
/**
 * `groupId` → 文件名主干。非法即抛，绝不返回一个「清洗过」的名字 ——
 * 清洗会让两个不同 group 落到同一个文件（数据串台比报错难查得多）。
 */
export declare function baselineKeyOf(groupId: string | null): string;
export declare function createBaselineStore(options: BaselineStoreOptions): BaselineStore;
