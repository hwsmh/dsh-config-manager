import type { AuditFs } from '../core/coverage-audit.ts';
/** 目录项种类（与冻结接口 `AuditFs.readdir` 的返回一致） */
export interface AuditDirEntry {
    name: string;
    kind: 'file' | 'dir' | 'symlink';
}
/** 相对路径非法（不是体检自己产出的形状）：直接报错，不留「猜一段路径」的余地 */
export declare const AUDIT_INVALID_REL = "audit-invalid-rel";
/**
 * 造一个以 `root` 为体检根的 `AuditFs`。
 *
 * `root` 必须是**绝对路径**：体检根不参与「相对谁」的歧义，调用方（CLI）负责用
 * `path.resolve()` 定死它。
 */
export declare function createNodeAuditFs(root: string): AuditFs;
