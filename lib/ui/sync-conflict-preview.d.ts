/**
 * 冲突项的三方对比（本地 / 远端 / 共同祖先）格式化。
 *
 * 输入形状与 `SyncConfirmItem.conflict`（`src/client/sync/sync-api.ts:489-495`）结构兼容，
 * 但**不 import client 类型**：`src/ui` 是零依赖层，client 反向依赖它会成环。
 *
 * 只做三件事：把 `unknown` 值序列化成可读文本、固定顺序给出三块、超长截断。
 * 不做脱敏（渲染前由组件过 `redact`）、不做 i18n（label 键由组件翻译）。
 *
 * 背景（2026-12-05 用户要求恢复）：2026-11-30 曾把冲突项简化成「一行 + 勾选」，
 * 当时冲突都是逐字段小改，勾选足够；但整文件级冲突只看「修改」二字判不出该选哪边，
 * 所以三方对比回归——**只补信息，不改选择方式**（仍是勾选即用远端、不勾即保留本机）。
 */
/** 三方预览的输入（与 `SyncConflictDetail` 结构兼容）。 */
export interface ConflictPreviewInput {
    local?: unknown;
    remote?: unknown;
    ancestor?: unknown;
    diff?: string;
    /** 可选对象级三侧内容哈希（二进制或无法渲染文本时，供只读 norender 态展示）。 */
    hashes?: {
        readonly local?: string | null;
        readonly remote?: string | null;
        readonly ancestor?: string | null;
    };
}
export interface ConflictHashRow {
    readonly side: ConflictSide;
    readonly shortHash: string;
}
/** 三侧标识（固定顺序：本地 → 远端 → 祖先）。 */
export type ConflictSide = 'local' | 'remote' | 'ancestor';
export interface ConflictPreviewSection {
    readonly side: ConflictSide;
    readonly text: string;
    /** 该侧缺失（`undefined`）⇒ 界面显示「无」而不是空白。 */
    readonly absent: boolean;
}
/** 单块最大字符数：超出即截断，避免一个巨大 JSON 撑满整屏。 */
export declare const CONFLICT_PREVIEW_MAX_CHARS = 600;
/** 三方预览，固定顺序：本地 → 远端 → 祖先。 */
export declare function conflictPreviewSections(input: ConflictPreviewInput): ConflictPreviewSection[];
/** 是否有任何可读内容（含 `diff`）；全空时界面整块不渲染，不留空白框。 */
export declare function hasConflictPreview(input: ConflictPreviewInput | undefined): boolean;
/** 二进制/不可读冲突的三侧只读哈希行（固定顺序：本地 → 远端 → 祖先；缺省侧省略）。 */
export declare function conflictHashRows(input: ConflictPreviewInput | undefined): ConflictHashRow[];
