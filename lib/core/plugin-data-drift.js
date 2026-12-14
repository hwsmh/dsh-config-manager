/** 台账上限：与声明扫描上限对齐（MAX_DECLARED_PACKAGES=300 / MAX_DECLARED_AREAS_PER_PACKAGE=100） */
export const LEDGER_MAX_PACKAGES = 300;
export const LEDGER_MAX_AREAS = 100;
export const EMPTY_LEDGER = { version: 1, packages: {} };
export const EMPTY_DRIFT = { added: [], removed: [], moved: [] };
/** 区域 → 台账记录（纯投影，字段一一对应，不做任何猜测） */
export function recordOf(area) {
    return {
        relPath: area.relPath,
        kind: area.role,
        backup: area.backup ?? (area.role === 'cache' ? 'skip' : 'take'),
        ...(area.root !== 'osHome' ? { root: area.root } : {}),
        ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
    };
}
/** 台账 key：同一包在不同档案里可以有不同的声明，必须分开记 */
export function ledgerKey(profile, packageName) {
    return profile + '|' + packageName;
}
/**
 * 两份声明集合的差异（**旧三分类**，逐字保留给既有消费方）。
 *
 * 配对规则（先 id 后路径，绝不按相似度猜）：
 *  - 双方都带 `areaId`：同 id = 同一个区域；路径变了记 `moved`，没变 = 未变化；
 *  - 至少一方没 id：按 `relPath` 精确配对，配不上的进 added / removed。
 *
 * 实现已委托 `classifyDrift`（四分类是同一套配对的上位视图），这里只做**投影**：
 *  `reidentified → moved`、`unclaimed → removed`、`added → added`、
 *  `rekeyed → added + removed`（旧口径就是把「同路径换身份」拆成消失 + 新增）、
 *  `reclassified → 不报`（旧口径对同 id 同路径不报漂移）。
 * 这样「新分类与旧三分类共存」不是两套判据，而是同一份判定的两个视图。
 */
export function diffDeclarations(previous, next) {
    if (previous === undefined || previous.length === 0)
        return EMPTY_DRIFT;
    const cls = classifyDrift(previous, next);
    const added = [];
    const moved = [];
    const removedSet = new Set();
    for (const entry of cls.entries) {
        if (entry.category === 'added' && entry.to !== undefined)
            added.push(entry.to);
        else if (entry.category === 'reidentified' && entry.from !== undefined && entry.to !== undefined) {
            moved.push({ from: entry.from, to: entry.to });
        }
        else if (entry.category === 'rekeyed') {
            if (entry.to !== undefined)
                added.push(entry.to);
            if (entry.from !== undefined)
                removedSet.add(entry.from);
        }
        else if (entry.category === 'unclaimed' && entry.from !== undefined)
            removedSet.add(entry.from);
    }
    // removed 的次序必须是「上一轮的顺序」（旧实现就是按 previous 顺序 push 的）
    const removed = previous.filter((rec) => removedSet.has(rec));
    return { added, removed, moved };
}
const EMPTY_COUNTS = {
    reidentified: 0, rekeyed: 0, reclassified: 0, unclaimed: 0, added: 0,
};
function emptyClassification() {
    return { entries: [], counts: { ...EMPTY_COUNTS }, unclaimed: [] };
}
/**
 * 四分类判定（`P1-9`）。
 *
 * 身份口径**复用 P1-1**：台账里的 `areaId` 就是 `identityOf(...).areaId`（`recordOf` 原样投影，
 * 含派生的那段）。同一包内命名空间相同，所以「同 `areaId`」等价于「同 `DataIdentity.key`」——
 * 这里不再自己派生第二套身份判据。
 *
 * 配对顺序（与旧三分类逐字一致，只是多了一级「同路径不同身份」）：
 *  ① 同 `areaId` ⇒ 身份认出来了：路径变了 = `reidentified`；路径没变但归类变了 = `reclassified`；
 *  ② 无 id 的记录按 `relPath` 精确配对（旧口径）；
 *  ③ 带 id 但 id 对不上、`relPath` 却相同 ⇒ `rekeyed`（同一块数据换了身份）；
 *  ④ 都不中 ⇒ `added`；上一轮没被认领的 ⇒ `unclaimed`。
 *
 * 没有历史（`undefined` / 空）不算漂移 —— 第一次看到某来源时不该报「新增 N 项」。
 */
