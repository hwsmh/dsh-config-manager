/**
 * Sync 2.0 数据面：诚实信封（WS-G）。
 *
 * 背景：计划 §11.2 把「审计 §3.3 的 7 个缺失端点」派给 WS-G，而 Sync 2.0 的**引擎**
 * （任务队列 `TaskQueue` / 设备注册表 / 差异引擎 / 合并与撤销器）此刻尚未落地
 * （`src/sync/v2/` 只有 contracts + model + core + providers + security）。
 * 于是这 7 个端点今天唯一诚实的答案是「我说不出」，而不是「空数组」「0」「0%」。
 *
 * 本模块因此把两种答案做成**不可互换**的类型：
 *
 * - `SyncV2Available`：`available: true` + `data` —— 引擎给出的真实数据。
 *   `data` 是空数组/全零也照样是真实数据（「我查过，确实没有」）。
 * - `SyncV2Unavailable`：`available: false` + `reason` —— 我说不出为什么，`data` **不存在**。
 *
 * 因为 `data` 只出现在 available 分支，任何「把 unavailable 当空列表渲染」的写法都会在
 * 编译期失败，而不是在界面上变成一句静默的「暂无数据」。
 *
 * 铁律（WS-G brief）：不许编造数据、不许假百分比、不许把「没有」写成空数组了事。
 */
/** 本构建里「说不出」的全部原因。每个都是机器码：文案由 UI 侧字典映射，绝不在数据面拼人话。 */
export const SYNC_V2_UNAVAILABLE_REASONS = [
    /** 产出该数据的 v2 引擎模块在本构建里不存在（队列 / 设备表 / 差异引擎 / 撤销器）。 */
    'engine-not-implemented',
    /** 状态文件存在但读不出（非 ENOENT 的 errno、形状不符）——**绝不**与「不存在」混同（R-03 同口径）。 */
    'state-unreadable',
    /** 取值超过宿主墙钟上限（只读端点必须有界，超时要能被识别成可重试，而不是空数据）。 */
    'timeout',
    /** 请求参数非法（缺字段、类型错、path 不满足 `<DSH_HOME>` 相对 POSIX 形状）。 */
    'invalid-request',
    /** 引擎明确回答「没有这条记录」（任务 id / 冲突 path）——**不是**「我不知道」。 */
    'not-found',
];
/* ------------------------------------------------------------ 状态盘面探测 */
/** 计划 §6.4 冻结的状态根目录名（挂在档案同步作用域目录下 → `<syncDir>/v2`）。 */
export const SYNC_V2_STATE_DIRNAME = 'v2';
/** 计划 §6.4 冻结的任务队列落盘文件名。 */
export const SYNC_V2_TASKS_FILE = 'tasks.json';
/** 计划 §6.4 冻结的任务日志追加文件名（`recover()` 的重放来源）。 */
export const SYNC_V2_TASKS_JOURNAL_FILE = 'tasks.journal.jsonl';
/** 构造「有数据」。`state` 只在调用方真的探过盘时传入。 */
export function available(data, state) {
    return state === undefined ? { available: true, data } : { available: true, data, state };
}
/** 构造「说不出」。 */
export function unavailable(reason, extra = {}) {
    const answer = { available: false, reason };
    if (extra.detail !== undefined)
        answer.detail = extra.detail;
    if (extra.state !== undefined)
        answer.state = extra.state;
    return answer;
}
/** 判别函数：写成谓词，`if (!isAvailable(answer)) return` 之后 `answer.data` 才可读。 */
export function isAvailable(answer) {
    return answer.available;
}
/**
 * 引擎用来表达「这条记录不存在」的唯一方式 —— 定义在零依赖的
 * `src/sync/v2/view-types.ts`（实现层不得 import 界面层），此处 re-export 保持既有导入名。
 */
export { SyncV2NotFoundError } from '../../sync/v2/view-types.js';
//# sourceMappingURL=availability.js.map