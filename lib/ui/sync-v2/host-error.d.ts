import type { SyncV2UnavailableReason } from './availability.ts';
/** 客户端分流用的顶类：决定「界面上给什么处置」，不是给人看的文案。 */
export type HostErrorKind = 
/**
 * 锁被**活着的写操作**短暂占用：持有者释放后重试成功概率高。
 *
 * 判据只许来自 `code`（`mutation-locked`）——**不许**依据锁 age / heartbeat / 进程存活去猜：
 * 客户端在 423 处只拿得到 `{error, code}`，那些证据根本不在手上。
 */
'retryable-now'
/**
 * 被挡住且**等不会好**：残留锁 / SAFE MODE / 锁不可用 / 未收敛事务，
 * 以及**任何未知 code**（fail-closed，见 `describeHostError`）。
 */
 | 'blocked'
/** 401 / 403 */
 | 'auth'
/** 404 */
 | 'not-found'
/** 409 */
 | 'conflict'
/** 其余 4xx（参数不合法等） */
 | 'client'
/** 5xx */
 | 'server'
/** 传输层超时（含主动中止） */
 | 'timeout'
/** 其余传输层失败（断连 / DNS / 证书…） */
 | 'network'
/** 判不出来：空 body、非 JSON、形状不符、2xx 陌生形状、423 无业务包 —— 一律不猜 */
 | 'unknown';
/** 应答体是什么（与 `kind` 正交：`kind` 说语义，`bodyKind` 说证据形态）。 */
export type BodyKind = 'empty' | 'html' | 'text' | 'json-object' | 'json-other';
/** 423 家族的机器码（四值与 `env-lock.ts` 的 `lockSkipToken()` 逐值对应）。 */
export type MutationLockCode = 'mutation-locked' | 'mutation-safe-mode' | 'mutation-lock-stale' | 'mutation-lock-unavailable';
/**
 * 锁分类 → 机器码（宿主 423 出口接线用：`writeJsonError(res, 423, error.message, lockCodeOf(error.reason))`）。
 *
 * 未知分类退回 `mutation-lock-unavailable`（与 `lockSkipToken()` 的 default 同口径）：
 * 宁可说「锁暂时不可用」，也不谎称「被另一个任务占着」—— 后者会把排查方向带偏。
 */
export declare function lockCodeOf(reason: unknown): MutationLockCode;
/** 已知 code 的处置描述符。`reasonKey` / `hintKey` 是**客户端字典键**（本模块不持有文案）。 */
export interface MutationRejectionDescriptor {
    readonly kind: 'retryable-now' | 'blocked';
    /** 原因文案键；`null` = 该码没有独立原因键，客户端应直接用 `serverMessage`。 */
    readonly reasonKey: string | null;
    /** 出口指引键（处置入口在哪一页）。 */
    readonly hintKey: string;
    /**
     * **用户手动重试**是否有意义。必须与 `kind` 一致：`retryable-now` ⇒ true，`blocked` ⇒ false
     * （由 SYNC-LOCK-21 钉住）。注意它与 `sync/autosync-backoff.ts` 的
     * `isTransientLockSkipReason()` 不是同一问题：那个判据决定要不要排**自动**补偿重试。
     */
    readonly retryable: boolean;
}
/**
 * 已知 code → 处置描述符。键必须能被 `code` 原样命中；未列出的 code 走 `unknown`。
 *
 * `reasonKey` 复用 `client/sync/history-model.ts` 已在用的 `history.autosyncReason*` 四值，
 * 不新造字典；`hintKey` 复用 `ui/i18n.ts` 的 `error.*Hint`。
 */
export declare const MUTATION_REJECTION_DESCRIPTORS: Readonly<Record<string, MutationRejectionDescriptor>>;
/**
 * 每个 `kind` 的建议动作键（纯字符串，不含文案）。
 *
 * **这些键目前尚不存在**：落地文案由队长在 `src/client/sync/sync-locales.ts` 统一收口。
 * 在它们落地之前，客户端**不得**直接 `t()` 这些键（会渲染空串）；接线顺序见契约 §5.2。
 *
 * `Record<HostErrorKind, string>` 是编译期穷举守卫：新增 kind 而漏给建议动作会当场编译失败。
 */
export declare const SUGGESTED_ACTION_KEY: Readonly<Record<HostErrorKind, string>>;
/** 输入：一条失败的应答（`body` 可以是原始文本，也可以是已解析对象）。 */
export interface HostErrorInput {
    readonly httpStatus?: number;
    /** 原始 body：string（未解析文本）或已解析的对象。 */
    readonly body?: unknown;
    /** 传输层错误（fetch 抛出值）；给了它就不会从 `body` 里读业务 code。 */
    readonly transportError?: unknown;
}
/** 输出：客户端可判别的稳定形状（不含凭据）。 */
export interface HostErrorView {
    readonly ok: false;
    readonly kind: HostErrorKind;
    /** 数字状态码；传输层失败为 `null`。 */
    readonly httpStatus: number | null;
    /** 宿主 `code` **原文**（未知码也原样保留，不吞不译）。 */
    readonly code: string | null;
    /** 宿主 `error` **原文**（宿主已按分类本地化，客户端不要重写一遍）。 */
    readonly serverMessage: string | null;
    readonly bodyKind: BodyKind;
    /** 诊断片段：脱敏 + 截断；**不得直接渲染给用户**。 */
    readonly snippet: string | null;
    readonly reasonKey: string | null;
    readonly hintKey: string | null;
    readonly retryable: boolean;
    /** 这个 kind 的建议动作键（待落地的字典键，见 `SUGGESTED_ACTION_KEY`）。 */
    readonly suggestedActionKey: string;
    /**
     * 数据面包封的机器原因（`{available:false, reason}` 才有）。非数据面应答为 `undefined` ——
     * **可选**，既有 10 个 kind 的 `Record` 穷举守卫不受影响。
     */
    readonly unavailableReason?: SyncV2UnavailableReason;
    /** 数据面包封的诊断碎片（`{available:false, detail}`，已按 ASCII 形状校验，不含路径/文案）。 */
    readonly detail?: string;
}
/**
 * 把一次失败应答收成稳定形状。**不抛异常**（任何输入都有返回值）。
 *
 * 判定顺序（顺序本身是契约，改动即破坏客户端分流）：
 *  1. `transportError` 在 → `timeout` / `network`（没有应答可读，不假装读到了业务码）。
 *  2. 数据面「说不出」信封 `{available:false, reason}` → 按 `reason` 判（`timeout` 可重试），
 *     并把 `unavailableReason` / `detail` 带出去。它**没有** `code`，漏读就会被状态码兜底成 server。
 *  3. 非 2xx + 宿主错误包里有 `code` → 按 code 精确分类；未知 code → `blocked` 且保留原文。
 *  4. 其余 → 按状态码大类兜底，**但 423 必须留白**：状态码单独不能证明「是被锁挡的」，
 *     反代/网关的 423 错误页与宿主写入门是两回事，误判成 retryable-now 会把用户引向「等一会」。
 */
export declare function describeHostError(input?: HostErrorInput): HostErrorView;
