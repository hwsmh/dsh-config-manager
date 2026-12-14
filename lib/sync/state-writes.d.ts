import type { PendingMerge, SectionHashes, SyncSectionState, SyncState } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { SectionId } from '../schema/types.ts';
/** 只碰状态文件的依赖（与 `apply-accounting.ts` 的 `StateStoreDeps` 同形）。 */
export interface StateWriteDeps {
    stateDir: string;
    fsx: SnapshotFs;
    msg: MsgFunc;
}
/**
 * 基线 hash 表的**条目级增量**：只 upsert 点名的分区键，未点名的键由链内 `latest.sections` 带走。
 *
 * 这不是 `SyncState['sections']` 的别名，故意的：类型上不给「整份表替换」的形状，
 * 调用方就不可能把手里那份陈旧快照写回去（要抹掉别人的分区键，只能显式点出那些键）。
 */
export type SectionEntryPatch = Readonly<Partial<Record<SectionId, SyncSectionState>>>;
/**
 * 定向更新**只允许**改这些键；其余键（schemaVersion / deviceId / deviceName）由重读结果原样带走。
 *
 * 键集 = 「三个曾经盲写的写者实际需要写的全部字段」的并集，逐键标注谁在写：
 * 每一行都对应至少一处真实写入，不放任何当前没人写的键（`deviceId` / `deviceName` 归
 * `resolveDeviceIdentity`，本文件不收 —— 收进来就等于允许两条写者抢同一字段）。
 */
export interface MutableStateKeys {
    /** `apply-accounting.ts`：`markApplyingSections` / `clearApplyingSections` / `convergeApplyingResidue` */
    applyingSections?: SectionId[] | undefined;
    /** `unlanded.ts`：`recordUnlandedAfterApply`；`apply-accounting.ts`：`convergeApplyingResidue` 的未落地侧 */
    unlandedSections?: SectionId[] | undefined;
    /**
     * issue #178：`apply-accounting.ts` 的 `nextUnlandedRounds`（本轮仍未落地 ⇒ +1、干净落地 ⇒
     * `undefined` 删键）。**只此一个写者** —— 轮数是「连续未落地」的唯一证据，多一个写者就会
     * 出现两条互相覆盖的计数。
     */
    unlandedRounds?: Partial<Record<SectionId, number>> | undefined;
    /** `pending-merge.ts`：`writeMergeBaseline` / `recordPendingMerge`（undefined = 清空）；`baseline-record.ts` 的 `opts.pendingMerge` */
    pendingMerge?: PendingMerge | undefined;
    /** `baseline-record.ts`（本轮分区的基线 hash）/ `baseline-heal.ts`（被收养快照自带的 hash）—— 条目级增量 */
    sections?: SectionEntryPatch;
    /** `pending-merge.ts` 的 `advanceRemoteId`；`baseline-record.ts` 每次记基线 */
    lastSyncAt?: string;
    /** `pending-merge.ts` 的 `advanceRemoteId`；`baseline-record.ts`；`baseline-heal.ts`（收养孤儿头） */
    lastSnapshotId?: string;
    /** `baseline-record.ts`（无本地副本时写 `''`）/ `baseline-heal.ts`（本机真有该副本才指过去） */
    ancestorId?: string;
    /** `baseline-record.ts` / `baseline-heal.ts`：通道身份 */
    transport?: {
        type: string;
        ref: string;
    };
    /** `baseline-record.ts`（G-44 远端观测，指针变了却拿不到观测 ⇒ 删除）/ `baseline-heal.ts`（被收养快照自身观测） */
    lastRemoteSections?: SectionHashes | undefined;
    /** P1-5：`baseline-record.ts` 只在调用方明确提供时覆盖 */
    sessionUnits?: string[];
    /** P1-5：`baseline-record.ts` 只在调用方明确提供时覆盖 */
    deletedSessions?: string[];
}
/** 把一次 state 写排进进程内串行链，返回这一次自己的结果。 */
export declare function serializeStateWrite<T>(task: () => Promise<T>): Promise<T>;
/**
 * 读最新盘面 → `mutate` 只回传允许改的键 → 写回整份。
 *
 * 返回写回后的状态；写盘失败**照常抛错**（降级成 warning 是调用方的决定 —— 见
 * `convergeApplyingResidue` 的 A-5 分支，那里必须保住「结构化返回」）。
 * `undefined` = 删键（仅 `DELETABLE_KEYS`）：`saveSyncState` 的 `withoutEmptyLists` 再把空数组
 * 当空集省略，盘上一种形状。
 */
export declare function updateSyncStateKeys(deps: StateWriteDeps, mutate: (latest: SyncState) => Promise<MutableStateKeys> | MutableStateKeys): Promise<SyncState>;
