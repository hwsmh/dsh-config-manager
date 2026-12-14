/**
 * Sync 2.0 数据面：引擎与界面之间的零依赖视图类型（WS-H）。
 *
 * 为什么单独一层：`src/sync/v2/**` 是引擎实现层，`src/ui/**` 是界面层。实现层直接 import
 * 界面层会让依赖方向倒挂（depcruise `impl-layers-no-ui-no-react`）。这些形状只描述端口与
 * 视图之间交换的数据，既不碰 node 内置模块也不碰 React，因此放在两层之间。
 *
 * 本文件只允许 import `contracts.ts` 与 `src/schema/types.ts` 的纯类型（后者是 contracts.ts
 * 自己也用的同一份纯类型，零运行时）；不得 import `src/ui/**`、`src/client/**`、node 模块或
 * React。既有导出名由 `src/ui/sync-v2/` 两个模块 re-export，引用点不变。
 */
/* ------------------------------------------------------------------ 差异 */
/**
 * 计划 §10 A7 的差异类（分类由引擎做，路由只负责结构与计数）。
 *
 * `unknown` = 引擎无法判定该路径的差异（读不出 / 形状不符）。它必须能与「无差异」区分开：
 * 前者在 `byClass` 里以非零计数出现，后者根本不产条目。
 */
export const SYNC_V2_DIFF_CLASSES = ['local-only', 'remote-only', 'both', 'new', 'conflict', 'unknown'];
/**
 * 纯 JS 确定性冲突裁决指纹（零 Node 依赖，engine / route / ui 共用）。
 *
 * 覆盖 `path` + `reason` + 三侧 hash：任一侧变化即产生新 `planId`，
 * 写门内重算比对即可拦住把旧确认套到新盘面（HTTP 409 `plan-changed`）。
 */
export function computeConflictPlanId(input) {
    const text = [
        `P:${input.path}`,
        `R:${input.reason}`,
        `A:${input.ancestorHash ?? 'null'}`,
        `L:${input.localHash ?? 'null'}`,
        `M:${input.remoteHash ?? 'null'}`,
    ].join('\n');
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    return `conflict-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
/**
 * 纯 JS 确定性撤销计划指纹（零 Node 依赖，engine / route / ui 共用）。
 *
 * 覆盖 `txId` + 排序后的 `restores` / `deletions` / `skipped`：盘面一旦变化（某个路径变为 `moved-on` 或 hash 改变），
 * `planId` 必然变化，写门内重算比对即可拦住过期确认。
 */
export function computeUndoPlanId(plan) {
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const parts = [`tx:${plan.txId}`];
    const restores = [...plan.restores].sort((a, b) => cmp(a.path, b.path));
    for (const r of restores) {
        parts.push(`R:${r.path}:${r.expectedCurrentHash ?? 'null'}:${r.bytes === undefined ? 'null' : String(r.bytes.byteLength)}`);
    }
    const deletions = [...plan.deletions].sort((a, b) => cmp(a.path, b.path));
    for (const d of deletions) {
        parts.push(`D:${d.path}:${d.expectedCurrentHash ?? 'null'}`);
    }
    const skipped = [...plan.skipped].sort((a, b) => cmp(a.path, b.path));
    for (const s of skipped) {
        parts.push(`S:${s.path}:${s.reason}`);
    }
    const text = parts.join('\n');
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    return `undo-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
/* ------------------------------------------------------------------ 缺失 */
/**
 * 引擎用来表达「这条记录不存在」的唯一方式。
 *
 * 为什么要有独立错误类：`not-found` 与 `state-unreadable` 在界面上是两句完全不同的话
 * （「没有这条任务」vs「状态读不出，请重试」）。同理，端口**不得**用 `undefined` /
 * 空对象表示不存在 —— 那会在类型上退化成「有数据」。
 */
export class SyncV2NotFoundError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SyncV2NotFoundError';
    }
}
//# sourceMappingURL=view-types.js.map