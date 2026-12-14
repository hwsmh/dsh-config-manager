import type { MsgFunc } from '../core/messages.ts';
import type { ConfigAdapter } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';
import type { PendingMerge } from './sync-state.ts';
import type { SyncPullReport, SyncPushPreview, SyncPushReport } from './sync-report-types.ts';
import type { MergePlanReport } from './merge-types.ts';
import type { MergePreview } from './merge-preview-view.ts';
/**
 * 本轮要扣下（held）的分区，按**来源**分开记 —— 只为了在「整轮扣下」时说清为什么
 * （用户据此决定该去裁决冲突，还是该重新合并让分区干净落地）。真正用于过滤的只有 `held`。
 */
export interface HeldSections {
    /** 本轮必须扣下的分区 = 调用方点名 ∪ 磁盘待裁决 ∪ 未落地（三者求并集）——**只用于减集** */
    held: ReadonlySet<SectionId>;
    /**
     * 其中**冲突类**：磁盘 `pendingMerge.sections` —— 真正的「仍在等裁决」。
     * 推送侧的隔离分支（沿用远端被扣分区）只许吃它（issue #155 审计 AUD-S3-1）；调用方点名的分区
     * 属于「调用方自己的决定」，不是待裁决，所以不进这一格。
     */
    conflicted: ReadonlySet<SectionId>;
    /** 其中**未落地**（`unlandedSections`）：与冲突无关，永远扣下、永远不进隔离分支 */
    unlanded: ReadonlySet<SectionId>;
    /** 未落地里不与冲突类重叠的部分（可观测性用；判定不要靠它反推） */
    unlandedOnly: ReadonlySet<SectionId>;
    /**
     * 其中**正在被写**（`applyingSections`，ADV-1）：只进「恒扣」集合 —— 与本轮 unlanded 同一条纪律
     * （不进冲突/隔离/继承分支）。语义不同：unlanded 是「已尝试且没落地」，这是「正在写」。
     */
    applying: ReadonlySet<SectionId>;
    /**
     * 状态读失败（`load` 抛错）。**必须**由调用方变成结构化错误码 + 一句文案：
     * 曾经的降级（「读不到就只扣点名」）在 push 主链上从未生效 —— 引擎紧接着又 `await loadState()`
     * 吃到同一个被记忆化的 reject，于是 push 抛裸 `SyntaxError` 而 preview 报 `ok:true`（ADV-5）。
     */
    stateReadFailed: boolean;
}
/**
 * 本轮推送目标：真正上行的分区 + 被扣下（held）的分区 —— 两者互斥、合起来 = 全部候选。
 * 词汇统一：`held` = 本轮必须扣下的分区（对应引擎选项 `skipSections` 的入参语义）。
 */
export interface PushTargets {
    targets: ConfigAdapter[];
    held: SectionId[];
    /** `held` 里属于**冲突类**的分区（隔离分支只许吃它） */
    heldConflicted: SectionId[];
    /**
     * `held` 里属于**恒扣**来源的分区 = `held ∩ (unlanded ∪ applying)`（不减点名/冲突：点名与 unlanded
     * 重叠时它仍是「没落地」，整轮扣下的原因照旧是 unlanded —— 审计 AUD-S3-2）。
     * applying 也在这里：它同样会被排除在上传之外，远端那份旧副本照样会消失，
     * `unlandedDroppedByUpload` 是唯一防线（ADV-1；冲突类的隔离分支仍然只吃 `heldConflicted`）。
     */
    heldUnlanded: SectionId[];
}
/**
 * 本轮要扣下（held）的分区集合，三个来源各算各的：
 *
 * - **调用方点名**（`skipSections`）：传了就扣；`force` 时与磁盘待裁决一起让路（用户明确覆盖）。
 * - **磁盘待裁决**（`pendingMerge.sections`）：只在「调用方传了 `skipSections`」且非 `force` 时并进来。
 *   触发条件是「传没传」而不是「空不空」：自动同步本轮没判出新冲突时也必须传空数组 —— 磁盘上上一轮
 *   留下的待裁决照样要扣下（否则任何一轮别的分区有改动就把它推上去，#146 复发）。不传（`undefined`）
 *   = 手动推送：照旧不受历史待裁决影响（历史语义，不许改）；
 * - **未落地**（`unlandedSections`，issue #155）：**永远**并进来 —— 传没传 `skipSections`、是不是
 *   `force` 都不影响。它与冲突无关，是「本机状态已知不完整」的独立事实。
 *
 * 读不到状态 ⇒ 只扣点名的分区（不猜），但绝不因此放行点名要扣的那些。**同时**把「读失败」作为结构化
 * 事实回传（`stateReadFailed`）：降级到这里就结束，调用方必须据此给出错误码 + 文案，别让它变回裸异常。
 */
