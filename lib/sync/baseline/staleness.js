import { normalizeUnlandedSections } from './unlanded-shape.js';
/**
 * 过期阈值：某分区**连续未落地轮数 ≥ 2** 才算基线过期。
 *
 * 为什么不是 1：单独一轮未落地是正常重试路径（写失败 / 插件装不上，下一轮就会重来），把它报成
 * 「基线过期」只是噪声；连续两轮则说明这个分区**根本没在往前推**，基线必然停在旧版本上。
 */
export const BASELINE_STALE_MIN_ROUNDS = 2;
/**
 * 判定基线是否过期。
 *
 * 纯函数：不读盘、不写盘、不改入参。
 */
export function evaluateBaselineStaleness(input) {
    const rounds = collectRounds(input);
    if (rounds.length === 0)
        return decide('unknown', [], 0, 0);
    const trailing = trailingUnlandedRounds(rounds);
    const sections = [...trailing.entries()]
        .filter(([, count]) => count >= BASELINE_STALE_MIN_ROUNDS)
        .map(([id, count]) => ({ id, rounds: count }))
        .sort((a, b) => (a.rounds !== b.rounds ? b.rounds - a.rounds : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const maxRounds = trailing.size === 0 ? 0 : Math.max(...trailing.values());
    if (sections.length > 0)
        return decide('stale', sections, maxRounds, rounds.length);
    // 没到阈值：只有在「窗口够长」或「最近一轮就干净」时才算证明。否则是**未知** ——
    // 窗口比阈值短且里面有未落地分区时，无法区分「这是第一轮」与「历史上还有，只是没观测到」。
    const proven = maxRounds === 0 || rounds.length >= BASELINE_STALE_MIN_ROUNDS;
    return decide(proven ? 'fresh' : 'unknown', [], maxRounds, rounds.length);
}
/**
 * 整理出参与判定的轮次（每轮 = 已归一化的分区清单）。
 *
 * 归一化复用 `unlanded.ts` 的 `normalizeUnlandedSections`（去空、去重、排序）：判定和记账必须
 * 认同一份口径，否则人工编辑过的 `sync-state.json` 会让两边数出不同的轮数。
 */
function collectRounds(input) {
    const list = input.rounds;
    if (Array.isArray(list) && list.length > 0) {
        return list.map((round) => normalizeUnlandedSections(round.unlandedSections));
    }
    if (input.state !== undefined && input.state !== null) {
        return [normalizeUnlandedSections(input.state.unlandedSections)];
    }
    return [];
}
/**
 * 每个分区**从最近一轮往前**连续未落地的轮数。
 *
 * 只统计「最近一轮就在里面」的分区：中间断一轮，该分区的计数就定稿并在候选里出局（后面再出现也
 * 不复活）。少了这条，历史上零散出现过的分区会被累加成一个假的连续段，反而把噪声报成过期。
 */
function trailingUnlandedRounds(rounds) {
    const result = new Map();
    const live = new Set(rounds[rounds.length - 1] ?? []);
    for (const id of live)
        result.set(id, 1);
    for (let i = rounds.length - 2; i >= 0; i--) {
        const ids = new Set(rounds[i] ?? []);
        for (const id of [...live]) {
            if (ids.has(id))
                result.set(id, (result.get(id) ?? 0) + 1);
            else
                live.delete(id);
        }
    }
    return result;
}
/** 统一出口：保证三档的 summary 字段形状一致（少一个字段就会让调用方各写一套 fallback）。 */
function decide(status, sections, maxRounds, roundCount) {
    return {
        stale: status === 'stale' ? true : status === 'fresh' ? false : undefined,
        sections,
        summary: { status, rounds: roundCount, threshold: BASELINE_STALE_MIN_ROUNDS, maxRounds },
    };
}
//# sourceMappingURL=staleness.js.map