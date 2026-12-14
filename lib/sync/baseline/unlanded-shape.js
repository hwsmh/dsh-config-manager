/**
 * 归一化 unlanded 清单：只留非空字符串、去重、排序。
 *
 * 排序不是为了好看：state 文件是人工可读的（真机排障直接看 sync-state.json），
 * 且测试与台账要靠稳定顺序比对。形状不符（损坏/被篡改）一律当空集 —— 诊断字段绝不抛错。
 *
 * 单一真相在此：`unlanded.ts` 从这里 re-export，判定层直接 import 本文件。
 */
export function normalizeUnlandedSections(raw) {
    if (!Array.isArray(raw))
        return [];
    const out = new Set();
    for (const item of raw) {
        if (typeof item !== 'string' || item === '')
            continue;
        out.add(item);
    }
    return [...out].sort();
}
//# sourceMappingURL=unlanded-shape.js.map