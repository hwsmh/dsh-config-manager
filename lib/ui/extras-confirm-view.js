/** 单元在当前选择里是否被选中（分区放行 + 未被排除）。 */
function unitSelected(selection, section, unitId) {
    return selection.sections.includes(section) && !selection.excluded.includes(unitId);
}
/**
 * 把「新勾选的整树单元」从 prev/next 两个选择上算出来。
 *
 * 返回 `null` = 这次变更不需要确认。`sections` 必须先于选择状态传入（单元与分区的对应关系
 * 只在分区模型里），组件不得自己反查。
 */
export function newlyConfirmedUnits(sections, prev, next) {
    const units = [];
    for (const section of sections) {
        for (const unit of section.units) {
            const needsConfirm = unit.needsConfirm;
            if (needsConfirm === undefined)
                continue;
            const was = unitSelected(prev, section.section, unit.id);
            const is = unitSelected(next, section.section, unit.id);
            if (was || !is)
                continue;
            units.push({
                section: section.section,
                unitId: unit.id,
                label: unit.label,
                fileCount: needsConfirm.fileCount,
                sizeBytes: needsConfirm.sizeBytes,
            });
        }
    }
    if (units.length === 0)
        return null;
    return {
        units,
        fileCount: units.reduce((sum, u) => sum + u.fileCount, 0),
        sizeBytes: units.reduce((sum, u) => sum + u.sizeBytes, 0),
    };
}
/**
 * 单元徽章的判定：`needsConfirm` 存在 ⇒ 这一行的勾选**不等于**「一个条目」，
 * 界面必须就地说明「整棵树 / N 文件 / M 字节」，不能等用户点了才在弹窗里第一次看到事实。
 */
export function confirmBadgeOf(unit) {
    const needsConfirm = unit.needsConfirm;
    return needsConfirm === undefined ? null : { fileCount: needsConfirm.fileCount, sizeBytes: needsConfirm.sizeBytes };
}
/**
 * 取消这次勾选（弹窗被取消时把选择退回去）。
 *
 * 为什么不用「传回 prev」：用户在弹窗打开期间可能已经改动过别的分区（选择器是受控组件，
 * 但一次弹窗只拦一次 onChange），整份回退会把那段无关改动一起抹掉。这里只把**本次要授权的
 * 那些单元 id** 重新排除，其余保持 next —— 语义是「这棵树不勾了」，不是「撤销刚才所有操作」。
 */
export function revertConfirmedSelection(next, prompt) {
    const excluded = new Set(next.excluded);
    for (const unit of prompt.units) {
        // 分区本身若在本次被整块勾上，退回去就是把单元放进 excluded（分区留勾选，单元不勾）
        if (next.sections.includes(unit.section))
            excluded.add(unit.unitId);
    }
    return { sections: [...next.sections], excluded: [...excluded] };
}
//# sourceMappingURL=extras-confirm-view.js.map