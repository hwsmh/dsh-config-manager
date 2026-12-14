/** 单页缺省条目数（§3b：摘要行 ≤200，首页只回一段） */
export const DEFAULT_PAGE_LIMIT = 200;
/** 单页硬上限（与宿主夹取口径一致；超出只影响「这一页多大」，不影响总数） */
export const MAX_PAGE_LIMIT = 200;
/** 桶 → 字典键（穷尽 Record：`CoverageBucket` 新增一个值就编译不过） */
export const BUCKET_LABEL_KEYS = {
    covered: 'coverageAudit.covered',
    skipped: 'coverageAudit.skipped',
    unknown: 'coverageAudit.unknown',
    dynamic: 'coverageAudit.dynamic',
};
/**
 * `SkipCode` → 字典键（13 个全枚举，穷尽 Record）。
 *
 * 界面**不得**渲染裸枚举（`too-large`、`nodeModules` 这类机器码对用户没有意义，
 * 且英文界面会透出中文场景里从未翻译过的缩写）。新增一个 SkipCode 时这里编译不过 ——
 * 那正是提醒：字典也要同步加键。
 */
export const SKIP_CODE_LABEL_KEYS = {
    sensitive: 'coverageAudit.skip.sensitive',
    'too-large': 'coverageAudit.skip.tooLarge',
    budget: 'coverageAudit.skip.budget',
    unreadable: 'coverageAudit.skip.unreadable',
    symlink: 'coverageAudit.skip.symlink',
    nodeModules: 'coverageAudit.skip.nodeModules',
    otherProfile: 'coverageAudit.skip.otherProfile',
    cache: 'coverageAudit.skip.cache',
    log: 'coverageAudit.skip.log',
    tmp: 'coverageAudit.skip.tmp',
    dotGit: 'coverageAudit.skip.dotGit',
    envOverride: 'coverageAudit.skip.envOverride',
    sameContent: 'coverageAudit.skip.sameContent',
};
/** `SkipCode` 的稳定展示顺序（明细行按此序，不按对象键序 —— 键序会随插入位置漂） */
export const SKIP_CODE_ORDER = [
    'sensitive',
    'too-large',
    'budget',
    'unreadable',
    'symlink',
    'nodeModules',
    'otherProfile',
    'cache',
    'log',
    'tmp',
    'dotGit',
    'envOverride',
    'sameContent',
];
/** 四桶的稳定展示顺序（与 `CompareBucket` 联合顺序一致，但显式列出以免依赖拼写顺序） */
export const COMPARE_BUCKET_ORDER = ['added', 'removed', 'changed', 'unchanged'];
/** 四桶 → 标题键（穷尽 Record） */
export const COMPARE_TITLE_KEYS = {
    added: 'coverageAudit.compare.added',
    removed: 'coverageAudit.compare.removed',
    changed: 'coverageAudit.compare.changed',
    unchanged: 'coverageAudit.compare.unchanged',
};
const UNKNOWN_COUNT = { count: null, known: false };
/** 把「可能缺失 / 可能非法」的原始数归一成 `CoverageCount` */
function countFrom(value) {
    if (value === undefined || value === null || !Number.isFinite(value))
        return { ...UNKNOWN_COUNT };
    return { count: Math.max(0, Math.floor(value)), known: true };
}
/** 累加一组已知数；任一未知则整体未知（不拿 0 顶替缺失项） */
function sumCounts(values) {
    let total = 0;
    for (const item of values) {
        if (!item.known || item.count === null)
            return { ...UNKNOWN_COUNT };
        total += item.count;
    }
    return { count: total, known: true };
}
/** 汇总整份报告（`null` / `undefined` = 还没跑过体检） */
export function buildCoverageSummary(report) {
    const buckets = [
        { bucket: 'covered', labelKey: BUCKET_LABEL_KEYS.covered, count: countFrom(report?.buckets?.covered) },
        { bucket: 'skipped', labelKey: BUCKET_LABEL_KEYS.skipped, count: countFrom(report?.buckets?.skipped) },
        { bucket: 'unknown', labelKey: BUCKET_LABEL_KEYS.unknown, count: countFrom(report?.buckets?.unknown) },
    ];
    const dynamic = {
        bucket: 'dynamic',
        labelKey: BUCKET_LABEL_KEYS.dynamic,
        count: countFrom(report?.buckets?.dynamic),
    };
    const detailed = report?.entries !== undefined;
    const entriesList = report?.entries;
    const entriesScope = report?.entriesScope === 'full' ? 'full' : 'page';
    const partialEntries = detailed
        ? countFrom((entriesList ?? []).filter((entry) => entry.coverage === 'partial').length)
        : { ...UNKNOWN_COUNT };
    const contentUnverifiedEntries = detailed
        ? countFrom((entriesList ?? []).filter((entry) => entry.contentUnverified === true).length)
        : { ...UNKNOWN_COUNT };
    const unownedEntries = detailed
        ? countFrom((entriesList ?? []).filter((entry) => entry.sectionId === undefined).length)
        : { ...UNKNOWN_COUNT };
    const partial = report?.partial === true;
    const unscanned = (report?.totals?.unscanned ?? []).slice();
    const notices = [];
    if (partial)
        notices.push('coverageAudit.partial');
    if (unscanned.length > 0)
        notices.push('coverageAudit.unscanned');
    if (partialEntries.known && (partialEntries.count ?? 0) > 0)
        notices.push('coverageAudit.partialEntries');
    if (contentUnverifiedEntries.known && (contentUnverifiedEntries.count ?? 0) > 0) {
        notices.push('coverageAudit.contentUnverified');
    }
    return {
        state: report === null || report === undefined ? 'not-run' : 'ready',
        titleKey: 'coverageAudit.title',
        buckets,
        dynamic,
        entries: countFrom(report?.totals?.entries),
        bytes: countFrom(report?.totals?.bytes),
        partial,
        partialReasonKey: !partial
            ? null
            : report?.partialReason === 'budget'
                ? 'coverageAudit.budget'
                : 'coverageAudit.partial',
        unscanned,
        partialEntries,
        contentUnverifiedEntries,
        unownedEntries,
        detailed,
        entriesScope,
        scopeNoteKey: detailed && entriesScope === 'page' ? 'coverageAudit.page.scopeNote' : null,
        incomplete: report !== null && report !== undefined && notices.length > 0,
        notices,
    };
}
/** 三桶合计（卡头「共 N 条」用；任一桶未知则整体未知） */
export function totalOfThreeBuckets(summary) {
    return sumCounts(summary.buckets.map((row) => row.count));
}
/** 把任意输入夹成非负整数（非有限 / 缺省一律回落 fallback） */
function toInt(value, fallback) {
    if (value === undefined || !Number.isFinite(value))
        return fallback;
    return Math.floor(value);
}
/**
 * 计算分页切片。
 *
 * 边界一律**夹取而不是抛错**：分页参数来自用户操作（点「下一页」到底、手改 URL），
 * 让它抛异常只会把界面卡在错误横幅上；夹取后 `limitClamped`/`offsetClamped` 如实回传，
 * 调用方想提示「已到末尾」也有据可依。
 */
