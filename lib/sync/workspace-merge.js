function isWorkspaces(data) {
    if (data === null || typeof data !== 'object')
        return false;
    const obj = data;
    return obj.version === 1 && Array.isArray(obj.workspaces);
}
function recordsById(list) {
    const map = new Map();
    for (const rec of list) {
        if (rec !== null && typeof rec === 'object' && typeof rec.id === 'string')
            map.set(rec.id, rec);
    }
    return map;
}
/** 深度判等（本分区只有标量与字符串数组，够用；不引入通用深比较的第二份实现）。 */
function sameValue(a, b) {
    if (a === b)
        return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i++)
            if (!sameValue(a[i], b[i]))
                return false;
        return true;
    }
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object')
        return false;
    const ao = a;
    const bo = b;
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    for (const k of keys)
        if (!sameValue(ao[k], bo[k]))
            return false;
    return true;
}
/** sessionIds 并集：本地在前、远端新增按原序追加，按裸 id 去重。 */
function unionSessionIds(local, remote) {
    const out = [];
    const seen = new Set();
    for (const id of [...local, ...remote]) {
        if (typeof id !== 'string')
            continue;
        const key = id.toLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(id);
    }
    return out;
}
/**
 * 分区**顶层 id 集合**（`archivedSessionIds` / `pinnedSessionIds`）合并（issue #180）。
 *
 * 口径 = 与记录内 `sessionIds` 同一个并集，理由三条：
 *  1. 这两个集合是**注册表级显示状态**，不属于任何一条工作区记录（见 `schema/types.ts` 的
 *     `WorkspacesSection` 注释），所以它们天然是「两侧各自累积」的形态，走通用 JSON 合并会被
 *     判成 array 冲突，于是每轮同步都要用户手工裁决一次；
 *  2. 多出来的 id 在另一端最坏只是「看不见」（会话本身仍在 sessions 分区里），少一个却会让
 *     已归档会话在目标机**静默复活**——两侧风险不对称，取并集是唯一不丢数据的解释；
 *  3. 与 `unionSessionIds` 完全同序（本地在前、远端独有的按原序追加、按裸 id 去重），
 *     不引入第二套「集合怎么合并」的语义。
 *
 * 已知代价（写进 known-limits，不回退口径）：并集只增不减 ⇒ **「取消归档 / 取消置顶」不跨机传播**；
 * 置顶集因此也不保证「最近置顶在前」的全局序。这与 `restoreArchiveSet()` 只做正向归档是同一个取向。
 *
 * 读不到 ≠ 空：两侧都没有该字段（老包 / 宿主没暴露）⇒ 返回 `undefined`，**不出字段**，
 * 目标机据此不做任何归档动作；一侧是空数组则如实合并（空数组是一次真实的「没有归档」声明）。
 */
function unionIdSet(local, remote) {
    const asList = (v) => Array.isArray(v) ? v.filter((x) => typeof x === 'string') : undefined;
    const l = asList(local);
    const r = asList(remote);
    if (l === undefined && r === undefined)
        return undefined;
    return unionSessionIds(l ?? [], r ?? []);
}
/**
 * 单个记录合并：字段级三方取舍 + sessionIds 并集。
 * @returns 合并后的记录与「相对本地改动的字段数」（供 autoMerged 计数）。
 */
