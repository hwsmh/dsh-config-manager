import type { SyncState } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { SectionId } from '../schema/types.ts';
import type { ImportIneffectiveItem } from '../core/types.ts';
/** 落盘依赖（与 SyncEngine 的 stateDir / fsx / msg 同源，与 `PendingMergeDeps` 同形状）。 */
export interface UnlandedDeps {
    stateDir: string;
    fsx: SnapshotFs;
    msg: MsgFunc;
}
/**
 * 归一化 unlanded 清单：只留非空字符串、去重、排序。
 *
 * 排序不是为了好看：state 文件是人工可读的（真机排障直接看 sync-state.json），
 * 且测试与台账要靠稳定顺序比对。形状不符（损坏/被篡改）一律当空集 —— 诊断字段绝不抛错。
 */
/**
 * 归一化 unlanded 清单（SYNC-BUSY-04：实现搬到同层的 `baseline/unlanded-shape.ts`，此处 re-export）。
 *
 * 为什么要拆：本文件值导入 `state-writes.ts`（→ `atomic-write.ts`），而判定层与客户端只需要
 * 「归一化一份清单」。留在本文件会让那条只读路径把整条写盘链拖进浏览器包。
 */
export { normalizeUnlandedSections } from './baseline/unlanded-shape.ts';
/** 从状态对象取 unlanded 集合（缺字段 = 空集：老 `sync-state.json` 读回 `undefined`，视同没有任何扣留）。 */
export declare function unlandedSetOf(state: Pick<SyncState, 'unlandedSections'> | undefined): ReadonlySet<SectionId>;
/**
 * 本轮「没落地」的分区 = 未生效项自己带的分区 id（去重排序）。
 *
 * 只读 `sectionId`；缺 `sectionId` 的项**不猜**（不按 `adapter` / `itemId` 前缀派生），
 * 但也不丢——它们由 `hasUnattributedIneffective` 单独报出来，让调用方走「宁可多扣」的那一侧。
 */
export declare function ineffectiveSectionsOf(items: readonly ImportIneffectiveItem[] | undefined): SectionId[];
/**
 * 是否存在**无法归属**的未生效项（缺 `sectionId`）。
 *
 * 真机数据里 `sectionId` 恒有（analyzer 按执行中的适配器 id 填），但类型上是可选字段，
 * 老包/老代码可能没有。这时「哪一块没落地」不可证 —— 按 D-4 的「宁可多 hold」处理，
 * 由 `nextUnlandedSections` 把本轮**应用过的全部分区**记进 unlanded（一轮保守扣留，
 * 下一轮干净落地即自动解除），而不是猜一个分区或干脆放行。
 */
export declare function hasUnattributedIneffective(items: readonly ImportIneffectiveItem[] | undefined): boolean;
/**
 * 下一轮的 unlanded 清单 = （上一轮 ∪ 本轮未生效）− 本轮**干净落地**的分区。
 *
 * - 「干净落地」= 本轮应用了 ∧ 本轮没有它的未生效项。只按「应用了」清除会把未生效项一起清掉
 *   （重新合并通常仍带上旧值 → 下一轮立刻推不完整状态，等于本票没修）；
 * - 本轮没应用到的分区（不在 `applied` 里）一律保留：没碰过就证不了它现在是完整的；
 * - 无法归属的未生效项 ⇒ 本轮应用过的全部分区都算没落地（保守侧，见上）。
 */
export declare function nextUnlandedSections(prev: readonly SectionId[] | undefined, applied: readonly SectionId[], ineffective: readonly ImportIneffectiveItem[] | undefined): SectionId[];
/**
 * 本轮真正可以推进基线的分区 = 应用过的 − unlanded。
 *
 * 基线若把没落地的分区也「推进」到本机现状，下一轮合并就再也看不到「远端与我不同」这个事实
 * （基线成了错误起点）—— 于是不完整状态永久化。宁可多 hold：这些分区保持上一轮的基线，
 * 下一轮重新合并收敛（D-4⑥）。
 */
export declare function landedAfterUnlanded(applied: readonly SectionId[], unlanded: readonly SectionId[]): SectionId[];
/**
 * 把本轮的应用结论落成 `unlandedSections`，返回**落盘后的** unlanded 清单。
 *
 * 只在内容变化时写盘（每轮同步都写一次 state 会让 `lastSyncAt` 之外的字段反复落盘，并放大
 * 并发两轮互相覆盖的窗口）。空集 = 删除该字段：state 文件里不留 `"unlandedSections": []`，
 * 老读侧（不认识该字段）看到的形状与从未写过时一致。
 *
 * **写盘只有一条路径**（R-1 / A-3 同族）：走 `state-writes.ts` 的 `updateSyncStateKeys` ——
 * 进程内串行链 + **写前重读** + 只覆盖 `applyingSections` / `unlandedSections` 这两个键。
 * 旧实现是「load 一份 → 改 → 整份 save」，结算期间别的写者刚落盘的 `pendingMerge` /
 * `sections` / `lastSyncAt` 会被整份覆盖掉（对抗实测 PROBE-B-3-REMEDY 的同一类伤）。
 * 纯计算仍留在 `nextUnlandedSections`，这里只负责读改写。
 */
export declare function recordUnlandedAfterApply(deps: UnlandedDeps, opts: {
    applied: readonly SectionId[];
    ineffective?: readonly ImportIneffectiveItem[] | undefined;
}): Promise<SectionId[]>;