export function computePageSlice(input) {
    const total = Math.max(0, toInt(input.total, 0));
    const rawLimit = toInt(input.limit, DEFAULT_PAGE_LIMIT);
    const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, rawLimit));
    const limitClamped = limit !== rawLimit;
    const rawOffset = toInt(input.offset, 0);
    const offset = Math.min(total, Math.max(0, rawOffset));
    const offsetClamped = offset !== rawOffset;
    const size = Math.max(0, Math.min(limit, total - offset));
    const pageCount = total === 0 ? 0 : Math.ceil(total / limit);
    // offset === total 时（续页到底）落在「末尾之后」：报最后一页而不是 pageCount+1，避免出现不存在的页码。
    const page = total === 0 ? 1 : size === 0 ? pageCount : Math.floor(offset / limit) + 1;
    const firstIndex = size > 0 ? offset + 1 : 0;
    const lastIndex = size > 0 ? offset + size : 0;
    return {
        offset,
        limit,
        total,
        size,
        firstIndex,
        lastIndex,
        page,
        pageCount,
        hasPrev: offset > 0 && total > 0,
        hasNext: offset + size < total,
        limitClamped,
        offsetClamped,
        rangeKey: size > 0 ? 'coverageAudit.page.range' : 'coverageAudit.page.empty',
        rangeParams: { from: firstIndex, to: lastIndex, total },
    };
}
/** 按稳定顺序构造「全未知」的 13 行（报告没带明细时用） */
function unknownSkipRows() {
    return SKIP_CODE_ORDER.map((code) => ({ code, labelKey: SKIP_CODE_LABEL_KEYS[code], count: { ...UNKNOWN_COUNT } }));
}
/**
 * 聚合跳过原因。
 *
 * `entries === undefined`（明细没回来）→ 13 行全 `known:false`：界面显示「未知」而不是「0 个敏感文件」。
 * `entries === []`（确实没有条目）→ 空数组：那才是真的「没有跳过项」。
 *
 * `opts.scope` 缺省 `'page'`：宿主回的 `entries` 是按 `offset`/`limit` 切的，把一页的计数
 * 说成全量就是过度宣称。只有调用方真拿到全量时才传 `'full'`。
 */
