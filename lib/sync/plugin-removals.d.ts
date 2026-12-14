/**
 * #132 / #145：同步「跟随远端删除插件」的**唯一判据**，以及 plugins 分区的按键三方合并。
 *
 * 为什么必须单独一个模块：
 *  1. 删除判定是纯逻辑（开关 × 祖先 × 远端 × 本机），散进引擎里既测不了也说不清；
 *  2. plugins 分区不能走通用 JSON 合并 —— `merge.ts` 的 `mergeJsonValues` 对数组一律「两侧都改
 *     且不逐字相等 → 冲突」，而本分区的日常形态恰恰是「A 机卸载了 X、B 机新装了 Y」，通用路径
 *     会把它报成整分区冲突，于是删除永远进不了自动应用（issue #132 的行为表 A→B 走不通）。
 *
 * issue #145 把两件事彻底解耦（本条是 #132 的语义修正）：
 *  - **合并恒参与**：开关不再决定钩子是否介入。以前关着开关 = 整个分区交回通用 JSON 合并，
 *    于是与卸载无关的改动（patch 行新增一行）也会因为「数组两侧都改」而整分区冲突；
 *  - **开关只管删除**：`deletePlugins` 只决定「远端删了、本机未改的条目要不要真的删」，关着就
 *    保留本机条目（包还在盘上，删了也只会下一轮复活）。
 *  - 外壳条目（patch 行 / 本地 tarball / patch 文件）同一口径：跟随三方合并，删除也受同一个开关。
 *
 * 删除判据（缺一不可，全部满足才删）：
 *  - 开关打开（`SyncSelection.deletePlugins`，缺省关）；
 *  - **祖先**里有它（A 机那轮同步见过的状态）——没有祖先就没有「谁删了它」的证据；
 *  - **远端**没有它（= 有人在另一台机器上卸载了）；
 *  - **本机装着**（卸载才有意义）；
 *  - 本机版本**仍等于祖先版本**（本地改过 = 用户在自己这台机器上动过它，绝不替用户做决定，
 *    报 `version-changed` 冲突交人裁决）；
 *  - 不是本插件自己、不是 bundlesOnly 条目（后者由 DSH 自身安装位置解析，`dsh plugin remove`
 *    对它无意义，见 `core/plugin-cli.ts` 的 `isBundlesOnlyEntry`）。
 *
 * 纯函数、零 I/O：引擎调用它拿计划，UI 调用它拿「将删除」清单。
 */
import type { SectionData, SectionId } from '../schema/types.ts';
import type { ExecutedItem, ImportIneffectiveItem, ImportPlan } from '../core/types.ts';
import type { MsgFunc } from '../core/msg-types.ts';
import type { GranularMergeHooks, GranularMergeOutcome } from './workspace-merge.ts';
/** 一条「该卸载」的结论（version = 祖先/本机一致的版本，用于报告与回滚重装目标）。 */
export interface PluginRemoval {
    name: string;
    version: string;
    /** 祖先条目里的安装源（github:/git+/file:/link: 等）；重装目标要用它，否则装不回同一来源 */
    spec?: string;
}
/** 未删的原因：每一条都要能对用户解释（报告里逐项列出，绝不静默跳过）。 */
export type PluginRemovalKeptReason = 'still-in-remote' | 'self' | 'bundles-only' | 'not-installed' | 'switch-off';
/**
 * 一条「考察过但没删」的记录（issue #176：界面要能回答「为什么没删这个插件」）。
 *
 * 版本字段是**可选且只在能证明时出现**：
 *  - `ancestorVersion` = 祖先快照里该条目的版本；
 *  - `localVersion` = 本机已装版本（`not-installed` 时本机没有这个包，于是**没有**该字段 ——
 *    绝不拿远端版本或空串顶替）。
 * 两者相等时也照实带上（数据层不替展示层决定「要不要画箭头」，那是 `ui/plugin-kept-view.ts` 的事）；
 * 版本方向（`0.5.1 → 0.5.3`）只可能来自本机改过版本的情形，那些条目按判据落 `conflicts`，
 * 见 `PluginRemovalConflict`。
 */
