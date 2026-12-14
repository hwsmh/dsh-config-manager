/**
 * `extras` 的 Error 项分两类，判据来自**适配器的产出形状**，不重算规则：
 *  - 结构问题：`target` 缺省（路径本身不合法，`utils/paths.ts` 的围栏拒了它，没有可写的 ref）；
 *  - 敏感文件：`target.ref` 存在（路径合法、但整文件即秘密）。
 *
 * 非 `extras` 分区的 Error 项一律按「结构不可写」看待：它们同样永不进盘（执行侧拦），
 * 差别只在原因文案，而 `buildImportGaps` 对它们产的是同一个桶（`skipped`），分桶口径一致。
 */
function readOnlyReasonOf(item) {
    if (item.adapter !== 'extras')
        return 'unwritable';
    const ref = item.target?.ref;
    return ref !== undefined && ref !== '' ? 'sensitive' : 'unwritable';
}
/**
 * 只读项在界面上的那一行文本：有路径用路径，没有就退回宿主给的描述（结构问题没有 ref）。
 *
 * 单独成函数是为了让渲染点只有**一处** `redact()` 包装（源码守卫按渲染点登记，
 * 见 `src/client/common/plan-text-redaction.test.ts` 的 import-extras-readonly-text）。
 */
export function readOnlyItemText(item) {
    return item.path === undefined ? item.description : item.path;
}
/** 计划里「只展示、永不可写」的项（`kind:'Error'`；顺序保持计划顺序）。 */
export function readOnlyPlanItems(plan) {
    if (plan === null || plan === undefined)
        return [];
    const out = [];
    for (const item of plan.items) {
        if (item.kind !== 'Error')
            continue;
        const ref = item.target?.ref;
        out.push({
            itemId: item.id,
            section: item.adapter,
            ...(ref !== undefined && ref !== '' ? { path: ref } : {}),
            reason: readOnlyReasonOf(item),
            description: item.description,
        });
    }
    return out;
}
//# sourceMappingURL=import-extras-view.js.map