export function summarizeSkips(entries, opts = {}) {
    const scope = opts.scope === 'full' ? 'full' : 'page';
    if (entries === undefined) {
        return {
            rows: unknownSkipRows(),
            unattributed: { ...UNKNOWN_COUNT },
            detailed: false,
            scope,
            // 明细缺失时计数全是未知，标题带「仅当前页」只会多一层噪音。
            titleKey: 'coverageAudit.group.skips',
        };
    }
    const counts = new Map();
    let unattributed = 0;
    for (const entry of entries) {
        if (entry.bucket !== 'skipped')
            continue;
        if (entry.skipCode === undefined) {
            unattributed += 1;
            continue;
        }
        counts.set(entry.skipCode, (counts.get(entry.skipCode) ?? 0) + 1);
    }
    const rows = [];
    for (const code of SKIP_CODE_ORDER) {
        const count = counts.get(code);
        if (count === undefined)
            continue;
        rows.push({ code, labelKey: SKIP_CODE_LABEL_KEYS[code], count: countFrom(count) });
    }
    rows.sort((a, b) => (b.count.count ?? 0) - (a.count.count ?? 0));
    return {
        rows,
        unattributed: countFrom(unattributed),
        detailed: true,
        scope,
        titleKey: scope === 'full' ? 'coverageAudit.group.skips' : 'coverageAudit.group.skipsPage',
    };
}
/**
 * 取当前页的条目行。
 *
 * **必须分清 `entries` 是哪一种**：
 * - `entriesScope: 'page'`（缺省）：宿主已经按 `offset`/`limit` 切好了，`entries[0]` 就是本页第一条
 *   ⇒ 从 0 切。`POST /coverage-audit` 就是这个形状（`AUDIT_PAGE_LIMIT_DEFAULT` 直接进 SQL/循环）。
 * - `entriesScope: 'full'`：`entries` 是全量明细 ⇒ 按 `slice.offset` 绝对切。
 *
 * 把「已经是本页」当全量再按绝对 offset 切一次，会在第 2 页起返回空数组 —— 那是最容易被误读成
 * 「这一页没有条目」的假空态，所以缺省按宿主真实形状（`'page'`）来。
 *
 * `undefined` → 空数组：「明细没回来」由 `summarizeSkips(...).detailed === false` 表达。
 */
