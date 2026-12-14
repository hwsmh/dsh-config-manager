/** 条目分隔符（切片 id 之间）：`\u0000` 已被「同一列表内的成员」占用，故用 `\u0002`。 */
const ITEM_GROUP_SEP = '\u0002';
/** 切片列表内成员分隔符（与旧实现一致，运行时是真 NUL）。 */
const ITEM_SEP = '\u0000';
/** 分区 id 与切片成员的连接符。 */
const SLICE_ASSIGN = '=';
/** 选项段落与 `sessions.limit` 段落的分隔符（D1-⑦ 的 `|`）。 */
const LIMIT_SEP = '|';
/**
 * 导出选项的键（D1-⑦ 逐字形状）：
 * `${adapter.id}\u0001` + 按 `SectionId` 排序的 `id=items.join('\u0000')` 列表 + `|${sessions.limit}`。
 *
 * 为什么把**全部**切片都写进键：`attachments` 的白名单来自 `includeItems.sessions`，它自己没有
 * 切片项；只看 `includeItems[adapter.id]` 会让「无切片（整库）」与「带会话白名单」撞键。
 */
function optionsKeyOf(opts) {
    const entries = Object.entries(opts.includeItems ?? {});
    const slices = [];
    for (const [id, items] of entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        if (items === undefined)
            continue;
        slices.push(`${id}${SLICE_ASSIGN}${items.join(ITEM_SEP)}`);
    }
    const limit = opts.sessions?.limit ?? '';
    return `${slices.join(ITEM_GROUP_SEP)}${LIMIT_SEP}${limit}`;
}
export class RoundExportCache {
    entries = new Map();
    async getOrExport(adapter, ctx, opts) {
        if (opts.includeSecrets) {
            return adapter.export(ctx, opts);
        }
        const key = `${adapter.id}\u0001${optionsKeyOf(opts)}`;
        const hit = this.entries.get(key);
        if (hit !== undefined)
            return hit;
        const result = await adapter.export(ctx, opts);
        this.entries.set(key, result);
        return result;
    }
    /** 使指定分区的全部导出参数变体失效（applyMergePlan 写入磁盘后调用）。 */
    invalidate(ids) {
        if (ids.length === 0)
            return;
        const prefixes = ids.map((id) => `${id}\u0001`);
        for (const key of this.entries.keys()) {
            if (prefixes.some((prefix) => key.startsWith(prefix))) {
                this.entries.delete(key);
            }
        }
    }
    clear() {
        this.entries.clear();
    }
}
//# sourceMappingURL=round-export-cache.js.map