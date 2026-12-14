/** bookkeeping 事件：不含对话内容，只记录日志自身形态（发种子结束、日志维护）。 */
const BOOKKEEPING_TYPES = new Set(['session/end-seed']);
const BOOKKEEPING_PREFIX = 'session-log-';
function canonicalize(value) {
    if (Array.isArray(value))
        return value.map(canonicalize);
    if (value !== null && typeof value === 'object') {
        const source = value;
        const out = {};
        for (const key of Object.keys(source).sort()) {
            out[key] = key === 'cwd' ? '<cwd>' : canonicalize(source[key]);
        }
        return out;
    }
    return value;
}
/** 一行事件 → 比对用的规范形态；空行返回空串（调用方过滤）。 */
export function canonicalEventLine(line) {
    const trimmed = line.trim();
    if (trimmed === '')
        return '';
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    }
    catch {
        // 解析不了就按原文比对：宁可判 diverged（保守），也不假装一致
        return trimmed;
    }
    return JSON.stringify(canonicalize(parsed));
}
/** 文本（解码后的日志）→ 规范事件行。空行与非对象行照样保留原文，绝不静默丢条。 */
export function canonicalEventLines(text) {
    const out = [];
    for (const line of text.split(/\r?\n/)) {
        const canonical = canonicalEventLine(line);
        if (canonical !== '')
            out.push(canonical);
    }
    return out;
}
function isBookkeepingLine(canonical) {
    let type;
    try {
        type = JSON.parse(canonical).type;
    }
    catch {
        return false;
    }
    if (typeof type !== 'string')
        return false;
    return BOOKKEEPING_TYPES.has(type) || type.startsWith(BOOKKEEPING_PREFIX);
}
export function compareEventStreams(pack, local) {
    let i = 0;
    while (i < pack.length && i < local.length && pack[i] === local[i])
        i += 1;
    const packRest = pack.slice(i);
    const localRest = local.slice(i);
    const base = { packEvents: pack.length, localEvents: local.length };
    if (packRest.length === 0 && localRest.length === 0) {
        return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
    }
    if (packRest.length === 0) {
        // 本机多出来的全是 bookkeeping → 内容其实一致，别用噪声报「本机更新」
        if (localRest.every(isBookkeepingLine)) {
            return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
        }
        return { verdict: 'localAhead', ...base, packAheadBy: 0, localAheadBy: localRest.length };
    }
    if (localRest.length === 0) {
        if (packRest.every(isBookkeepingLine)) {
            return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
        }
        return { verdict: 'packAhead', ...base, packAheadBy: packRest.length, localAheadBy: 0 };
    }
    return {
        verdict: 'diverged',
        ...base,
        packAheadBy: packRest.length,
        localAheadBy: localRest.length,
        divergedAt: i,
    };
}
/**
 * 与 {@link compareEventStreams} **逐字段等价**的流式版本（2026-11，P1）。
 *
 * 为什么需要：旧实现要求两条事件序列都已物化成数组（单条目 2 GiB 的日志 ≈ 7 GiB 行数组）。
 * 这里用两个迭代器做单遍双指针：公共前缀逐条比，之后把各自剩余部分**只数数**（顺便判定
 * 是否全是 bookkeeping），因此内存只与披露的差异条数无关、与总行数无关。
 *
 * 等价性由 `session-stream.test.ts` 的固定用例与 200 组随机序列钉住（含 bookkeeping 后缀、
 * 两侧都多、空输入、分歧位置）。
 */
export function compareEventStreamsStreaming(pack, local) {
    const packIterator = pack[Symbol.iterator]();
    const localIterator = local[Symbol.iterator]();
    let matched = 0;
    let packNext = packIterator.next();
    let localNext = localIterator.next();
    while (!packNext.done && !localNext.done && packNext.value === localNext.value) {
        matched += 1;
        packNext = packIterator.next();
        localNext = localIterator.next();
    }
    let packRest = 0;
    let packRestAllBookkeeping = true;
    for (let step = packNext; !step.done; step = packIterator.next()) {
        packRest += 1;
        if (packRestAllBookkeeping && !isBookkeepingLine(step.value))
            packRestAllBookkeeping = false;
    }
    let localRest = 0;
    let localRestAllBookkeeping = true;
    for (let step = localNext; !step.done; step = localIterator.next()) {
        localRest += 1;
        if (localRestAllBookkeeping && !isBookkeepingLine(step.value))
            localRestAllBookkeeping = false;
    }
    const base = { packEvents: matched + packRest, localEvents: matched + localRest };
    if (packRest === 0 && localRest === 0) {
        return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
    }
    if (packRest === 0) {
        if (localRestAllBookkeeping) {
            return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
        }
        return { verdict: 'localAhead', ...base, packAheadBy: 0, localAheadBy: localRest };
    }
    if (localRest === 0) {
        if (packRestAllBookkeeping) {
            return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
        }
        return { verdict: 'packAhead', ...base, packAheadBy: packRest, localAheadBy: 0 };
    }
    return {
        verdict: 'diverged',
        ...base,
        packAheadBy: packRest,
        localAheadBy: localRest,
        divergedAt: matched,
    };
}
/** 同一单元内多份日志的严重度顺序：分叉 > 本机更新 > 包更新 > 一致。 */
const VERDICT_RANK = {
    unreadable: 5,
    diverged: 4,
    localAhead: 3,
    packAhead: 2,
    identical: 1,
    new: 0,
};
/**
 * 同一会话单元可能有多份日志（不同 generation）。按文件相对路径逐一比，再取**最严重**的那条：
 * 用户关心的是「这一条导入会不会丢东西」，任一份分叉就必须说成会丢。
 */