/** 扣下判定只要这三项（`SyncState` 的子集）：崩溃残留刚收敛出来的那份也能直接传进来，别为它再读一次盘 */
export type HeldState = {
    pendingMerge?: PendingMerge;
    unlandedSections?: SectionId[];
    applyingSections?: SectionId[];
};
export declare function resolveHeldSections(opts: {
    force?: boolean;
    skipSections?: readonly SectionId[];
}, load?: () => Promise<HeldState>, known?: HeldState): Promise<HeldSections>;
/**
 * 计算本轮推送目标并扣掉 `held` 里的分区（**唯一过滤点**）。
 * 未指定 sections = portable 全量 + 本次放行的可选分区；未知 id 交给 `onSkipNonPortable` 告警。
 */
export declare function resolvePushTargets(portable: readonly ConfigAdapter[], optIn: readonly ConfigAdapter[], sections: readonly SectionId[] | undefined, held: HeldSections | undefined, onSkipNonPortable: (id: SectionId) => void, companions?: readonly ConfigAdapter[]): PushTargets;
/**
 * 未落地分区会不会因为这次上传而从远端消失（issue #155 审计 AUD-S3-1）。
 *
 * 上传的快照只装 `targets`：被扣下的分区不在里面 ⇒ 远端最新快照里**这些分区的旧副本会一起消失**。
 * 冲突类 held 有隔离分支（沿用远端那份），未落地没有 —— 所以只要远端带着一个我们从未合并过的版本
 * （远端 hash ≠ 本机基线），就必须整轮拒绝，宁可多 hold，绝不抹掉远端数据。
 * 返回值为「会被抹掉」的分区（空 = 不拦）。
 */
export declare function unlandedDroppedByUpload(heldUnlanded: readonly SectionId[], remoteSectionHashes: Readonly<Partial<Record<SectionId, string>>>, baseline: Readonly<Partial<Record<SectionId, {
    hash: string;
}>>>): SectionId[];
/**
 * 导出失败的分区会不会因为这次上传而从远端消失（对抗测试第 3 轮 ADV-12）。
 *
 * 与 `unlandedDroppedByUpload` 同族、同一口径：**失败 ≠ 该分区没了**。本轮读不出/导不出某个分区时，
 * 载荷里就没有它；一旦远端最新快照里正好带着它，再上传一份不含它的快照 = 删掉对端那份备份。
 * 所以判据是「远端或本机基线有没有」：任一有 ⇒ 必须整轮拒绝（零远端写入、基线不动），修好权限后重试即可。
 * 两边都没有（比如首次推送）⇒ 不拦 —— 那时候上传不含它，本来就没有可抹掉的东西。
 *
 * 为什么要看本机基线：加密快照的远端分区清单不可见（`transport.ts` 里恒空），只问远端等于在加密通道上
 * 让这条守卫形同虚设；本机基线在加密/明文两种通道上都记着「上一轮推上去过哪些分区」。
 * 返回值为「会被抹掉」的分区（空 = 不拦）。
 */
export declare function exportFailedDroppedByUpload(failed: readonly SectionId[], remoteSectionHashes: Readonly<Partial<Record<SectionId, unknown>>>, baselineSectionHashes?: Readonly<Partial<Record<SectionId, unknown>>>): SectionId[];
/**
 * 推送成功后的待裁决：只剔除**真正推上去**的分区（其余 sections 与 since 原样保留）。
 * 按 `pushed` 剔除而不是按「被扣下的分区」剔除：本轮不在候选里的分区（如未放行的可选分区）
 * 根本没推上去，它的待裁决必须留下，否则等于静默丢记录。
 * 一条都不剩 → `null`（这次推送已把本机版本推成远端最新，待裁决随之消解）；
 * 读不到状态 → `undefined`（recordBaseline 只在 `null` 时删字段 ⇒ 读失败保留原记录）。
 */
