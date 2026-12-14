/** 每个 kind 最多逐条列多少句（其余折叠成一条计数；与其它报告档位的截断口径一致） */
export const MAX_HINT_LINES = 5;
/** kind → 句子模板键（顺序即渲染顺序：先「你写坏了」，再「位置被改了」，最后「没授权」） */
const KIND_ORDER = [
    { kind: 'droppedRule', key: 'hint.dataDir.droppedRule' },
    { kind: 'envOverride', key: 'hint.dataDir.envOverride' },
    { kind: 'notAuthorized', key: 'hint.dataDir.notAuthorized' },
];
/** 缺字段时的占位：不写「undefined」，也不编一个假值 */
const DASH = '—';
function param(hint) {
    return {
        plugin: hint.plugin,
        area: hint.area ?? hint.plugin,
        // 用户要改的字段：适配器没给就退回「声明」这个通用指代，绝不把 kind 拼进句子
        field: hint.field ?? DASH,
        envVar: hint.envVar ?? DASH,
        target: hint.target ?? DASH,
        value: hint.value ?? DASH,
    };
}
/** 同一条事实被多个来源重复上报时只讲一次（同 kind 同参数即重复） */
function dedupe(hints) {
    const seen = new Set();
    const out = [];
    for (const hint of hints) {
        const key = [
            hint.kind, hint.plugin, hint.area ?? '', hint.field ?? '', hint.envVar ?? '', hint.target ?? '', hint.value ?? '',
        ].join('\u0000');
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(hint);
    }
    return out;
}
/**
 * 把结构化原因渲染成用户可读的句子。
 *
 * @param hints `ExportSection.hints`（可能缺省 —— 旧宿主 / 生产端未接）
 * @returns 逐条句子；`hints` 缺失或为空时返回**空数组**（调用方据此整块不渲染）
 */
export function renderDataDirHints(hints, t) {
    if (hints === undefined || hints.length === 0)
        return [];
    const unique = dedupe(hints);
    const lines = [];
    for (const { kind, key } of KIND_ORDER) {
        const same = unique.filter((hint) => hint.kind === kind);
        if (same.length === 0)
            continue;
        for (const hint of same.slice(0, MAX_HINT_LINES))
            lines.push(t(key, param(hint)));
        if (same.length > MAX_HINT_LINES) {
            lines.push(t('hint.dataDir.more', { count: String(same.length - MAX_HINT_LINES) }));
        }
    }
    return lines;
}
//# sourceMappingURL=data-dir-hints.js.map