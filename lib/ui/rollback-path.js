/**
 * rollback-point 展示模型的**路径格式化**（框架无关纯函数，**零 import**，node 可测）。
 *
 * 从 `src/ui/rollback-view.ts` 下沉（2026-12-08，file-size-ratchet 上限 1558）：这里只做字符串
 * 切分，不认识任何线协议类型，也不产出用户可见文案，因此可以独立成模块而不带回依赖。
 *
 * 两条口径（两个函数必须同一口径，测试里逐字对照）：
 *  · 尾分隔符一律剥掉（`src/a/` ⇒ 基名 `a`）；
 *  · 只在**最后一个**分隔符处切（Windows 盘符 `C:\\a\\b` ⇒ 目录 `C:\\a\\`），且 `\` 与 `/` 同等对待。
 */
/**
 * 文件行的**主标签** = 文件名（Cursor「Confirm Undo」式：一眼看是哪几个文件，而不是一屏绝对路径）。
 * 完整路径由组件放进 `title`（悬停可见），**信息一个都不丢**。
 */
export function rollbackPreviewFileLabel(filePath) {
    const trimmed = filePath.replace(/[\\/]+$/, '');
    const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    return at < 0 ? trimmed : trimmed.slice(at + 1);
}
export function splitRollbackPath(filePath) {
    const trimmed = filePath.replace(/[\\/]+$/, '');
    const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    if (at < 0)
        return { dir: '', base: trimmed };
    return { dir: trimmed.slice(0, at + 1), base: trimmed.slice(at + 1) };
}
//# sourceMappingURL=rollback-path.js.map