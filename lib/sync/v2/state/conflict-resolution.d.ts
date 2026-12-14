/**
 * Sync 2.0 冲突三段式裁决模块（BUG-11）。
 *
 * 三段式硬约束：
 * 1. `list()` / `preview` 产出确定性 `planId`（覆盖 `path` + `reason` + 三侧 hash）；
 * 2. `resolve({ path, choice, planId })` 必须在写门内重读 `conflictStore`、重算 `planId` 并比对；
 *    盘面变化即抛 `conflict-plan-changed`（路由翻 HTTP 409），绝不把旧确认套到新盘面；
 * 3. `use-remote` 经 `restoreVersion(path, remoteHash, { current: localHash })` 带前置条件写盘，
 *    `delete` 经 `removeLocalObject(path, localHash)` 带前置条件删除，
 *    `keep-local` 校验本机侧存在后解除冲突标记（下一轮 push 即可同步本机版本）。
 */
import type { ContentHash, ObjectPath } from '../contracts.ts';
import type { SyncV2ConflictResolutionChoice, SyncV2ConflictResolveResult, SyncV2ConflictSummary, SyncV2RestoreResult } from '../view-types.ts';
import type { StoredConflictRecord, SyncV2ConflictStore } from './conflict-store.ts';
export type SyncV2ConflictResolveErrorCode = 'conflict-plan-changed' | 'conflict-choice-invalid' | 'conflict-resolve-unavailable';
export declare class SyncV2ConflictResolveError extends Error {
    readonly code: SyncV2ConflictResolveErrorCode;
    constructor(code: SyncV2ConflictResolveErrorCode, detail: string, options?: {
        cause?: unknown;
    });
}
export interface SyncV2ConflictResolverDeps {
    readonly conflictStore: SyncV2ConflictStore;
    readonly restoreVersion?: (path: ObjectPath, hash: ContentHash, expected?: {
        readonly current: ContentHash | null;
    }) => Promise<SyncV2RestoreResult>;
    readonly removeLocalObject?: (path: ObjectPath, expectedHash: ContentHash) => Promise<void>;
    readonly now?: () => number;
}
export interface SyncV2ConflictResolver {
    list(): Promise<readonly SyncV2ConflictSummary[]>;
    resolve(input: {
        readonly path: ObjectPath;
        readonly choice: SyncV2ConflictResolutionChoice;
        readonly planId: string;
    }): Promise<SyncV2ConflictResolveResult>;
}
export declare function planIdOfStoredConflict(record: StoredConflictRecord): string;
export declare function createSyncV2ConflictResolver(deps: SyncV2ConflictResolverDeps): SyncV2ConflictResolver;
