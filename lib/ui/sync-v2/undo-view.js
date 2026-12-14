/** 是否存在可执行的恢复或删除项：全 skipped 的计划不允许点「确认撤销」。 */
export function canApplyUndoPlan(plan) {
    if (plan === null)
        return false;
    return plan.counts.restore + plan.counts.delete > 0;
}
/** 跳过原因 → 同步字典键（闭集，漏项编译期报错）。 */
export const UNDO_SKIP_REASON_KEYS = {
    'moved-on': 'undo.skipMovedOn',
    missing: 'undo.skipMissing',
    conflict: 'undo.skipConflict',
    'not-recreatable': 'undo.skipNotRecreatable',
};
/** 是否是三段式执行被盘面变更拒绝（409 plan-changed）。 */
export function isUndoPlanChanged(answer) {
    return answer.reason === 'invalid-request' && answer.detail === 'plan-changed';
}
/** 格式化事务路径摘要：最多展示前 2 条路径，超出返回剩余数。 */
export function summarizeUndoTxPaths(paths, objectCount) {
    const shown = paths.slice(0, 2);
    const moreCount = Math.max(0, objectCount - shown.length);
    return { preview: shown.join(' · '), moreCount };
}
//# sourceMappingURL=undo-view.js.map