/**
 * Sync 2.0 合并引擎（WS-B）：按分区/文件类型选 handler，按对象路径做三方合并。
 *
 * 分层（为什么这么切）：
 * - **引擎级守卫**（本文件）：只处理"结构性"判定——两侧相同、单侧改动、单侧删除、
 *   祖先缺失。这一层不解析内容、不认识扩展名，所以它的结论对任何格式都成立。
 *   特别是 `delete-vs-modify` 与 `ancestor-missing` 在这里就地定格，**不下发给 handler**：
 *   下发了就必然有某个 handler 想"顺手猜一个"，而那正是 R-07 明确禁止的静默降级。
 * - **handler**（`core/handlers/`）：三侧都在、且都有实质改动时才被调用，负责内容级合并。
 *
 * R-04（叶级裁决不得整区吞掉）在本文件的落点是 `mergeFileSet`：逐路径独立裁决、
 * 独立记冲突；某个文件冲突时**只**把它自己从 `files` 里排除，其余文件照常产出合并结果。
 * 不存在"整区有一个冲突就整区不落盘"的回退路径。
 */
import type { MergeConflictReason, MergeHandler, MergeOutcome, ObjectPath } from '../contracts.ts';
export type { ConflictDetail, MergeConflictBundle } from './handlers/conflict.ts';
export { hashBytes } from './handlers/conflict.ts';
/** 引擎级判定用的 pseudo handler id（handler 未参与时用）。 */
export declare const ENGINE_HANDLER_ID = "engine";
/** 引擎级策略串（都必须是"可解释"的：说明为什么不用合并内容）。 */
export declare const ENGINE_STRATEGY: {
    readonly identical: 'identical: both sides have the same bytes, adopt as-is';
    readonly localOnlyChange: 'local-only-change: remote unchanged, use local';
    readonly remoteOnlyChange: 'remote-only-change: local unchanged, use remote';
    readonly noChange: 'no-change: all three sides are identical';
    readonly oneSidedAdd: 'one-sided-add: only one side added, adopt as-is';
    readonly followDelete: 'follow-delete: one side deleted while the other is unchanged, follow the delete';
};
/** 一次对象合并的结果：谁裁决的 + 裁决本身。 */
export interface MergeObjectResult {
    handlerId: string;
    outcome: MergeOutcome;
}
/** 合并请求。 */
export interface MergeRequest {
    path: ObjectPath;
    base?: Uint8Array;
    local?: Uint8Array;
    remote?: Uint8Array;
    hint?: {
        mime?: string;
    };
}
/**
 * 默认 handler 链：按 priority 降序。
 *
 * 顺序即语义：`.json` 必须先于 `text-3way`（否则字段级冲突会被行级合并糊成"能合"），
 * `unknown-safe` 必须最后（它无条件 claim）。`unmergeable` 不再往下落——
 * "解析失败"是终点结论，不是"换个 handler 再试"。
 */
export declare function createDefaultHandlerChain(): MergeHandler[];
/** 选中第一个能处理该路径的 handler；链为空或无匹配时抛错（不静默跳过文件）。 */
export declare function selectHandler(chain: readonly MergeHandler[], path: ObjectPath, hint?: {
    mime?: string;
}): MergeHandler;
/**
 * 合并单个对象。
 *
 * 守卫顺序是刻意的：先判"两侧相同"（最便宜且永远正确），再判单侧改动，
 * 再判删除，最后才承认"双方都改了"并交给 handler。
 */
export declare function mergeObject(request: MergeRequest, chain?: readonly MergeHandler[]): Promise<MergeObjectResult>;
/** 三方文件集合；`undefined` 表示该侧没有这个对象。 */
export interface MergeFileSetInput {
    base: ReadonlyMap<ObjectPath, Uint8Array>;
    local: ReadonlyMap<ObjectPath, Uint8Array>;
    remote: ReadonlyMap<ObjectPath, Uint8Array>;
}
/** 识别出的重命名。 */
export interface DetectedRename {
    from: ObjectPath;
    to: ObjectPath;
    side: 'local' | 'remote' | 'both';
}
/** 单个文件的裁决记录。 */
export interface MergeFileOutcome {
    path: ObjectPath;
    handlerId: string;
    outcome: MergeOutcome;
}
/** 批量合并结果。 */
export interface MergeSetResult {
    /** 可以落盘的合并结果（冲突/不可合并的路径**不在这里**，但别的路径不受影响，R-04）。 */
    files: Map<ObjectPath, Uint8Array>;
    outcomes: MergeFileOutcome[];
    conflicts: MergeFileOutcome[];
    unmergeable: MergeFileOutcome[];
    renames: DetectedRename[];
    deleted: ObjectPath[];
}
/**
 * 批量三方合并。
 *
 * 步骤：①两侧各识别重命名；②同一 base 路径被两侧改到不同目标 ⇒ `both-renamed-differently`
 * 冲突（并按"未裁决"处理，不参与后续逐文件合并）；③把两侧映射按重命名对齐后，逐路径调用
 * `mergeObject`；④逐条记录结果。
 *
 * 重要性质（R-04 的落点）：第 ③ 步是**逐路径独立**的。某个文件冲突只会让该路径缺席
 * `files`，不会影响其他路径的合并结果，也不会把整个分区回退成"不落盘"。
 */
export declare function mergeFileSet(input: MergeFileSetInput, chain?: readonly MergeHandler[]): Promise<MergeSetResult>;
/** 从 outcomes 里取某条路径的裁决（诊断/测试用）。 */
export declare function outcomeFor(result: MergeSetResult, path: ObjectPath): MergeFileOutcome | undefined;
/** 冲突的契约原因（便于上层只关心 reason）。 */
export declare function conflictReasonOf(entry: MergeFileOutcome): MergeConflictReason | undefined;
