/**
 * 同步进度投影（WS-F 项 3「真实进度」）—— 纯函数：无 IO、无 i18n、无 React。
 *
 * 计划 §11 R2 是硬约束：**界面不得自算百分比**。本模块只做三件事，每一件都不允许界面替引擎做算术：
 *
 * 1. 把引擎给的 `progress` 折成可渲染的**条形状态**（determinate / indeterminate / settled）——
 *    「已终态但引擎没给比例」与「进行中但比例未知」在界面上必须说两句不同的话，不能都画成 0%。
 * 2. `percent` **只由 `ratio` 折出**（`Math.round(ratio * 100)`）。`ratio === null` 时恒为 null，
 *    哪怕 `done=3 / total=10` 就在手边也**不除**：`read-models.ts` 已经把 `ratio` 算好出口，
 *    这里再除一次等于给界面开第二条算路口子，第三次就会有人按「已完成任务数」加权自算总进度。
 * 3. 越界（`ratio < 0` 或 `ratio > 1`）**不悄悄夹好**：`percent` 按边界显示，但 `outOfRange`
 *    置真，界面必须把「引擎给了非法比例」这句说出来。夹起来修好 = 把引擎的 bug 藏进视觉。
 *
 * 这一层给出的是**已经定稿的数字**，组件那边只剩「宽度 = percent%」可做（结构性测试钉死）。
 */
/**
 * 比例 → 百分比。**入参只有 ratio**：
 * 这个签名本身就是约束 —— 想自算就得先改签名，改签名会撞上 `progress-view.test.ts` 的钉子。
 */
export function ratioToPercent(ratio) {
    if (ratio === null)
        return { percent: null, outOfRange: false };
    if (!Number.isFinite(ratio))
        return { percent: null, outOfRange: true };
    const clamped = Math.min(1, Math.max(0, ratio));
    return { percent: Math.round(clamped * 100), outOfRange: ratio < 0 || ratio > 1 };
}
/** 任务进度 + 终态标记 → 条形状态。 */
export function projectBarState(progress, terminal) {
    const fallback = terminal ? 'settled' : 'indeterminate';
    if (progress === null)
        return { state: fallback, percent: null, outOfRange: false };
    const { percent, outOfRange } = ratioToPercent(progress.ratio);
    if (percent === null)
        return { state: fallback, percent: null, outOfRange };
    return { state: 'determinate', percent, outOfRange };
}
/** 计划时刻 + 现在 → 倒计时。 */
export function describeCountdown(iso, nowIso) {
    if (iso === null)
        return { kind: 'none' };
    const target = Date.parse(iso);
    const now = Date.parse(nowIso);
    if (!Number.isFinite(target) || !Number.isFinite(now))
        return { kind: 'invalid' };
    const delta = target - now;
    if (delta <= 0)
        return { kind: 'due' };
    if (delta < 60_000)
        return { kind: 'seconds' };
    return { kind: 'minutes', value: Math.ceil(delta / 60_000) };
}
/** row → 渲染视图。`nowIso` 由装配层给（测试可钉死）。 */
export function projectTaskProgress(row, nowIso) {
    return {
        taskId: row.id,
        phase: row.phase,
        state: row.state,
        partial: row.partial,
        terminal: row.terminal,
        attempts: row.attempts,
        bar: projectBarState(row.progress, row.terminal),
        done: row.progress === null ? 0 : row.progress.done,
        total: row.progress === null ? 0 : row.progress.total,
        hasProgress: row.progress !== null,
        retry: describeCountdown(row.nextAttemptAt, nowIso),
        error: row.error,
        paused: row.paused,
        canCancel: row.canCancel,
        canPause: row.canPause,
        canResume: row.canResume,
        log: row.log,
    };
}
/** 多行 → 渲染视图（顺序沿用数据面的确定性排序，不再重排）。 */
export function projectTaskProgressRows(rows, nowIso) {
    return rows.map((row) => projectTaskProgress(row, nowIso));
}
/** 行集 → 条数摘要。 */
export function summarizeProgress(rows) {
    let running = 0;
    let partial = 0;
    let failed = 0;
    let settled = 0;
    for (const row of rows) {
        if (row.partial)
            partial += 1;
        if (row.terminal)
            settled += 1;
        else
            running += 1;
        if (row.phase === 'failed' || row.state === 'failed' || row.state === 'dead')
            failed += 1;
    }
    return { total: rows.length, running, partial, failed, settled };
}
//# sourceMappingURL=progress-view.js.map