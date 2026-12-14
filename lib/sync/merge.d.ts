/**
 * m-sync-flow：三方合并引擎（纯函数）。
 *
 * 输入：local / remote / ancestor 各分区的 SectionData + 分区 hash。
 * 输出：MergePlan（纯数据，不含副作用），由上层（SyncEngine.merge / previewMerge）交给 UI 决策。
 *
 * 每分区的决策链（顺序即优先级，与 git 的三方合并口径一致）：
 *   1. localHash == remoteHash    → skip（无变化，绝不产生多余写入）
 *   2. 仅一侧存在该分区           → 单边存在：不构成删除语义（见 §边界），按变化与否取舍
 *   3. ancestor 缺失              → conflict(reason='no-ancestor')：拒绝猜测共同祖先
 *   4. localHash == ancestorHash  → useRemote（仅远端改）
 *   5. remoteHash == ancestorHash → keepLocal（仅本地改）
 *   6. 双侧相对祖先都改           → 精细合并：
 *        - JSON 分区：递归对象合并（mergeJsonValues），冲突路径精确到叶子（'namespaces.general.value.theme'）
 *        - 分区专属钩子（GRANULAR_MERGES，当前 = workspaces）：按记录 id 做并集（sessionIds 取并集、
 *          其它字段逐键三方取舍），见 workspace-merge.ts —— 通用 JSON 合并对数组只会判冲突
 *        - FilesSection：逐 relativePath 合并，两侧都改的文本文件再走行级三方合并（mergeBytesThreeWay）
 *        - 无残留冲突 → decision='merge'（merged + autoMerged 计数）
 *        - 有残留冲突 → decision='conflict'（merged 为 undefined：绝不把半成品当结果）
 *
 * 安全约束（改这里前先读）：
 *  - 数组**绝不**按索引合并：双侧都改且不逐字相等 → 冲突（reason='array'）。语义不明的合并比冲突更危险。
 *  - 二进制 / 超大文件不做文本合并（mergeBytesThreeWay 会如实拒绝）→ 保留冲突交用户裁决。
 *  - 绝不静默丢弃任一侧的未知字段 / 插件配置 / 用户数据：递归合并只对「双侧都改同一处」报冲突，
 *    单侧新增/修改的键一律保留。
 *  - ancestor 缺失时退化为两方：差异一律整分区 conflict（拒绝猜测共同祖先）。
 *
 * 边界（有意如此，勿“修复”）：分区在某侧**缺失**不等于「该侧删了这个分区」—— 同步只搬本轮
 * 勾选的分区，可选分区（sessions/mcp）未勾选时为缺失。因此分区级缺失不判删除冲突；
 * 文件级（FilesSection 内的 relativePath）才是真正的删除语义，那里按 modify/delete 判冲突。
 */
import type { SectionData, SectionId } from '../schema/types.ts';
import type { MergePlan } from './merge-types.ts';
export type { MergeDecision, MergeConflictReason, MergeConflict, MergeSectionResult, MergePlan, MergePlanReport } from './merge-types.ts';
import type { GranularMergeHooks } from './workspace-merge.ts';
/**
 * FilesSection 精细合并的可选项。
 */
export interface GranularFilesMergeOptions {
    /**
     * 禁止三方合并（内容寻址分区 attachments 用，计划 D6）：同一 relativePath 的两份不同字节
     * **直接判冲突**，绝不调 `mergeBytesThreeWay`。
     *
     * 为什么不是「先尝试合并、失败再冲突」：attachments 的 relativePath 里嵌着 sha256，同一路径
     * 出现**两份不同字节**本身就说明其中一份已损坏（或有人在远端手改过）。行级三方合并只会把
     * 「损坏」缝合成一份看起来正常的新字节，而附件是不可重建的原始素材（图片/PDF/录音），
     * 静默缝合比硬失败危险得多。故为真时连尝试都不做，`autoMergeAttempted` 如实报 false。
     */
    noThreeWay?: boolean;
}
/** 主入口：三方合并。纯函数，无副作用。 */
export declare function merge(local: Partial<Record<SectionId, SectionData>>, remote: Partial<Record<SectionId, SectionData>>, ancestor?: Partial<Record<SectionId, SectionData>>, hooks?: GranularMergeHooks): MergePlan;