export function classifyDrift(previous, next) {
    if (previous === undefined || previous.length === 0)
        return emptyClassification();
    const byId = new Map();
    const noIdByPath = new Map();
    const anyByPath = new Map();
    for (const rec of previous) {
        if (rec.areaId !== undefined)
            byId.set(rec.areaId, rec);
        else
            noIdByPath.set(rec.relPath, rec);
        if (!anyByPath.has(rec.relPath))
            anyByPath.set(rec.relPath, rec);
    }
    const matched = new Set();
    const entries = [];
    const counts = { ...EMPTY_COUNTS };
    const push = (entry) => {
        entries.push(entry);
        counts[entry.category] += 1;
    };
    for (const rec of next) {
        const sameIdentity = rec.areaId !== undefined ? byId.get(rec.areaId) : undefined;
        if (sameIdentity !== undefined && !matched.has(sameIdentity)) {
            matched.add(sameIdentity);
            if (sameIdentity.relPath !== rec.relPath) {
                push({ category: 'reidentified', from: sameIdentity, to: rec, stillOnDisk: true });
            }
            else if (sameIdentity.kind !== rec.kind || sameIdentity.backup !== rec.backup) {
                push({ category: 'reclassified', from: sameIdentity, to: rec, stillOnDisk: true });
            }
            continue;
        }
        // ② 旧口径：没 id 的记录按路径精确配对
        const noIdMatch = noIdByPath.get(rec.relPath);
        const byLocation = noIdMatch !== undefined && !matched.has(noIdMatch)
            ? noIdMatch
            : (() => {
                const candidate = anyByPath.get(rec.relPath);
                return candidate !== undefined && !matched.has(candidate) ? candidate : undefined;
            })();
        if (byLocation !== undefined) {
            matched.add(byLocation);
            if (byLocation.areaId !== rec.areaId) {
                push({ category: 'rekeyed', from: byLocation, to: rec, stillOnDisk: true });
            }
            else if (byLocation.kind !== rec.kind || byLocation.backup !== rec.backup) {
                push({ category: 'reclassified', from: byLocation, to: rec, stillOnDisk: true });
            }
            continue;
        }
        push({ category: 'added', to: rec, stillOnDisk: false });
    }
    const unclaimed = [];
    for (const rec of previous) {
        if (matched.has(rec))
            continue;
        unclaimed.push(rec);
        push({ category: 'unclaimed', from: rec, stillOnDisk: true });
    }
    return { entries, counts, unclaimed };
}
export function isEmptyDrift(drift) {
    return drift.added.length === 0 && drift.removed.length === 0 && drift.moved.length === 0;
}
/** 漂移里的路径清单（给告警文案用；超出上限折叠为「等 N 条」） */
export function driftPaths(drift, limit) {
    const out = [];
    for (const rec of drift.removed)
        out.push(rec.relPath);
    for (const pair of drift.moved)
        out.push(pair.from.relPath + ' → ' + pair.to.relPath);
    for (const rec of drift.added)
        out.push(rec.relPath);
    if (out.length <= limit)
        return out;
    return [...out.slice(0, limit), '+' + String(out.length - limit)];
}
/** 解析台账：形状不认识 = 空台账（只丢历史提示，绝不阻塞收集） */
export function parseLedger(raw) {
    if (raw === null || typeof raw !== 'object')
        return EMPTY_LEDGER;
    const rec = raw;
    if (rec.version !== 1)
        return EMPTY_LEDGER;
    if (rec.packages === null || typeof rec.packages !== 'object')
        return EMPTY_LEDGER;
    const packages = {};
    for (const [key, value] of Object.entries(rec.packages)) {
        if (value === null || typeof value !== 'object')
            continue;
        const entry = value;
        if (typeof entry.at !== 'string' || !Array.isArray(entry.areas))
            continue;
        const areas = [];
        for (const item of entry.areas) {
            if (item === null || typeof item !== 'object')
                continue;
            const area = item;
            if (typeof area.relPath !== 'string' || area.relPath === '')
                continue;
            const kind = area.kind === 'assets' ? 'assets' : area.kind === 'cache' ? 'cache' : 'config';
            const backup = area.backup === 'skip' ? 'skip' : 'take';
            const root = area.root === 'absolute' || area.root === 'dshHome' || area.root === 'osHome' ? area.root : undefined;
            areas.push({
                relPath: area.relPath,
                kind,
                backup,
                ...(root !== undefined && root !== 'osHome' ? { root } : {}),
                ...(typeof area.areaId === 'string' && area.areaId !== '' ? { areaId: area.areaId } : {}),
            });
        }
        packages[key] = { at: entry.at, areas };
    }
    return { version: 1, packages };
}
function parseLedgerTimestamp(at) {
    const ms = Date.parse(at);
    return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}
/** 写入一个来源的最新声明（不可变更新；超出上限时按 `at` 淘汰最旧来源，绝不淘汰本次写入键） */
export function withPackage(ledger, key, areas, at) {
    const packages = { ...ledger.packages, [key]: { at, areas } };
    const keys = Object.keys(packages);
    if (keys.length > LEDGER_MAX_PACKAGES) {
        const excess = keys.length - LEDGER_MAX_PACKAGES;
        const candidates = keys.filter((k) => k !== key);
        candidates.sort((a, b) => parseLedgerTimestamp(packages[a].at) - parseLedgerTimestamp(packages[b].at));
        for (const stale of candidates.slice(0, excess))
            delete packages[stale];
    }
    return { version: 1, packages };
}
//# sourceMappingURL=plugin-data-drift.js.map