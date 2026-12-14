export class ConflictCollector {
    plan;
    decisions = new Map();
    constructor(plan) {
        this.plan = plan;
    }
    /** 需要用户决策的冲突项（kind === 'Conflict'） */
    get conflicts() {
        return this.plan.items.filter((i) => i.kind === 'Conflict');
    }
    /**
     * 「不含需逐项确认项」的冲突集合：**排除 `severity === 'error'`**（计划 §3p.1）。
     *
     * 为什么排除：`severity:'error'` 在冲突集合里只有一种来源 —— `extras` 危险目标（写下去会改
     * 启动行为 / 会被执行）。敏感文件名**不在这里**：它们是 `kind:'Error'`（计划阶段被
     * `isSensitiveFileName` 判成只读错误，永不写），连 `conflicts` 都进不来。
     * **自 2026-11-28 起危险目标重新是可决策项**（`kind:'Conflict'`）：
     * 决策页顶部批量按钮显式带 `includePerItem:true` 才覆盖它们，本 getter 只保留「默认作用面」
     * 这一层语义（其它调用方行为不变），不再表达「不可决策」。逐项 `resolve()` 不受影响。
     */
    get batchEligible() {
        return this.conflicts.filter((i) => i.severity !== 'error');
    }
    /** 设置某项决策；未出现在冲突列表中的 id 忽略并返回 false */
    resolve(itemId, resolution) {
        if (!this.conflicts.some((i) => i.id === itemId))
            return false;
        this.decisions.set(itemId, resolution);
        return true;
    }
    /** 批量决策（keepCurrent / useImported）—— P0-③ 批量操作。
     *
     *  默认作用面 = `batchEligible`（排除 `severity:'error'`）；`opts.includePerItem === true` 时
     *  作用面 = **全部**冲突项 —— 决策页顶部「全部…」按钮的语义：**用户明确点击**才覆盖危险目标
     *  （2026-11-28 拍板）。写入仍按逐项 resolution 走（`decidedBy:'item'`），不靠
     *  `strategy:'replace'` 隐式放行；逐项确认仍是最小粒度。返回实际决策的项数。 */
    resolveAll(resolution, opts) {
        const scope = opts?.includePerItem === true ? this.conflicts : this.batchEligible;
        return this.resolveMany(scope.map((i) => i.id), resolution);
    }
    /** 只对给定 id 决策（组内批量用）：未知 / 重复 id 忽略，返回实际决策数。 */
    resolveMany(ids, resolution) {
        const known = new Set(this.conflicts.map((i) => i.id));
        const seen = new Set();
        let applied = 0;
        for (const id of ids) {
            if (!known.has(id) || seen.has(id))
                continue;
            seen.add(id);
            this.decisions.set(id, resolution);
            applied += 1;
        }
        return applied;
    }
    /** 单项当前决策（未决策返回 null） */
    decisionOf(itemId) {
        return this.decisions.get(itemId) ?? null;
    }
    /** 仍未解决（review 或未决策）的冲突项 */
    unresolved() {
        return this.conflicts.filter((i) => {
            const d = this.decisions.get(i.id);
            return d === undefined || d === 'review';
        });
    }
    get hasUnresolved() {
        return this.unresolved().length > 0;
    }
    /** 转 core 决策表（供 createImportPlan / executeImportPlan 使用） */
    toResolutions() {
        const out = {};
        for (const [id, res] of this.decisions)
            out[id] = res;
        return out;
    }
    /** 构造视图项列表（React 绑定用）：含当前/导入摘要占位 */
    viewItems() {
        return this.conflicts.map((item) => ({
            item,
            currentSummary: item.detail?.split('\n')[0],
            importedSummary: undefined,
            resolution: this.decisionOf(item.id),
            // 危险目标（含可执行面）：界面单独成组并放到最后，逐项选边；组内批量走 resolveMany
            requiresPerItem: item.severity === 'error',
        }));
    }
}
//# sourceMappingURL=conflict-view.js.map