export interface PluginRemovalKept {
    name: string;
    reason: PluginRemovalKeptReason;
    ancestorVersion?: string;
    localVersion?: string;
}
export interface PluginRemovalConflict {
    name: string;
    reason: 'version-changed';
    ancestorVersion: string;
    localVersion: string;
}
/**
 * 一条「尝试卸载但失败」的记录（issue #154）。
 *
 * 计划期（`planPluginRemovals`）**永远不产生**它 —— 没执行前「会不会失败」不可知。
 * 执行层拿到 `ok:false` 后回填进 `failedRemovals`，引擎再把它转成
 * `ImportIneffectiveItem`（`category:'plugin-remove'`、`sectionId:'plugins'`），
 * 于是「插件环境没恢复」成为可判定的结论，而不是埋在告警串里。
 */
export interface PluginRemovalFailure {
    name: string;
    /** 卸载失败的原因（宿主/CLI 的原始错误文本） */
    message?: string;
}
export interface PluginRemovalPlan {
    /** 该执行 `dsh plugin remove` 的插件（顺序 = 祖先顺序，便于报告比对） */
    removals: PluginRemoval[];
    /** 本机改过、远端删了 → 交人裁决（不删也不静默保留） */
    conflicts: PluginRemovalConflict[];
    /** 考察过但不删的条目及原因 */
    kept: PluginRemovalKept[];
    /**
     * 尝试卸载但失败的项（缺省/空 = 没有失败，或还没执行）。
     *
     * 与 `removals` 的关系：这些条目**仍在 `removals` 里**（计划没变，是执行没成功）——
     * 改计划会让「计划 = 预览」失真；失败是执行事实，故单独一条线记。
     * 成功卸载的项**不会**出现在这里（撤销记录逻辑只看 `removals`，逐字不变）。
     */
    failedRemovals?: PluginRemovalFailure[];
}
/**
 * 把执行层的卸载结果里**失败**的那些记进计划（成功项不记）。
 *
 * 为什么放在本模块而不是执行层：`sync/plugin-removal-apply.ts` 只负责跑命令并返回
 * `{ name, ok, message }`，它不需要知道「未生效项」长什么样；把「哪些算失败」的判据
 * 收在计划类型旁边，引擎与测试共用同一份语义，也就不会出现两处口径不一致。
 *
 * 追加语义：多次调用会累积（去重按 name，后到的 message 覆盖先到的同一条），
 * 不改 `removals` / `conflicts` / `kept`。
 */
export declare function recordPluginRemovalFailures(plan: PluginRemovalPlan, results: readonly {
    name: string;
    ok: boolean;
    message?: string;
}[]): PluginRemovalPlan;
/**
 * 判据只需要这几个字段：`PluginEntry` 与宿主的 `PluginInfo`（listInstalled 的返回值）都能直接传入，
 * 不必为了调用它先拼一个完整的分区条目。
 */
export interface PluginRemovalEntry {
    name: string;
    version: string;
    spec?: string;
    bundlesOnly?: boolean;
}
export interface PluginRemovalInput {
    /** 同步选择里的开关（缺省关）；关 = 一个都不删 */
    enabled: boolean;
    /** 共同祖先快照里的插件清单（undefined = 没有祖先副本） */
    ancestor: readonly PluginRemovalEntry[] | undefined;
    /** 远端快照里的插件清单（undefined = 远端没有该分区） */
    remote: readonly PluginRemovalEntry[] | undefined;
    /** 本机当前已装（plugins 分区导出的口径） */
    local: readonly PluginRemovalEntry[];
    /** 本插件自己的包名（永不删） */
    selfName: string | undefined;
}
/** 判定「该不该删」。调用方只在 `applied` 含 plugins 时才真正执行。 */
export declare function planPluginRemovals(input: PluginRemovalInput): PluginRemovalPlan;
/**
 * plugins 分区的按键三方合并（`merge.ts` 的 `GRANULAR_MERGES.plugins`）。
 *
 * 逐条规则见 `merge-keyed.ts`；本函数只负责「四条有序集合各用什么键与身份」以及
 * `pnpmWorkspace` 原文的三方（两侧都改且不同 → overlap 交人工，与通用 JSON 合并同口径）。
 *
 * 形状不认识（`version !== 1` 或缺 plugins 数组）时返回 `undefined`：畸形数据交回通用路径的
 * 形状闸门，这里不另造第二套拒绝逻辑。
 */
