import { isRecord } from '../utils/guards.js';
/** 按 API 形状探测会话存储基线：有 `open` → handle；只有 `readFrom`/`append` → legacy；都没有 → unknown。 */
export function sessionPersistenceShapeOf(service) {
    if (!isRecord(service))
        return 'unknown';
    if (typeof service['open'] === 'function')
        return 'handle';
    if (typeof service['readFrom'] === 'function' || typeof service['append'] === 'function')
        return 'legacy';
    return 'unknown';
}
/**
 * 把一个列举元素归一成 header 视图（**两种基线形状都认**）。
 *
 * 认不出 id → undefined：这是「读侧兼容失败」的唯一信号，调用方必须**响亮处理**
 * （记日志 / 抛错），绝不当成「本机没有会话」。
 */
export function normalizeListedSession(element) {
    if (!isRecord(element))
        return undefined;
    const nested = isRecord(element['header']) ? element['header'] : undefined;
    // handle 形态 = header 在 element.header；legacy 形态 = header 字段平铺在元素上。
    // header 存在但取不出 id 时回落元素自身（两种都取不到才算解析失败 —— 不猜）。
    const source = nested !== undefined && typeof nested['id'] === 'string' && nested['id'] !== '' ? nested : element;
    const id = source['id'];
    if (typeof id !== 'string' || id === '')
        return undefined;
    const rawParent = source['parentSession'] ?? source['parentSessionId'];
    const parent = typeof rawParent === 'string' && rawParent !== '' ? rawParent : undefined;
    return { id, origin: source['origin'], raw: source, ...(parent !== undefined ? { parent } : {}) };
}
/** 用途 → 字典键（本仓纪律：文案只做「原因 → 字典键」映射，禁止渲染裸枚举）。 */
export const SESSION_STORE_PURPOSE_KEY = {
    reindexSessionHeader: 'host.sessionStorePurposeReindex',
    parentRelations: 'host.sessionStorePurposeParentRelations',
    rewindWorkspaceAttach: 'host.sessionStorePurposeRewindAttach',
};
/**
 * 父子关系缓存的 TTL（毫秒）。
 *
 * 取值依据：`sessionPersistence.list()` 在真机上约 **0.7 s**，而 `/export-preview` 每次都要它；
 * 父子关系只在「有新子代理会话」时变化，几秒陈旧对选择器的「勾父带子 / 勾子带父」联动毫无影响。
 * 取 5 s：连续打开/刷新选择器都在同一窗口内命中，同时保证新会话最多 5 s 后就能被联动识别。
 *
 * F-1：缓存里只放**成功结果** —— 列举失败/形状识别失败走 `parentRelations()` 的抛错路径，
 * 由 ttl-cache 的「失败不缓存」语义保证下一次调用立刻重试；
 * 不再把失败吞成空 Map（那会被缓存整整 5 s，正是「静默失效」的放大器）。
 */
export const PARENT_RELATIONS_CACHE_TTL_MS = 5_000;
/**
 * `ancestorSessionIds` 的上溯深度上限。
 *
 * 取 8：DSH 的子代理树实际深度是个位数（`delegationDepth`），8 层足够覆盖「子代理的子代理」；
 * 上限 + 环保护一道，保证异常数据（自指 / 环）不会把回退路径卡死。
 */
export const ANCESTOR_LOOKUP_MAX_DEPTH = 8;
/** 归位失败时给调用方的 warning 串（稳定前缀 + 具体理由码）。 */
export const WORKSPACE_ATTACH_FAILED_PREFIX = 'workspace-attach-failed';
/**
 * 归位失败后的重试次数与间隔（毫秒）。
 *
 * 为什么需要（真机 2026-10-17/10-12）：fork 返回时子会话刚由 `agents.create` 建好，
 * DSH 侧的会话索引 / 持久化列举可能还没就绪 —— 与「目录根本不存在」这类终结性失败不同，
 * 这是**时序性**失败。归位本身幂等（`attachSession` 自查成员名单、`mutate` 空操作即不改写），
 * 因此重试零副作用；不重试则子会话永久停在侧栏「未分组」。
 */