export declare function pendingMergeAfterPush(load: () => Promise<{
    pendingMerge?: PendingMerge;
}>, pushed: readonly SectionId[]): Promise<PendingMerge | null | undefined>;
/** push / previewPush 各自的文案键（键在下面这个目录里，两个入口说法不同、分派规则相同）。 */
export interface HeldReasonKeys {
    conflicted: string;
    unlanded: string;
    named: string;
}
export interface HeldReason {
    skipped: 'all-conflicted' | 'all-unlanded';
    message: string;
    warnings: string[];
}
export declare const HELD_REASON_KEYS: Record<'push' | 'preview', HeldReasonKeys>;
/**
 * 「整轮扣下」按**来源**分派的唯一实现（审计 AUD-S3R2-4/-5）：文案键 push 与 previewPush 各一套，
 * 分派规则只此一份 —— 否则两个入口迟早在「混合局面列谁的分区」上再次分叉（issue #146「预览必等于实际」）。
 *
 * 规则：哪一侧非空就只说哪一侧，且 `sections` 只列自己那一侧（点名与冲突重叠时不许把对方写进别人的句子）；
 * 两侧都空 ⇒ 纯点名（`skipSections` 命中全部候选），必须说「被点名跳过」，绝不许冒用「仍待裁决」。
 */
export declare function explainFullyHeld(held: readonly SectionId[], heldConflicted: readonly SectionId[], heldUnlanded: readonly SectionId[], keys: HeldReasonKeys, msg: MsgFunc): HeldReason;
/**
 * issue #158：本轮载荷会不会把远端当前那份原样带进来 —— 沿用官方计划 G-35 把「缺的从远端补齐」从会话分区
 * 推广到全部可沿用分区（`preserveRemoteSections`），隔离轮（`buildConflictIsolatedSnapshot`）同样会把远端
 * 快照里缺的分区整份填回，连带被扣下的未落地分区一起带进载荷。那种轮次里「上传抹掉远端那份」这个前提
 * 不成立，守卫没有可拦的东西。
 *
 * 这是 `carryOverFromRemoteId` 的**两个来源之一**：另一个是隔离轮本身（`conflictsIntoIsolatingRound`，
 * 前置闸门报冲突且 `pendingMerge` 正指向最新快照时，`buildConflictIsolatedSnapshot` 会把远端缺的分区整份
 * 填回，未落地分区也在其中）。`push` 与 `previewPush` 都必须把两个来源按同一方式并起来，各写一段就是
 * issue #146 的翻版 —— 预览说「会拦」、实推放行。
 *
 * 返回非空 = 这一轮该从这份远端快照沿用；`undefined` = 不看这一来源（另一来源见下）。
 */
export declare function remoteCarryOverSnapshotId(input: {
    /** 显式窄化（`opts.sections`）是隔离轮的前置：没有它就没有「只推一部分、其余保持远端」的语义 */
    narrowed: boolean;
    /** 被扣下的冲突类分区（`heldConflicted`） */
    heldConflicted: readonly SectionId[];
    encrypted: boolean;
    latestMeta: {
        id: string;
        sections: Readonly<Partial<Record<SectionId, string>>>;
    } | undefined;
    /** 本机基线（`SyncState.sections`） */
    baseline: Readonly<Partial<Record<SectionId, {
        hash: string;
    }>>>;
}): string | undefined;
/**
 * issue #158：前置闸门报冲突时，本轮是否改走隔离轮（`carryOverFromRemoteId` 的第二个来源）。
 *
 * 判据只此一份 —— `push` 与 `previewPush` 都吃它。预览原来看不出这一路（它不跑前置闸门），于是
 * 「`heldConflicted` 的远端 hash 恰好等于基线」时预览报「会被未落地守卫拦下」而实推走隔离轮放行，
 * 与 issue #146 同一种谎报。预览现在用同一个 `resolvePushBase` 求 `precheckConflicted`，两处结论必然相同。
 */
