import type { ContentHash, MergeConflictReason, ObjectPath } from '../contracts.ts';
import type { StateWriteLockGuard } from './state-lock.ts';
export declare const CONFLICTS_FILE_NAME: 'conflicts.json';
export declare const CONFLICTS_SCHEMA: 'dcm-sync-v2-conflicts-v1';
export interface ConflictSideRecord {
    readonly hash: ContentHash | null;
    readonly modifiedAt: string | null;
}
export interface StoredConflictRecord {
    readonly path: ObjectPath;
    readonly reason: MergeConflictReason;
    readonly detectedAt: string;
    readonly ancestor?: ConflictSideRecord;
    readonly local?: ConflictSideRecord;
    readonly remote?: ConflictSideRecord;
}
export declare class SyncV2ConflictStoreError extends Error {
    readonly code: 'conflicts-corrupt';
    constructor(detail: string, options?: {
        cause?: unknown;
    });
}
export interface SyncV2ConflictStoreOptions {
    readonly syncDir: string;
    readonly now?: () => number;
    /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
    readonly writeLock?: StateWriteLockGuard;
}
export interface SyncV2ConflictStore {
    get(path: ObjectPath): Promise<StoredConflictRecord | null>;
    list(): Promise<readonly StoredConflictRecord[]>;
    record(entry: StoredConflictRecord): Promise<void>;
    resolve(path: ObjectPath): Promise<void>;
}
export declare function createSyncV2ConflictStore(options: SyncV2ConflictStoreOptions): SyncV2ConflictStore;
