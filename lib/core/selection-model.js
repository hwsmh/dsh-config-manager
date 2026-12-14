/**
 * 把持久化的旧选择键映射到当前身份。
 *
 * `section` 必须给：`pluginData` 与 `pluginAssets` 共用同一份区域表语义，但单元 id 前缀不同，
 * 不带前缀地映射会让两个分区的同名区域互相串（A 的勾选管到 B 的数据）。
 */
export function remapSelection(persisted, table, section) {
    const prefix = section + ':';
    const effective = new Set();
    const mapped = [];
    const unmapped = [];
    for (const id of persisted) {
        if (typeof id !== 'string' || id === '')
            continue;
        const scoped = id.startsWith(prefix);
        const key = scoped ? id.slice(prefix.length) : id;
        if (table.byIdentity.has(key)) {
            effective.add(scoped ? id : prefix + key);
            continue;
        }
        const identity = table.byAlias.get(key);
        if (identity !== undefined) {
            const to = prefix + identity;
            effective.add(to);
            mapped.push({ from: id, to });
            continue;
        }
        // 认不出来的键：不猜、不丢，交给调用方提示（可能是插件被卸载，也可能是别的分区的 id）
        unmapped.push(id);
    }
    return { effective, mapped, unmapped };
}
export function previewIdentityMigration(table, persisted, section) {
    const remap = remapSelection(persisted, table, section);
    const derived = table.records.filter((r) => r.identity.derived).length;
    return {
        reidentified: derived,
        mappedSelections: remap.mapped.length,
        unmappedSelections: remap.unmapped.length,
    };
}
/**
 * P1-1b：只对**属于本分区**的持久化选择键做迁移预览。
 *
 * 必须先按 `section + ':'` 过滤：一个请求可能同时带回 `pluginData:*` 与 `pluginAssets:*`
 * 或 `skills:*` 的选择串，不过滤会把别的分区的键算成当前分区的 `unmappedSelections`。
 * 本分区没有任何持久化选择键时返回 `undefined`（无迁移事实 → 界面零渲染）。
 */
export function previewSectionIdentityMigration(table, persistedSelections, section) {
    const prefix = section + ':';
    const scoped = persistedSelections.filter((id) => typeof id === 'string' && id.startsWith(prefix));
    if (scoped.length === 0)
        return undefined;
    return previewIdentityMigration(table, scoped, section);
}
/**
 * P1-1b：把多分区的迁移预览汇总为一条供 UI 展示的预览（全 0 或空清单返回 `undefined`）。
 */
export function mergeIdentityMigrationPreviews(previews) {
    if (previews.length === 0)
        return undefined;
    let reidentified = 0;
    let mappedSelections = 0;
    let unmappedSelections = 0;
    for (const p of previews) {
        reidentified += p.reidentified;
        mappedSelections += p.mappedSelections;
        unmappedSelections += p.unmappedSelections;
    }
    if (reidentified === 0 && mappedSelections === 0 && unmappedSelections === 0)
        return undefined;
    return { reidentified, mappedSelections, unmappedSelections };
}
//# sourceMappingURL=selection-model.js.map