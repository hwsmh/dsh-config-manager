import { objectListCorrupt, objectListMissing } from './errors.js';
/** ok 结果构造器。 */
export function listOk(objects) {
    return { kind: 'ok', objects };
}
/** missing 结果构造器。 */
export function listMissing() {
    return { kind: 'missing' };
}
/** corrupt 结果构造器。 */
export function listCorrupt(reason, detail) {
    return { kind: 'corrupt', reason, detail };
}
/**
 * 把三态压成冻结契约的数组返回：ok → 数组；其余两态 → 抛错（带稳定 code）。
 *
 * providerId 只用于报错文案与 code 归属，不参与判定。
 */
export function listOrThrow(providerId, prefix, outcome) {
    if (outcome.kind === 'ok')
        return outcome.objects;
    if (outcome.kind === 'missing')
        throw objectListMissing(providerId, prefix);
    throw objectListCorrupt(providerId, prefix, `${outcome.reason}: ${outcome.detail}`);
}
/** 按逻辑 key 前缀过滤（调用方可能只想看某个子命名空间）。 */
export function filterByPrefix(objects, prefix) {
    if (prefix === '')
        return [...objects];
    return objects.filter((o) => o.key.startsWith(prefix));
}
/**
 * 判断一个字节序列是否是「目录/索引不存在」的**确证**。
 *
 * 只认明确的 not-found 语义；超时、认证失败、5xx 一律不算 —— 那是「不知道」，
 * 归入可重试错误而不是 missing（R-03 的反面：把读不出当不存在）。
 */
export function isDefiniteMissingStatus(status) {
    return status === 404 || status === 410;
}
//# sourceMappingURL=listing.js.map