export declare function mergePluginsSection(local: SectionData, remote: SectionData, ancestor: SectionData | undefined, hooks?: GranularMergeHooks): GranularMergeOutcome | undefined;
/**
 * 安装开关关闭时，把 **npm 安装/升级计划项**摘成 `Skip`（issue #152 / D-6）。
 *
 * 为什么在计划层摘、而不是在适配器里拦：`Skip` 是 `planItemWritesTarget()`（`core/backup.ts`）
 * 既有的「不写目标」口径 —— 执行侧据此**不调 `applyItem`**（于是 `plugins.install` 一次都不会
 * 被调），报告侧 `projectApplyReport()` 又把它记成 `ApplyReport.skipped`（用户选择，不是未生效，
 * 也不产生重启信号）。`needsRestart` 用 `planItemsNeedRestart` 按**摘完之后的 items** 重算 ——
 * 否则 `executeImportPlan` 会拿计划里的旧种子继续报「需要重启」（审计 AUD-R4-1）。
 * 判据因此只有一处，两条执行路径（merge / applyItems）各接一行。
 * 删除通道不归它管：那归 `deletePlugins`。
 */
export declare function gatePluginInstalls(plan: ImportPlan, installPlugins: boolean): ImportPlan;
/**
 * 本轮是否**真的**装/升级成功了 npm 插件 —— 只有成功才该提示重启（审计 AUD-D2-3）。
 *
 * 用执行结果的 `ok` 而不是计划里的 `Install`：开关关闭（此时计划项已被摘成 `Skip`）、安装失败、
 * 版本不符的 warning 都不算。`plugin:` 前缀保证不会把 patch 行 / pnpm-workspace 的写入算进来。
 */
export declare function pluginInstallsLanded(items: ImportPlan['items'], executed: ExecutedItem[] | undefined): boolean;
/**
 * 报告里单个「引擎跳过项」（`ApplyReport.skipped` 的元素，issue #154 / D-7）。
 *
 * 与「未生效项」的区别：跳过不是失败、也不算「没落地」（例如安装开关关闭时的 npm 通道项、
 * 未采纳的冲突、无值凭据）。`skippedByUser=true`（用户点了「跳过当前插件」）不进报告
 * —— 那是用户的决定，不是引擎跳过的。
 */
export interface SkippedApplyItem {
    itemId: string;
    adapter: string;
    sectionId?: SectionId;
}
export interface ApplyReportProjectionInput {
    /** Importer 的逐项执行结果（引擎跳过项从这里来） */
    executed?: readonly ExecutedItem[];
    /** 本轮计划项：`sectionId` 只从这里取（`PlanItem.adapter` 是真分区），绝不从 itemId 前缀猜 */
    items: readonly {
        id: string;
        adapter: SectionId;
    }[];
    /** Importer 已经报的未生效项（原样保留，只在其后追加卸载失败项） */
    ineffective?: readonly ImportIneffectiveItem[];
    /** 本轮卸载计划（undefined = 没有计划 / 读不到三方输入） */
    removalPlan?: PluginRemovalPlan;
    /** 执行层的逐项卸载结果（只有 `ok:false` 的进 failedRemovals） */
    removalResults?: readonly {
        name: string;
        ok: boolean;
        message?: string;
    }[];
    msg: MsgFunc;
}
/**
 * 把「未生效项」「引擎跳过项」「插件环境汇总句」算成一份报告字段（issue #154）。
 *
 * 为什么在这里而不在引擎里：口径（哪种类别、哪个真分区、什么算跳过）必须单点可测，
 * 而 `sync-engine.ts` 受体量棘轮约束 —— 仓库既定解法就是下沉到领域模块。
 */
export declare function projectApplyReport(input: ApplyReportProjectionInput): {
    ineffective: ImportIneffectiveItem[];
    skipped: SkippedApplyItem[];
    warnings: string[];
};