export const WORKSPACE_ATTACH_ATTEMPTS = 2;
export const WORKSPACE_ATTACH_RETRY_DELAY_MS = 200;
/** 归位诊断文件的相对路径（相对插件数据根；只在**失败**时追加一行 JSON）。 */
export const WORKSPACE_ATTACH_DIAGNOSTIC_REL = 'logs/rewind-workspace-attach.jsonl';
/**
 * DSH 官方 fork 在「子会话已创建、但 `workspace.attachSession` 失败」时抛的错误码。
 *
 * 依据 DSH 源码：`dsh-api-session-controller/lib/index.js` L829-836 抛
 * `new RemoteError('session/workspace-attach-failed', …, { sessionId: childId, workspaceId })`。
 */
export const WORKSPACE_ATTACH_FAILED_ERROR_CODE = 'session/workspace-attach-failed';
/**
 * 从官方 fork 的 `session/workspace-attach-failed` 错误里取回**已经创建好的子会话 id**。
 *
 * 字段名**不是猜的** —— DSH 自己的客户端就是这么取的（同款姿势）：
 * `dsh-api-session-controller/lib/client.js` L3013-3015 的 `workspaceAttachSessionId(error)`：
 *   `error.code === 'session/workspace-attach-failed' ? error.details.sessionId : undefined`
 * 错误类是 `dsh-typert-protocol/lib/index.js` L11-28 的 `RemoteError`（`code` + `details`；
 * DSH 明文规定「判别只按 code，never by instanceof」，故这里也只按 `code`，不 import 那门包）。
 *
 * 形状不符（不是对象 / code 不是这个 / 没有 details.sessionId / 空串）一律 undefined ——
 * 调用方据此**保持现状**报 fork-failed，绝不假装成功、也绝不猜别的字段名。
 */
export function workspaceAttachFailureChildId(error) {
    if (error === null || typeof error !== 'object')
        return undefined;
    const code = error.code;
    if (code !== WORKSPACE_ATTACH_FAILED_ERROR_CODE)
        return undefined;
    const details = error.details;
    if (details === null || typeof details !== 'object')
        return undefined;
    const sessionId = details.sessionId;
    return typeof sessionId === 'string' && sessionId !== '' ? sessionId : undefined;
}
/**
 * 归位失败 → warning 串；成功 → undefined。
 *
 * 为什么是「前缀:理由码」而不是新字段：`RollbackForkSeam`（core/types.ts，本任务 scope 外）的返回
 * 形状只有 `{ childSessionId, warning? }`，warning 是**唯一**能把具体理由带到调用方的通道；
 * core 只判「非空」并落成 `rollback.guidance.sessionNotAttached`（界面如实上屏），
 * 前缀保持稳定以便既有 grep / 诊断脚本继续命中。
 */
export function workspaceAttachWarningOf(outcome) {
    return outcome.ok ? undefined : WORKSPACE_ATTACH_FAILED_PREFIX + ':' + outcome.reason;
}
/**
 * 目录同一性比较用的折叠（**只在 `resolveByPath` 拿不到时的回落档**使用）。
 *
 * 分隔符统一为 `/`；win32 大小写不敏感（Windows 路径大小写等价）。
 * 注意：本函数只比较**两侧都经 realpath 规范化**过的路径 —— 绝不拿「原样 cwd」与「规范 path」直接比，
 * 那正是真机 2026-10-12 的根因（工作区 path 经 `realpathNormalize`、会话头 cwd 是原样字符串）。
 */
export function foldWorkspacePath(value) {
    const unified = value.replace(/\\/g, '/');
    return process.platform === 'win32' ? unified.toLowerCase() : unified;
}
/** 工作区记录的稳定 id（形状不符 → undefined；只作诊断/日志，不参与判定）。 */
export function workspaceRecordIdOf(record) {
    const id = record['id'];
    return typeof id === 'string' && id !== '' ? id : undefined;
}
/** 该记录是否把某会话算作成员（`sessionIds` 非数组 = 形状不符，不算成员）。 */
export function recordHasMember(record, sessionId) {
    const sessionIds = record['sessionIds'];
    return Array.isArray(sessionIds) && sessionIds.includes(sessionId);
}
//# sourceMappingURL=host-session-shapes.js.map