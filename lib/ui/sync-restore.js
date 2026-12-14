/**
 * 快照对象清单 → 候选数组（按 path 升序，界面顺序稳定）。
 *
 * 排序不改变可恢复集合：`objects` 已经是「有对象形态且可恢复」的那一批（脱敏 / 排除 / 路径不安全
 * 的条目在数据面就被剔除了，计数进 `skipped`）。
 */
export function restoreCandidates(data) {
    return data.objects
        .map((object) => ({ path: object.path, hash: object.hash, size: object.size }))
        .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}
/** 空选择（默认全部不选：不可逆操作不做「默认全选」）。 */
export const EMPTY_RESTORE_SELECTION = {};
/** 勾/取消一个路径。 */
export function toggleRestorePath(selection, path, next) {
    return { ...selection, [path]: next };
}
/** 全选 / 清空。 */
export function selectAllRestore(candidates, next) {
    const selection = {};
    if (next)
        for (const candidate of candidates)
            selection[candidate.path] = true;
    return selection;
}
/** 已选路径（按候选顺序，不按点击顺序 —— 执行顺序稳定，结果可复现）。 */
export function selectedRestorePaths(candidates, selection) {
    return candidates.filter((candidate) => selection[candidate.path] === true).map((candidate) => candidate.path);
}
/** 算计划摘要。`bytesIncomplete` 为真时界面必须说「至少 X」，不许说「共 X」。 */
export function restorePlanSummary(candidates, selection) {
    const picked = candidates.filter((candidate) => selection[candidate.path] === true);
    let bytes = 0;
    let incomplete = false;
    for (const candidate of picked) {
        if (candidate.size === null)
            incomplete = true;
        else
            bytes += candidate.size;
    }
    return { total: candidates.length, selected: picked.length, selectedBytes: bytes, bytesIncomplete: incomplete };
}
/** 覆盖口径判定。 */
export function restoreCoverage(data) {
    const skippedTotal = data.skipped.redacted + data.skipped.excluded + data.skipped.other;
    return {
        objectCount: data.objects.length,
        nonObjectSections: data.nonObjectSections.length,
        skippedTotal,
        objectsAreEverything: data.nonObjectSections.length === 0 && skippedTotal === 0,
    };
}
/** 汇总（纯函数：只数，不改条目）。 */
export function summarizeRestore(items) {
    let restored = 0;
    let noop = 0;
    let failed = 0;
    for (const item of items) {
        if (item.kind === 'restored')
            restored += 1;
        else if (item.kind === 'noop')
            noop += 1;
        else
            failed += 1;
    }
    return { items, restored, noop, failed };
}
/** 真正写了盘的项（有安全副本的只可能是它们）。 */
export function restoredItems(result) {
    return result.items.filter((item) => item.kind === 'restored');
}
/** 失败项（确认页/结果页逐条列出，不做「N 项失败」一句话了事）。 */
export function failedItems(result) {
    return result.items.filter((item) => item.kind === 'failed');
}
/**
 * **串行**执行一批恢复，逐项记结果。
 *
 * 三条硬语义：
 * 1. **顺序执行**：一次一个，绝不并发（同一个写门 + 同一批文件，并发会让失败原因互相污染）；
 * 2. **失败不中断**：某一项失败/抛错只记一条 `failed`，继续下一项 —— 用户点的是「恢复这 9 个」，
 *    不是「全有或全无」；
 * 3. **不回滚已成功的项**：每项独立写盘、各自有安全副本。所以结果页必须逐条说清
 *    「哪几个成功、哪几个失败、失败原因」，不能只给一句总结。
 *
 * `restore` 抛错（网络/超时）也算该项失败，原因记为 `request-failed` —— 它不能把整批带走。
 */
export async function runRestoreSerially(paths, restore, onItem) {
    const items = [];
    for (const path of paths) {
        let item;
        try {
            item = await restore(path);
        }
        catch (error) {
            const rawCode = typeof error === 'object' && error !== null ? error.code : undefined;
            const code = typeof rawCode === 'string' && rawCode !== '' ? rawCode : null;
            item = {
                kind: 'failed',
                path,
                reason: 'request-failed',
                detail: error instanceof Error ? error.message : String(error),
                ...(code !== null ? { code } : {}),
            };
        }
        items.push(item);
        if (onItem !== undefined)
            onItem(item, items.length, paths.length);
    }
    return summarizeRestore(items);
}
//# sourceMappingURL=sync-restore.js.map