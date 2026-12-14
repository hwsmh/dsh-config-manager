/**
 * 把迁移预览渲染成用户可读的句子。
 *
 * @param preview `previewIdentityMigration` 的结果（可能缺省 —— 开关关 / 宿主未提供）
 * @returns 摘要行 + （仅当有无法映射的勾选时）一条提示；无事实时返回**空数组**
 */
export function renderIdentityMigration(preview, t) {
    if (preview === undefined)
        return [];
    const lines = [];
    if (preview.mappedSelections > 0) {
        // 有映射 ⇒ 正面说清「勾选没丢」：这是用户真正关心的一句
        lines.push(t('hint.identityMigration.mapped', { count: String(preview.mappedSelections) }));
    }
    if (preview.unmappedSelections > 0) {
        // 映射不上的一律如实报数：不猜成「没勾过」，也不静默丢弃
        lines.push(t('hint.identityMigration.unmapped', { count: String(preview.unmappedSelections) }));
    }
    return lines;
}
//# sourceMappingURL=identity-migration.js.map