export function aggregateSessionRows(unitId, diffs, title) {
    // 没有任何可比数据 ≠「本机没有同名会话」：new 的语义是后者，空输入只能是「读不出/没比过」。
    if (diffs.length === 0)
        return { unitId, verdict: 'unreadable', packEvents: 0, localEvents: 0 };
    let worst = diffs[0];
    let packEvents = 0;
    let localEvents = 0;
    let packAheadBy = 0;
    let localAheadBy = 0;
    let divergedAt;
    for (const diff of diffs) {
        packEvents += diff.packEvents;
        localEvents += diff.localEvents;
        packAheadBy += diff.packAheadBy;
        localAheadBy += diff.localAheadBy;
        if (divergedAt === undefined && diff.divergedAt !== undefined)
            divergedAt = diff.divergedAt;
        if (VERDICT_RANK[diff.verdict] > VERDICT_RANK[worst.verdict])
            worst = diff;
    }
    return {
        unitId,
        verdict: worst.verdict,
        packEvents,
        localEvents,
        ...(packAheadBy > 0 ? { packAheadBy } : {}),
        ...(localAheadBy > 0 ? { localAheadBy } : {}),
        ...(divergedAt !== undefined ? { divergedAt } : {}),
        ...(title !== undefined && title !== '' ? { title } : {}),
    };
}
/** 汇总计数（UI/报告只看这几个数字，逐条明细在 rows 里）。 */
export function countSessionVerdicts(rows) {
    const out = {
        new: 0, identical: 0, packAhead: 0, localAhead: 0, diverged: 0, unreadable: 0,
    };
    for (const row of rows)
        out[row.verdict] += 1;
    return out;
}
/**
 * 「导入会覆盖掉本机会话内容」的条数与事件总数（确认页必须把它说出来的那句数字）。
 *
 * 口径：localAhead + diverged 两类 —— 它们的共同点就是**本机有包内没有的内容**。
 */
export function overwriteExposure(rows) {
    let units = 0;
    let events = 0;
    for (const row of rows) {
        if (row.verdict !== 'localAhead' && row.verdict !== 'diverged')
            continue;
        units += 1;
        events += row.localAheadBy ?? 0;
    }
    return { units, events };
}
/**
 * 与 {@link compareEventStreamsStreaming} **逐字段等价**的异步版本（2026-11，P3）。
 *
 * 为什么需要：会话日志现在可以直接从**磁盘**流式解码（导入侧旁路文件、本机同名日志），
 * 迭代器是异步的。判定逻辑与同步版完全一致 —— 公共前缀逐条比，其余只数数并判定 bookkeeping。
 */
export async function compareEventStreamsStreamingAsync(pack, local) {
    const packIterator = pack[Symbol.asyncIterator]();
    const localIterator = local[Symbol.asyncIterator]();
    let matched = 0;
    let packNext = await packIterator.next();
    let localNext = await localIterator.next();
    while (!packNext.done && !localNext.done && packNext.value === localNext.value) {
        matched += 1;
        packNext = await packIterator.next();
        localNext = await localIterator.next();
    }
    let packRest = 0;
    let packRestAllBookkeeping = true;
    for (let step = packNext; !step.done; step = await packIterator.next()) {
        packRest += 1;
        if (packRestAllBookkeeping && !isBookkeepingLine(step.value))
            packRestAllBookkeeping = false;
    }
    let localRest = 0;
    let localRestAllBookkeeping = true;
    for (let step = localNext; !step.done; step = await localIterator.next()) {
        localRest += 1;
        if (localRestAllBookkeeping && !isBookkeepingLine(step.value))
            localRestAllBookkeeping = false;
    }
    const base = { packEvents: matched + packRest, localEvents: matched + localRest };
    if (packRest === 0 && localRest === 0) {
        return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
    }
    if (packRest === 0) {
        if (localRestAllBookkeeping) {
            return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
        }
        return { verdict: 'localAhead', ...base, packAheadBy: 0, localAheadBy: localRest };
    }
    if (localRest === 0) {
        if (packRestAllBookkeeping) {
            return { verdict: 'identical', ...base, packAheadBy: 0, localAheadBy: 0 };
        }
        return { verdict: 'packAhead', ...base, packAheadBy: packRest, localAheadBy: 0 };
    }
    return {
        verdict: 'diverged',
        ...base,
        packAheadBy: packRest,
        localAheadBy: localRest,
        divergedAt: matched,
    };
}
//# sourceMappingURL=session-compare.js.map