export declare function conflictsIntoIsolatingRound(input: {
    /** 前置闸门（`resolvePushBase`）是否报了冲突 —— 只有它报冲突才谈得上「改走隔离轮」 */
    precheckConflicted: boolean;
    /** 显式窄化（`opts.sections`）；没有它就没有「只推一部分」的语义 */
    narrowed: boolean;
    encrypted: boolean;
    heldConflicted: readonly SectionId[];
    latestMeta: {
        id: string;
    } | undefined;
    /** `stateBefore.pendingMerge?.remoteSnapshotId` */
    pendingMergeRemoteId: string | undefined;
}): boolean;
/**
 * issue #158：未落地守卫（`remoteDropGuard({ reason: 'unlanded' })`）的两个出口。
 *
 *  1. `force: true` —— 用户明确要求「本机覆盖远端」；被覆盖的那份仍在远端历史快照里，可手动拉回，
 *     且 `pushStructuralFacts` 已对不可读的远端（加密）显式告警（`sync.pushForceOverEncryptedRemote`）。
 *  2. `carriedOver` —— 本轮载荷本来就把远端那份带进来了（隔离沿用），没有「被抹掉」可言。
 *
 * 除此之外一律拦（fail-closed）。**不能**拿「有冲突类分区」当出口：前置检测通过的那一轮并不走隔离，
 * 载荷里照样没有未落地分区，按冲突放行等于把守卫悄悄关掉 —— 判据必须是「真的带进来了」。
 */
export declare function unlandedGuardExempt(input: {
    force: boolean | undefined;
    carriedOver: boolean;
}): boolean;
/**
 * 状态读不出的**结构化**错误码（ADV-5）：push 与 previewPush 必须同码同文案。
 *
 * 事故形态：`resolveHeldSections` 的 `catch{}` 承诺「读不到状态 ⇒ 只扣点名」，但引擎紧接着又
 * `await loadState()` 吃到同一个被 `memoAsync` 记忆化的 reject —— 于是 push 抛裸 `SyntaxError`
 * （fail-closed 只是碰巧：增量 0），同一个盘面下 preview 却报 `ok:true, skipped:null`。
 * 修法：读失败在 `resolveHeldSections` 里变成 `stateReadFailed` 这一条**事实**，由调用方一次性
 * 翻成同一个错误码 + 同一句文案（两边都零远端写入），绝不再抛裸异常、也绝不一边 ok 一边抛。
 */
export declare const STATE_READ_FAILED = "state-read-failed";
/** 四个入口共用的那一句文案（同键 ⇒ 逐字相同，测试逐字比对）。 */
export declare function stateReadFailureMessage(msg: MsgFunc): string;
/** push 的结构化失败结果（零远端写入、零基线变化）。 */
export declare function pushStateReadFailure(msg: MsgFunc): SyncPushReport;
/** pull 的结构化失败结果（ADV2-B-1）：与 push 同码同文案，零远端调用。 */
export declare function pullStateReadFailure(msg: MsgFunc): SyncPullReport;
/** merge 的结构化失败结果（ADV2-B-1）：`plan.ok === false`，调用方据此**不**进入远端流程。 */
export declare function mergeStateReadFailure(msg: MsgFunc): MergePlanReport;
/** previewMerge 的结构化失败结果：merge 的 `ok:false` 原样翻成预览视图（零分区、零计数）。 */
export declare function previewMergeStateReadFailure(msg: MsgFunc): MergePreview;
/**
 * previewPush 的结构化失败结果：与 push 同码同文案，只多带它已有的两个回显字段。
 *
 * ADV2-B-2：**不写 `remoteSnapshotCount`**。读失败时「远端有几个快照」是**未知**，写 0 就是把
 * 未知冒充成「确知为空」（界面会显示「首次推送」）。运行时省掉该键；类型上仍是 `number`，
 * 因为客户端 `sync-view.ts` 把它当必填数字读（`src/client/**` 不在本票改动面）。
 */
export declare function previewStateReadFailure(msg: MsgFunc, meta: {
    encrypted: boolean;
    credentialsIncluded: boolean;
}): SyncPushPreview;
