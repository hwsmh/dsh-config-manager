/** 结果徽章语义（Badge kind 四态中的三态；skipped 归 warn）。 */
export function resultBadgeKind(result) {
    if (result === 'success')
        return 'ok';
    if (result === 'failed')
        return 'error';
    // pending（0.4.1）= 跑完了但还有待裁决项：绝不当成失败（红），也不是跳过 —— 用琥珀告警色
    return 'warn'; // skipped / pending
}
export function kindLabelKey(kind) {
    return `history.kind.${kind}`;
}
/** 全量 kind 枚举（UI 过滤下拉用；顺序 = §5 清单顺序）。 */
export const HISTORY_KIND_OPTIONS = [
    'import', 'restore', 'rollback',
    'profile-create', 'profile-select', 'profile-switch', 'profile-delete', 'profile-rename', 'profile-save', 'profile-import',
    'sync-apply', 'autosync', 'recovery',
    'backup', 'backup-manual', 'snapshot-delete', 'snapshot-prune',
];
/** 结果过滤选项。 */
export const HISTORY_RESULT_OPTIONS = ['success', 'pending', 'skipped', 'failed'];
/**
 * 客户端侧 kind/result 过滤（history-A5：`filterToQuery` 删除后，这里是唯一的分类收敛点）。
 *
 * 为什么不再需要「HistoryFilter → 后端 query」的映射：列表已改成「一次拉窗口 + 前端收敛」
 * （A2，`historyApi.list({ limit })`），导出则自己按 kind/result/recent/query 组参
 * （A6，`history-api.ts` 的 `exportReport`）。那条映射没有任何生产调用方，留着只会让新读者
 * 以为「服务端过滤已接」。后端 `/history?kind=&result=` 仍可用（`parseHistoryQuery`），
 * 但不在面板这条链上。
 *
 * 规则：`undefined` 或 `''` 视为「不过滤」；保持输入顺序（不做排序）。
 */
export function filterByKindResult(entries, kind, result) {
    // 归一为 string 比较：运行时 select 的 value 可能是 ''（空 = 全部），类型上不会出现但需兜底
    const wantKind = kind ?? '';
    const wantResult = result ?? '';
    if (wantKind === '' && wantResult === '')
        return entries;
    return entries.filter((e) => {
        if (wantKind !== '' && e.kind !== wantKind)
            return false;
        if (wantResult !== '' && e.result !== wantResult)
            return false;
        return true;
    });
}
/**
 * 归纳当前数据里**真实出现过**的 kind（按 HISTORY_KIND_OPTIONS 顺序去重）。
 *
 * 用于过滤下拉：全量枚举 14 类中有大量分类（profile-delete/rename/import、snapshot-prune…）
 * 在本机历史里永远不会出现，把它们列进下拉只会让用户选出「永远为空」的结果。
 * 空数据返回空数组。
 *
 * @param keepSelected 当前选中值：即使数据里已不存在也保留在选项里（位置仍按
 *   HISTORY_KIND_OPTIONS 顺序）——否则用户会看到「下拉里没有自己刚选中的项」的怪状态。
 */
export function collectHistoryKinds(entries, keepSelected) {
    const present = new Set();
    for (const e of entries)
        present.add(e.kind);
    if (keepSelected !== undefined)
        present.add(keepSelected);
    return HISTORY_KIND_OPTIONS.filter((k) => present.has(k));
}
/**
 * 归纳当前数据里**真实出现过**的 result（按 HISTORY_RESULT_OPTIONS 顺序去重）。
 * 与 collectHistoryKinds 同语义（「结果」下拉同样不列不存在的项，且保留当前选中值）。
 */
export function collectHistoryResults(entries, keepSelected) {
    const present = new Set();
    for (const e of entries)
        present.add(e.result);
    if (keepSelected !== undefined)
        present.add(keepSelected);
    return HISTORY_RESULT_OPTIONS.filter((r) => present.has(r));
}
export function summarize(entries) {
    let success = 0;
    let failed = 0;
    let skipped = 0;
    for (const e of entries) {
        if (e.result === 'success')
            success += 1;
        else if (e.result === 'failed')
            failed += 1;
        else
            skipped += 1;
    }
    return { total: entries.length, success, failed, skipped };
}
/**
 * 按 kind 分组（保持 HISTORY_KIND_OPTIONS 顺序），组内按 at 时间倒序。
 * 空组不渲染。纯函数，无 IO。
 */
