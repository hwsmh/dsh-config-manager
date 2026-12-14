/**
 * 条件写与镜像降级（R-06）。
 *
 * R-06 的成因：不同通道的「条件写」方言并不等价（S3 家族里 OSS 只有
 * `x-oss-forbid-overwrite`＝只能表达「不许覆盖」，表达不了「必须匹配某个版本」）。
 * 如果能力集一律声明 `conditional-write`，协调层就会以为并发被保护了，而实际上
 * 写是盲写 —— 这就是「假成功」窗口。
 *
 * 本文件的三个不变量：
 *   1. 声明了 `conditional-write` 才走 CAS；没声明**绝不**假装保护并发；
 *   2. 无条件写通道一律降级成「单写者 + 版本复核」，写前校验 expectedCurrentHash、
 *      写后复核远端内容；复核发现被改就抛 conflict（**事后一定能发现**，不是必保成功）；
 *   3. 降级必须带 `notice`，由调用方原样展示给用户 —— 措辞不许弱化。
 */
import type { ContentHash, ProviderCapability, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import { isUnsupportedCapability } from './errors.ts';
/** 期望的远端当前状态：要么是某个确定内容，要么「必须不存在」。 */
export type ExpectedCurrent = {
    kind: 'hash';
    hash: ContentHash;
} | {
    kind: 'absent';
};
/** 单写者 + 版本复核的降级口径（唯一一种降级，避免出现多种「半保护」）。 */
export declare const DEGRADED_WRITE_MODE = "single-writer-recheck";
/** 降级提示文案：必须承认「不能防止并发写」，只承诺「事后能发现」。 */
export declare const DEGRADED_WRITE_NOTICE: string;
/** 条件写的落地策略。 */
export type MirrorWriteStrategy = {
    kind: 'conditional';
    capability: 'conditional-write';
    notice: null;
} | {
    kind: 'degraded';
    capability: null;
    mode: typeof DEGRADED_WRITE_MODE;
    reason: 'no-conditional-write';
    notice: string;
};
/** 判定策略：只看能力集，不看通道类型（能力集才是唯一权威）。 */
export declare function resolveMirrorWriteStrategy(capabilities: ReadonlySet<string>): MirrorWriteStrategy;
/** 受保护写入的结果。 */
export interface GuardedWriteResult {
    ref: RemoteObjectRef;
    /** conditional = 真的用了 CAS；recheck = 降级路径 */
    guard: 'conditional' | 'recheck';
    /** 是否走了降级路径（调用方必须据此提示用户） */
    degraded: boolean;
    /** 降级时必填，非降级为 undefined */
    notice: string | undefined;
}
/** 受保护删除的结果。 */
export interface GuardedRemoveResult {
    guard: 'conditional' | 'recheck';
    degraded: boolean;
    notice: string | undefined;
}
/**
 * 受保护写入。
 *
 * expected 是**调用方对远端当前状态的断言**，不是「本地内容」：
 *  - `{kind:'hash'}`：远端必须是这份内容（CAS 的语义源头）；
 *  - `{kind:'absent'}`：远端必须不存在（新建）。
 *
 * 声明了 `conditional-write` 但服务端不返回版本令牌时，也走降级路径并在 notice 里
 * 说明「服务端未返回版本令牌」，不谎称 CAS 成功。
 */
export declare function writeGuarded(provider: SyncProvider, key: string, body: Uint8Array, expected: ExpectedCurrent): Promise<GuardedWriteResult>;
/**
 * 受保护删除。
 *
 * 与写同一套语义：能 CAS 就 CAS（`ifMatch` 版本）；不能就先核对内容再删，
 * 删完确认确实不在了。**不允许**「带着 ifMatch 却在通道里被静默忽略」——
 * 那等于无条件删除，是数据丢失级假成功。
 */
export declare function removeGuarded(provider: SyncProvider, key: string, expected: ExpectedCurrent): Promise<GuardedRemoveResult>;
/**
 * 供协调层探测：某个通道的条件写是否被真正支持。
 *
 * 与 `resolveMirrorWriteStrategy` 的区别：这里把「声明了但服务端不给版本令牌」也算进去，
 * 用于 UI 预先提示，而不是等到写的时候才发现降级。
 */
export declare function conditionalWriteSupported(provider: SyncProvider): boolean;
/**
 * 明确拒绝「引用未声明能力」的辅助：给协调层在调用前自检用。
 *
 * 存在的理由：`assertCapability` 是方法内部的兜底；协调层若能在调度阶段就判掉，
 * 就不必等到网络往返之后才失败。
 */
export declare function requireCapability(provider: SyncProvider, capability: ProviderCapability): void;
/** 判定错误是否为「该能力未实现」（转给 UI 用中性提示）。 */
export { isUnsupportedCapability };
