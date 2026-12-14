/** 展示原因 → 词典键（config-manager-sync 命名空间，落位由队长在 `sync-locales.ts` 完成）。 */
export const PLUGIN_KEPT_REASON_KEYS = {
    'version-changed': 'sync.pluginKept.reason.versionChanged',
    self: 'sync.pluginKept.reason.self',
    'bundles-only': 'sync.pluginKept.reason.bundlesOnly',
    'switch-off': 'sync.pluginKept.reason.switchOff',
    'not-installed': 'sync.pluginKept.reason.notInstalled',
};
/** 节标题 / 汇总句 / 复制按钮 / 版本方向模板的词典键（参数见本文件末尾的「键清单」注释）。 */
export const PLUGIN_KEPT_TEXT = {
    title: 'sync.pluginKept.title',
    stillInRemote: 'sync.pluginKept.stillInRemote',
    copy: 'sync.pluginKept.copy',
    versionArrow: 'sync.pluginKept.versionArrow',
};
/**
 * 行序：先「需要你判断的」（版本改过），再「系统主动不删」（自身 / 外壳层），
 * 再「你自己关着开关」，最后「本机根本没有它」。同组内按包名升序 ⇒ 输出稳定、可断言。
 */
const ROW_ORDER = [
    'version-changed',
    'self',
    'bundles-only',
    'switch-off',
    'not-installed',
];
/** 自有键判定：脏数据（`__proto__` / 未来新增码）一律不进本节，而不是渲染成 `[object Object]`。 */
function isRowReason(reason) {
    return Object.prototype.hasOwnProperty.call(PLUGIN_KEPT_REASON_KEYS, reason);
}
/**
 * 版本方向：两侧都**有值且不相等**才成立。
 *
 * 相等时返回 undefined —— 「0.5.3 → 0.5.3」不携带任何信息，写出来只会让人以为版本动过。
 * 空串沿用数据侧「版本未知」的表示，同样不算证据。
 */
function arrowOf(translate, from, to) {
    if (from === undefined || to === undefined)
        return undefined;
    if (from === '' || to === '' || from === to)
        return undefined;
    return translate(PLUGIN_KEPT_TEXT.versionArrow, { from, to });
}
function rowOf(translate, name, reason, versionArrow) {
    const reasonKey = PLUGIN_KEPT_REASON_KEYS[reason];
    const reasonText = translate(reasonKey);
    const parts = [name, reasonText];
    if (versionArrow !== undefined)
        parts.push(versionArrow);
    return {
        name,
        reason,
        reasonKey,
        reasonText,
        ...(versionArrow === undefined ? {} : { versionArrow }),
        line: parts.join(' · '),
    };
}
/**
 * 造出本节展示模型。
 *
 * 只读输入、不改入参；同名条目只留一行（`conflicts` 优先 —— 那一条既有版本方向又是用户要裁决的），
 * 于是「保留」与「待裁决」不会对同一个包各说一遍。
 */
export function buildPluginKeptView(input, translate) {
    /** name → 行；Map 保留插入序，最终由 ROW_ORDER + 包名重排 */
    const rows = new Map();
    let stillInRemote = 0;
    for (const conflict of input.conflicts ?? []) {
        if (conflict === null || typeof conflict !== 'object')
            continue;
        const name = conflict.name;
        if (typeof name !== 'string' || name === '')
            continue;
        rows.set(name, rowOf(translate, name, 'version-changed', arrowOf(translate, conflict.ancestorVersion, conflict.localVersion)));
    }
    for (const kept of input.kept ?? []) {
        if (kept === null || typeof kept !== 'object')
            continue;
        const name = kept.name;
        if (typeof name !== 'string' || name === '')
            continue;
        if (kept.reason === 'still-in-remote') {
            stillInRemote += 1;
            continue;
        }
        if (!isRowReason(kept.reason))
            continue;
        if (rows.has(name))
            continue;
        rows.set(name, rowOf(translate, name, kept.reason, arrowOf(translate, kept.ancestorVersion, kept.localVersion)));
    }
    const rank = new Map(ROW_ORDER.map((reason, index) => [reason, index]));
    const ordered = [...rows.values()].sort((left, right) => {
        const leftRank = rank.get(left.reason) ?? ROW_ORDER.length;
        const rightRank = rank.get(right.reason) ?? ROW_ORDER.length;
        if (leftRank !== rightRank)
            return leftRank - rightRank;
        return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
    });
    const total = ordered.length + stillInRemote;
    if (total === 0) {
        // 空清单：一个键都不调，一个字都不产出（渲染侧据此整节不出现）。
        return { total: 0, rows: [], stillInRemote: 0, summary: null, title: '', copyLabel: '', copyText: '', isEmpty: true };
    }
    const title = translate(PLUGIN_KEPT_TEXT.title, { n: total });
    const summary = stillInRemote === 0
        ? null
        : translate(PLUGIN_KEPT_TEXT.stillInRemote, { n: stillInRemote });
    const copyText = [title, ...ordered.map((row) => row.line), ...(summary === null ? [] : [summary])].join('\n');
    return {
        total,
        rows: ordered,
        stillInRemote,
        summary,
        title,
        copyLabel: translate(PLUGIN_KEPT_TEXT.copy),
        copyText,
        isEmpty: false,
    };
}
/**
 * 键清单（交给 `sync-locales.ts` 落位；本模块只引用不定义文案）：
 *
 * | 键 | 参数 | 语义 |
 * |---|---|---|
 * | `sync.pluginKept.title` | `{n}` | 节标题：保留的插件（N） |
 * | `sync.pluginKept.copy` | — | 复制按钮（整节） |
 * | `sync.pluginKept.stillInRemote` | `{n}` | 汇总句：另有 N 个插件远端仍装着，本轮本来就没有删除动作 |
 * | `sync.pluginKept.versionArrow` | `{from}` `{to}` | 版本方向模板：`{from} → {to}` |
 * | `sync.pluginKept.reason.versionChanged` | — | 本机版本改过，不替你删 |
 * | `sync.pluginKept.reason.self` | — | 本插件自己 |
 * | `sync.pluginKept.reason.bundlesOnly` | — | 外壳层条目（由 DSH 安装位置解析） |
 * | `sync.pluginKept.reason.switchOff` | — | 「跟随远端删除」开关关着 |
 * | `sync.pluginKept.reason.notInstalled` | — | 本机没装 |
 */
//# sourceMappingURL=kept-view.js.map