export function groupByKind(entries) {
    const byKind = new Map();
    for (const e of entries) {
        const list = byKind.get(e.kind);
        if (list === undefined)
            byKind.set(e.kind, [e]);
        else
            list.push(e);
    }
    const groups = [];
    for (const kind of HISTORY_KIND_OPTIONS) {
        const list = byKind.get(kind);
        if (list === undefined)
            continue;
        list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
        groups.push({ kind, kindLabelKey: kindLabelKey(kind), count: list.length, entries: list });
    }
    return groups;
}
/**
 * 最近 N 条过滤（0 = 全部）。按 at 时间倒序取前 N。
 */
export function applyRecent(entries, recent) {
    if (recent <= 0)
        return entries;
    const sorted = [...entries].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return sorted.slice(0, recent);
}
/** 客户端侧文本子串过滤（补充后端过滤；按 summary/error/kind 匹配，大小写不敏感）。 */
export function filterByText(entries, query) {
    const q = query.trim().toLowerCase();
    if (q === '')
        return entries;
    return entries.filter((e) => e.kind.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        (e.error ?? '').toLowerCase().includes(q) ||
        e.sections.some((s) => s.toLowerCase().includes(q)));
}
/* ---------------- 保留上限档位（history-A7） ---------------- */
/** 保留上限的预设档（0 = 不限制）。实际可选档位由 `retentionPresetValues` 按服务端区间收窄。 */
export const HISTORY_RETENTION_PRESETS = [0, 500, 1000, 5000, 10_000];
/** 保留上限下拉的实际档位（history-A7）。
 *
 * 为什么必须按服务端区间收窄：档位表是**界面给用户的承诺** —— 摆出来的每一档都必须能被
 * `POST /history/retention` 接受。区间一旦收窄（宿主策略、将来调整上限），硬编码表就会摆出
 * 必被 400 拒的档（例：allowedMax = 2000 仍给 5000 / 10000），用户选完只拿到一条错误。
 *
 * 两条边界：
 *  - `current` 即使越界也保留并参与排序：控件显示的上限必须等于宿主**实际执行**的策略，
 *    静默改值等于替用户改策略（ui-prefs.json 里手写过的非预设值正是这种情形）；
 *  - 区间缺失 / 非法（老宿主不返回、NaN、min > max）→ 不收窄，退回全预设，
 *    绝不因缺字段把下拉清空。
 *
 * @param current 当前生效的上限（`retention.maxEntries`）
 * @param bounds 服务端区间；缺省 = 老宿主，不收窄
 * @param presets 预设档（缺省 `HISTORY_RETENTION_PRESETS`）
 */
export function retentionPresetValues(current, bounds, presets = HISTORY_RETENTION_PRESETS) {
    const min = bounds?.allowedMin;
    const max = bounds?.allowedMax;
    let out;
    if (typeof min === 'number' && typeof max === 'number'
        && Number.isFinite(min) && Number.isFinite(max) && min <= max) {
        const lo = min;
        const hi = max;
        out = presets.filter((v) => v >= lo && v <= hi);
    }
    else {
        out = [...presets];
    }
    if (typeof current === 'number' && Number.isInteger(current) && !out.includes(current))
        out.push(current);
    return out.sort((a, b) => a - b);
}
/** 空态判定。 */
export function isEmpty(entries) {
    return entries.length === 0;
}
/**
 * 分区列的紧凑显示：至多 `max` 个，其余折叠为 `+N`；空数组 → null（调用方不渲染占位）。
 * 全量备份条目常带 10+ 个分区，整条铺在窄面板的行里会把摘要挤到看不见。
 */
export function formatHistorySections(sections, max = 3) {
    if (sections.length === 0)
        return null;
    if (sections.length <= max)
        return sections.join(', ');
    return `${sections.slice(0, max).join(', ')} +${sections.length - max}`;
}
//# sourceMappingURL=history-model.js.map