export function buildEntryRows(entries, slice, opts = {}) {
    if (entries === undefined)
        return [];
    const full = opts.entriesScope === 'full';
    const start = full ? Math.min(slice.offset, entries.length) : 0;
    const end = full ? Math.min(start + slice.size, entries.length) : Math.min(slice.size, entries.length);
    const rows = [];
    for (let index = start; index < end; index += 1) {
        const entry = entries[index];
        if (entry === undefined)
            continue;
        rows.push({
            relPath: entry.relPath,
            bucket: entry.bucket,
            bucketKey: BUCKET_LABEL_KEYS[entry.bucket],
            skipKey: entry.bucket === 'skipped' && entry.skipCode !== undefined
                ? SKIP_CODE_LABEL_KEYS[entry.skipCode]
                : null,
            sectionId: entry.sectionId ?? null,
            partial: entry.coverage === 'partial',
            unverified: entry.contentUnverified === true,
            sizeBytes: entry.sizeBytes ?? null,
        });
    }
    return rows;
}
/** 把一条输入归一成行（哈希缺失 = 未校验） */
function toCompareRow(input, sizeChanged) {
    return {
        relPath: input.relPath,
        sizeChanged,
        unverified: input.contentUnverified === true || input.hash === undefined || input.hash === '',
    };
}
/** 合并同桶内的重复 relPath（先出现的保留，`sizeChanged`/`unverified` 取或） */
function dedupeRows(rows) {
    const seen = new Map();
    for (const row of rows) {
        const existing = seen.get(row.relPath);
        if (existing === undefined) {
            seen.set(row.relPath, { ...row });
            continue;
        }
        existing.sizeChanged = existing.sizeChanged || row.sizeChanged;
        existing.unverified = existing.unverified || row.unverified;
    }
    return [...seen.values()];
}
function groupOf(bucket, rows, known) {
    const merged = dedupeRows(rows);
    return {
        bucket,
        titleKey: COMPARE_TITLE_KEYS[bucket],
        rows: merged,
        count: known ? countFrom(merged.length) : { ...UNKNOWN_COUNT },
        empty: known && merged.length === 0,
    };
}
/**
 * 构造对比视图。
 *
 * `null` / `undefined` = 还没做过对比：四桶与 `unknowns` 的计数全部 `known:false`，
 * `differences` 为 `null`，`clean` 为 false —— 界面说「未知」，绝不说「没有差异」。
 */
export function buildCompareView(draft) {
    if (draft === null || draft === undefined) {
        return {
            titleKey: 'coverageAudit.compare.title',
            groups: COMPARE_BUCKET_ORDER.map((bucket) => groupOf(bucket, [], false)),
            unknowns: { titleKey: 'coverageAudit.compare.unknowns', rows: [], count: { ...UNKNOWN_COUNT } },
            differences: null,
            clean: false,
            unverifiable: false,
            emptyKey: null,
        };
    }
    const added = (draft.added ?? []).map((entry) => toCompareRow(entry, false));
    const removed = [...(draft.removed ?? []), ...(draft.missing ?? [])].map((entry) => toCompareRow(entry, false));
    // 行序 = 输入序（changed 在前、resized 别名在后）：不额外排序，避免静默改写上游的相关性顺序。
    const changed = [
        ...(draft.changed ?? []).map((entry) => toCompareRow(entry, false)),
        ...(draft.resized ?? []).map((entry) => toCompareRow(entry, true)),
    ];
    const unchanged = (draft.unchanged ?? []).map((entry) => toCompareRow(entry, false));
    const unknownRows = dedupeRows((draft.unknowns ?? []).map((entry) => toCompareRow(entry, false)));
    const groups = [
        groupOf('added', added, true),
        groupOf('removed', removed, true),
        groupOf('changed', changed, true),
        groupOf('unchanged', unchanged, true),
    ];
    const differences = (groups[0]?.count.count ?? 0) + (groups[1]?.count.count ?? 0) + (groups[2]?.count.count ?? 0);
    const anyUnverified = groups.some((group) => group.rows.some((row) => row.unverified));
    const unverifiable = unknownRows.length > 0 || anyUnverified;
    return {
        titleKey: 'coverageAudit.compare.title',
        groups,
        unknowns: {
            titleKey: 'coverageAudit.compare.unknowns',
            rows: unknownRows,
            count: countFrom(unknownRows.length),
        },
        differences,
        // 「零差异」只有在**每一条都比过内容**时才能说：有未校验项时差异数可能被低估。
        clean: differences === 0 && !unverifiable,
        unverifiable,
        emptyKey: differences === 0 && !unverifiable ? 'coverageAudit.compare.empty' : null,
    };
}
//# sourceMappingURL=coverage-audit-view.js.map