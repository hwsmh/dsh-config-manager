/**
 * 编排层安全门（WS-E）：R-01 / R-02 / R-03 的第一道拦截点。
 *
 * 位置说明：R-01/R-03 的**根治**在 WS-A（manifest 三态、基线语义）与 WS-C（list 三态），
 * 但审计明确要求编排层是「提交前」的拦截器 —— 因为 v1 的数据丢失正是发生在
 * 「引擎照常提交」那一步（`src/sync/sync-engine.ts:1087` 照常记基线）。
 * 所以这里做的是**提交闸门**：观测不成立就转 `conflict`，绝不进 `committing`。
 *
 * 三条硬规则（任何一条不满足即拒绝，不存在「先放过再看」）：
 * 1. R-03：远端 manifest 损坏是一个**独立事实**，不得与「不存在」混同；
 * 2. R-01：有基线时，远端对象数/分区数降幅 > 30%（或 manifest 消失）即为异常，
 *    **不存在「空列表即放行」**；
 * 3. R-02：加密通道的 `sections` 为空即内容级安全网整体失效；完整性判定
 *    `unsupported` 不等于通过 —— 通道没有校验能力时不能假装校验过。
 */
import type { ContentHash, IntegrityVerdict, ManifestV2, ObjectPath } from '../contracts.ts';
/**
 * 远端观测三态。`corrupt` 必须由 Provider 显式给出（WS-C 的 `list` 三态）。
 *
 * `manifestHash`（BUG-07）：观测那一刻远端清单的**内容摘要**，由观测方在**执行前**捕获。
 * 收尾写清单时直接拿它当 CAS 期望值 —— 绝不在执行后重读远端再算（那次重读会把「执行期间
 * 别人改了远端」读成「这就是我该覆盖的旧值」，正是 TOCTOU）。
 */
export type RemoteObservation = {
    status: 'ok';
    manifest: ManifestV2;
    manifestHash?: ContentHash;
} | {
    status: 'missing';
} | {
    status: 'corrupt';
    reason: string;
};
/** 本模块负责的风险编号。 */
export type SafetyRisk = 'R-01' | 'R-02' | 'R-03';
/** 拒绝结论。`code` 稳定可断言，`message` 面向日志/诊断。 */
export interface SafetyRefusal {
    decision: 'refuse';
    risk: SafetyRisk;
    code: string;
    message: string;
    detail: Record<string, number | string>;
}
/** 放行结论。`reason` 必须能被日志逐条解释（R-02「无无法解释状态」）。 */
export interface SafetyAllow {
    decision: 'allow';
    reason: string;
    detail?: Record<string, number | string>;
}
export type SafetyVerdict = SafetyAllow | SafetyRefusal;
/** 计划 §10 B7：远端 objects 骤降 > 30% 即拒绝。 */
export declare const DEFAULT_MAX_DROP_RATIO = 0.3;
export interface RemoteSafetyInput {
    /** 上次双方一致的对象清单；首次同步为 null。 */
    previous: ManifestV2 | null;
    remote: RemoteObservation;
    /** 本轮是否为加密通道（决定 R-02 的 sections 空集检查是否生效）。 */
    encrypted: boolean;
    /** 仅供测试/配置放宽，缺省 0.3。 */
    maxDropRatio?: number;
}
/**
 * 提交前远端观测闸门。
 *
 * 判定顺序：损坏 → 缺失 → 加密不变量 → 骤降。顺序即优先级：
 * 损坏时谈骤降没有意义（数值不可信）。
 */
export declare function evaluateRemoteSafety(input: RemoteSafetyInput): SafetyVerdict;
/** 单个远端对象的完整性观测。 */
export interface ObjectIntegrityCheck {
    path: ObjectPath;
    expected: ContentHash;
    verdict: IntegrityVerdict;
}
/**
 * 完整性闸门（R-02）。
 *
 * 关键点：`unsupported` **不是通过**。v1 的失效链条正是「加密对象做不了内容比对 ⇒
 * 判 unknown ⇒ 跳过检查」。v2 在这里把 unknown 显式变成拒绝：通道证明不了，就不要提交。
 */
export declare function evaluateIntegrityGate(checks: ReadonlyArray<ObjectIntegrityCheck>): SafetyVerdict;