function mergeRecord(id, local, remote, ancestor, conflicts) {
    const out = {};
    let changedFields = 0;
    const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
    for (const key of keys) {
        const lv = local[key];
        const rv = remote[key];
        const av = ancestor === undefined ? undefined : ancestor[key];
        let picked;
        if (key === 'id') {
            picked = id;
        }
        else if (key === 'sessionIds') {
            const union = unionSessionIds(Array.isArray(lv) ? lv : [], Array.isArray(rv) ? rv : []);
            if (!sameValue(union, lv))
                changedFields += 1;
            picked = union;
        }
        else if (sameValue(lv, rv)) {
            picked = lv;
        }
        else if (ancestor !== undefined && sameValue(lv, av)) {
            picked = rv; // 仅远端改了
            changedFields += 1;
        }
        else if (ancestor !== undefined && sameValue(rv, av)) {
            picked = lv; // 仅本地改了
        }
        else {
            // 双侧都改（或无祖先，无从判断谁改）→ 冲突，保留本地值供用户对照，绝不静默取舍
            conflicts.push({
                path: 'workspaces.' + id + '.' + key,
                kind: 'key',
                reason: ancestor === undefined ? 'no-ancestor' : 'both-modified',
                autoMergeAttempted: true,
                local: lv,
                remote: rv,
                ancestor: av,
            });
            picked = lv;
        }
        if (picked !== undefined)
            out[key] = picked;
    }
    return { rec: out, changedFields };
}
/** workspaces 分区记录级合并（`merge.ts` 的分区钩子）。 */
export const mergeWorkspacesSection = (local, remote, ancestor) => {
    if (!isWorkspaces(local) || !isWorkspaces(remote))
        return undefined;
    const a = isWorkspaces(ancestor) ? ancestor : undefined;
    const lMap = recordsById(local.workspaces);
    const rMap = recordsById(remote.workspaces);
    const aMap = a === undefined ? new Map() : recordsById(a.workspaces);
    // 记录顺序：本地既有顺序（用户看得见的稳定顺序）→ 远端新增 → 仅祖先有（等删除判定）
    const ids = [...lMap.keys()];
    for (const id of rMap.keys())
        if (!lMap.has(id))
            ids.push(id);
    for (const id of aMap.keys())
        if (!lMap.has(id) && !rMap.has(id))
            ids.push(id);
    const conflicts = [];
    const mergedRecords = [];
    let mergePoints = 0;
    for (const id of ids) {
        const l = lMap.get(id);
        const r = rMap.get(id);
        const anc = aMap.get(id);
        if (l !== undefined && r !== undefined) {
            const { rec, changedFields } = mergeRecord(id, l, r, anc, conflicts);
            mergedRecords.push(rec);
            mergePoints += changedFields;
            continue;
        }
        if (l !== undefined) {
            if (anc !== undefined && sameValue(l, anc))
                continue; // 远端删了、本地未改 → 跟随删除
            if (anc === undefined) {
                mergedRecords.push(l);
                continue;
            }
            conflicts.push({ path: 'workspaces.' + id, kind: 'key', reason: 'modify-delete', autoMergeAttempted: false, local: l, remote: undefined, ancestor: anc });
            mergedRecords.push(l);
            continue;
        }
        if (r !== undefined) {
            if (anc !== undefined && sameValue(r, anc))
                continue; // 本地删了、远端未改 → 跟随删除
            mergedRecords.push(r);
            mergePoints += 1; // 远端新增（或本地已删、远端改过：保留远端记录并记并入）
            continue;
        }
    }
    // issue #180：顶层两个 id 集合按并集合并（与记录内 sessionIds 同口径），
    // 且只在至少一侧读得到时才出字段 —— 「读不到」绝不冒充「空集」。
    const archived = unionIdSet(local.archivedSessionIds, remote.archivedSessionIds);
    if (archived !== undefined && !sameValue(archived, local.archivedSessionIds))
        mergePoints += 1;
    const pinned = unionIdSet(local.pinnedSessionIds, remote.pinnedSessionIds);
    if (pinned !== undefined && !sameValue(pinned, local.pinnedSessionIds))
        mergePoints += 1;
    const merged = { version: 1, workspaces: mergedRecords };
    if (archived !== undefined)
        merged.archivedSessionIds = archived;
    if (pinned !== undefined)
        merged.pinnedSessionIds = pinned;
    return { merged, conflicts, mergePoints };
};
//# sourceMappingURL=workspace-merge.js.map