import { PersistentTaskQueue } from '../state/task-queue.ts';
import type { MutationLockSource } from '../state/state-lock.ts';
export type { MutationLockSource };
/** 首开回收在环境锁里登记的操作名（锁占用提示与诊断都按它显示）。 */
export declare const SYNC_V2_QUEUE_RECOVER_OP = "sync-v2-queue-recover";
/** 队列写操作在环境锁里登记的操作名（BUG-20）。 */
export declare const SYNC_V2_QUEUE_WRITE_OP = "sync-v2-queue-write";
export interface SyncV2QueueOptions {
    /** 首开回收与写操作用的跨进程锁端口；缺省 = 无锁环境。 */
    readonly mutationLock?: MutationLockSource;
}
export declare function getSyncV2Queue(syncDir: string, options?: SyncV2QueueOptions): PersistentTaskQueue;
