import type { ConfigAdapter, HostContext, RollbackReport, Snapshot, SnapshotStore } from './types.ts';
/** 写侧登记：本次写入将创建这些目录（顺序无关；只会被回滚消费，不会被任何人清空式删除） */
export declare function noteCreatedDirs(dirs: readonly string[]): void;
/** 测试专用：清空登记表（生产路径不需要 —— 回滚会消费掉命中的那些） */
export declare function resetCreatedDirNotes(): void;
/** 当前登记表（只读快照；诊断/测试用） */
export declare function createdDirNotes(): readonly string[];
export interface RollbackOptions {
    ctx: HostContext;
    snapshot: Snapshot;
    store?: SnapshotStore;
    adapters?: ConfigAdapter[];
    /** 回滚 WAL（Phase 3）：每补偿完一条 entry 调用，供 Coordinator 记录 rollback.entryDone；
     *   crash during rollback 后 reconcile 从 WAL 判定已补偿/未补偿，避免盲目从头重做。 */
    entryDone?: (entryIndex: number) => Promise<void>;
}
/** 回滚：逆序补偿全部条目；返回诚实报告（full / partial） */
export declare function rollback(opts: RollbackOptions): Promise<RollbackReport>;
