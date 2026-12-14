/**
 * 定时全量备份设置 —— 框架无关纯函数层（node 可测）。
 *
 * 职责：设置草稿校验 / 运行状态映射 / 类型定义（BackupScheduleStatus 等）。
 * 不产出任何用户可见文案（文案由 React 壳走 locale 字典 t()），不 import node 模块。
 *
 * P0-⑤：新增「自定义（每周固定时刻）」档（interval='custom' + customSchedule），
 * 校验层与草稿类型同步扩展；host 保存路由、BackupScheduleCard 共用本层校验。
 *
 * 安全：定时备份恒不含 secret、不加密（加密密码仅内存且不能持久化）——
 * 本层无任何敏感字段，随 runStore 切片持久化亦安全。
 */
import type { BackupIncludeItemsSection, BackupInterval, BackupRunStatus, BackupScheduleIncludeItems, BackupWeeklySchedule } from '../sync/backup-schedule-config.ts';
import type { BackupRunResult } from '../sync/backup-scheduler.ts';
import type { ExportUnit } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';
import { type ExportCategory, type ExportGroup } from './types.ts';
import { DEFAULT_RETENTION_POLICY, hasRetentionTiers } from '../sync/retention-policy.ts';
import type { RetentionPolicy } from '../sync/retention-policy.ts';
export type { BackupIncludeItemsSection, BackupInterval, BackupRunStatus, BackupRunResult, BackupScheduleIncludeItems, BackupWeeklySchedule, RetentionPolicy, ExportCategory, ExportGroup, };
export { DEFAULT_RETENTION_POLICY, hasRetentionTiers };
/** 支持树形按区域细选的分区列表 */
export declare const BACKUP_TREE_ITEM_SECTIONS: readonly BackupIncludeItemsSection[];
export declare function isBackupTreeItemSection(id: SectionId): id is BackupIncludeItemsSection;
/** 定时备份 sessions 数量上限值域（与 sync/backup-schedule-config.ts 同值）。 */
export declare const BACKUP_SESSIONS_LIMIT_MIN = 1;
export declare const BACKUP_SESSIONS_LIMIT_MAX = 10000;
/** 设置草稿（表单编辑态：总开关 + 间隔档位 + 自定义周档 + 保留策略 + 自定义备份分区）。 */
export interface BackupScheduleDraft {
    enabled: boolean;
    interval: BackupInterval;
    /** custom 档的每周固定时刻（仅 interval='custom' 时校验；其他档位忽略） */
    customSchedule?: BackupWeeklySchedule;
    /** m-retention：备份产物 + 快照的保留策略（GFS 分层）；缺省 = 「最近 10 个」 */
    retention?: RetentionPolicy;
    /** 自定义定时备份分区；undefined = 默认推荐（按各 adapter.defaultIncluded 全量导出） */
    sections?: SectionId[];
    /** 勾选 sessions 时的最近会话数量上限（1..10000）；undefined = 全部会话 */
    sessionsLimit?: number;
    /** 插件数据分区（pluginData / pluginAssets）的区域级白名单；缺省 = 全部区域 */
    includeItems?: BackupScheduleIncludeItems;
}
/** 可选的间隔档位（UI 展示顺序 = 由短到长）。 */
export declare const BACKUP_INTERVAL_OPTIONS: readonly BackupInterval[];
/** 每周星期选项（0-6 → 展示文案由 locale 提供；本层只给值域） */
export declare const WEEKDAY_OPTIONS: readonly {
    value: number;
    label: string;
}[];
/** 定时备份配置的浏览器侧视图（与 sync/backup-schedule-config.ts 的持久化面一致；无敏感字段）。 */
export interface BackupScheduleStatus {
    enabled: boolean;
    interval: BackupInterval;
    customSchedule?: BackupWeeklySchedule;
    /** m-retention：保留策略（GFS 分层）；宿主未返回时由组件回退 DEFAULT_RETENTION_POLICY */
    retention?: RetentionPolicy;
    /** 自定义定时备份分区；undefined = 默认推荐 */
    sections?: SectionId[];
    /** 勾选 sessions 时的最近会话数量上限；undefined = 全部会话 */
    sessionsLimit?: number;
    /** 插件数据分区（pluginData / pluginAssets）的区域级白名单；缺省 = 全部区域 */
    includeItems?: BackupScheduleIncludeItems;
    startupMinIntervalMs: number;
    consecutiveFailures: number;
    lastRunAt?: string;
    lastRunStatus?: BackupRunStatus;
    lastRunMessage?: string;
}
/** 定时备份分区是否可选：已注册 SectionId 且绝不含 secrets。 */
export declare function isSelectableBackupSection(v: unknown): v is SectionId;
/** 归一化自定义分区列表：去重并按 SECTION_IDS 顺序排列（脏检查与持久化共用）。 */
export declare function normalizeBackupSections(sections: readonly SectionId[] | undefined): SectionId[] | undefined;
/** 默认推荐分区集合（用于打开自定义弹窗时的初始基线）。 */
export declare function defaultBackupSelectableSections(): SectionId[];
/** 全部可选主分区列表（不含 secrets，且 attachments 挂在 sessions 下不作为独立主行）。 */
export declare function allBackupPrimarySectionIds(): SectionId[];
/**
 * 定时备份分区选择弹窗的分组目录（复用 EXPORT_GROUPS + DEFAULT_CATEGORIES，排除 attachments 主行）。
 * `attachments` 遵循规范挂在 `sessions` 行下作为子开关，不单独渲染成一行。
 */
export declare function backupScheduleSectionsCatalog(): {
    group: ExportGroup;
    label: string;
    categories: ExportCategory[];
}[];
/**
 * 切换定时备份分区勾选态（纯函数）：
 * - 取消 `sessions` 时自动移除 `attachments`（附件不得脱离会话单独存在）；
 * - 勾选 `attachments` 时要求 `sessions` 已在集合中（否则忽略）；
 * - 输出按 `SECTION_IDS` 顺序归一化。
 */
export declare function toggleBackupSection(current: readonly SectionId[], id: SectionId, checked: boolean): SectionId[];
/** 两个分区配置是否等价（undefined 与具体数组不等；两个数组按归一化集合比较）。 */
export declare function backupSectionsEquals(a: readonly SectionId[] | undefined, b: readonly SectionId[] | undefined): boolean;
/** 归一化 includeItems：只保留在 sections 内的 pluginData/pluginAssets 非空去重排序集合。 */
export declare function normalizeBackupIncludeItems(items: BackupScheduleIncludeItems | undefined, sections: readonly SectionId[] | undefined): BackupScheduleIncludeItems | undefined;
/** 两个 includeItems 是否等价（忽略数组顺序与空键）。 */
export declare function backupIncludeItemsEquals(a: BackupScheduleIncludeItems | undefined, b: BackupScheduleIncludeItems | undefined, sectionsA: readonly SectionId[] | undefined, sectionsB: readonly SectionId[] | undefined): boolean;
/** 插件数据树形叶子节点（复用 selection-model.pluginTree 投影，保留声明 label / relPath / profile）。 */
export interface BackupAreaTreeLeaf {
    unitId: string;
    /** 优先展示声明的 label；缺省回落 relPath / 原始 label */
    displayName: string;
    /** 悬停路径/说明（home 相对路径或原始标签） */
    relPath: string;
    /** 声明来源档案名（仅第三方 dsh.dataDirs 有） */
    profile?: string;
    detail?: string;
    sizeBytes: number;
    state: 'present' | 'absent';
}
/** 插件数据树形分组节点（按插件包名或 unit.group 聚合）。 */
export interface BackupAreaTreeGroup {
    key: string;
    label: string;
    leaves: BackupAreaTreeLeaf[];
    /** 本组里磁盘上真实存在、可勾选的 unitId 列表 */
    presentIds: string[];
}
/**
 * 将 pluginData / pluginAssets 的 ExportUnit[] 结合 plugins 预览（relatedAreas）
 * 组织为「插件包名 → 区域叶子」树结构（直接复用导出页 `selection-model.pluginTree()`）。
 *
 * - 已安装插件声明的区域（含 built-in 如 mnemon 及第三方 dsh.dataDirs）：按插件归组并优先显示声明 `label`；
 * - 未归属任何已安装插件的磁盘单元（如内置 dsh-storages、已卸载插件残留）：保留在 ungrouped / group 中，绝不静默丢弃。
 */
export declare function buildBackupAreaTree(sec: BackupIncludeItemsSection, units: readonly ExportUnit[], pluginUnits?: readonly ExportUnit[]): {
    groups: BackupAreaTreeGroup[];
    ungrouped: BackupAreaTreeLeaf[];
};
/** 三态判定：某组/分区在当前勾选集合下的状态（checked / indeterminate / unchecked）。 */
export type BackupTreeCheckState = 'checked' | 'indeterminate' | 'unchecked';
/** 归入「插件」父树下的分区集合（其余同组分区如 self / extras 留在外层同级）。 */
export declare const PLUGIN_TREE_CHILD_SECTIONS: ReadonlySet<SectionId>;
/** 汇总多个子节点三态为父节点三态：全选 → checked、全未选 → unchecked、其余 → indeterminate。 */
export declare function combineTreeCheckStates(states: readonly BackupTreeCheckState[]): BackupTreeCheckState;
/** 计算 pluginData / pluginAssets 分区行在树中的三态。 */
export declare function backupTreeSectionState(sec: BackupIncludeItemsSection, sections: readonly SectionId[], includeItems: BackupScheduleIncludeItems | undefined, loadedUnits: readonly ExportUnit[] | undefined): BackupTreeCheckState;
/** 计算单个区域叶子是否处于勾选态。 */
export declare function isBackupTreeUnitChecked(sec: BackupIncludeItemsSection, unitId: string, sections: readonly SectionId[], includeItems: BackupScheduleIncludeItems | undefined): boolean;
/** 计算来源分组节点的三态（基于其下全部磁盘存在的可选区域叶子）。 */
export declare function backupTreeGroupState(sec: BackupIncludeItemsSection, presentIds: readonly string[], sections: readonly SectionId[], includeItems: BackupScheduleIncludeItems | undefined): BackupTreeCheckState;
/**
 * 在树中切换一个或多个区域叶子的勾选态（纯函数，处理未勾分区直接勾叶子、全选收敛为 undefined、全取消移出分区）。
 */
export declare function toggleBackupTreeUnits(sec: BackupIncludeItemsSection, targetIds: readonly string[], checked: boolean, allLoadedIds: readonly string[], sections: readonly SectionId[], includeItems: BackupScheduleIncludeItems | undefined): {
    sections: SectionId[];
    includeItems: BackupScheduleIncludeItems | undefined;
};
/** 校验设置输入（host 侧保存路由与组件提交共用；接受 unknown 防御畸形/空 body）。 */
export declare function validateBackupScheduleDraft(draft: unknown): {
    ok: true;
    value: BackupScheduleDraft;
} | {
    ok: false;
    error: string;
};
/** m-retention：保留策略值域（UI 输入 min/max 直接用；与 validateRetentionPolicy 同源）。 */
export declare const RETENTION_FIELD_LIMITS: {
    readonly keepLast: {
        readonly min: 0;
        readonly max: 1000;
    };
    readonly keepMonthly: {
        readonly min: 0;
        readonly max: 120;
    };
    readonly keepYearly: {
        readonly min: 0;
        readonly max: 120;
    };
    readonly keepDays: {
        readonly min: 0;
        readonly max: 3650;
    };
};
/** m-retention：策略字段顺序（UI 渲染顺序 = 由近及远：年龄档在最近一份之前）。 */
export declare const RETENTION_FIELDS: readonly (keyof RetentionPolicy)[];
/** m-retention：确保拿到完整策略（宿主未返回/字段缺失 → 缺省补齐；绝不产出 undefined 字段）。 */
export declare function normalizeRetentionPolicy(raw: Partial<RetentionPolicy> | undefined): RetentionPolicy;
/** 保留策略相等判定（脏检查用；缺省补齐后再比，避免 undefined 与缺省值的伪差异）。 */
export declare function retentionPolicyEquals(a: RetentionPolicy | undefined, b: RetentionPolicy | undefined): boolean;
/** 上次运行状态 → Badge kind（success→ok / skipped→info / failed→error / 未知→info）。 */
export declare function backupRunBadgeKind(status: BackupRunStatus | undefined): 'info' | 'ok' | 'warn' | 'error';
/** 判断草稿相对已保存配置是否有未保存修改（决定「保存设置」按钮可用性）。 */
export declare function backupDraftDirty(draft: BackupScheduleDraft, saved: BackupScheduleStatus | null): boolean;
/** 立即备份结果摘要（供 UI 展示；不含 secret）。 */
export declare function backupRunSummary(run: BackupRunResult): {
    status: BackupRunStatus;
    zip: string | null;
    sizeBytes: number | null;
    skipReason: string | null;
    error: string | null;
};
/**
 * 宿主 BackupRunResult.skipReason 的结构化投影；未知 token 落 'other'（不静默当成功）。
 *
 * 锁相关四种分开：宿主按 lockSkipToken() 分档发 token（issue：locks 目录为空也说「锁被占用」）。
 * 'locked' 只表示「真被另一项活任务持有」，残留锁与 SAFE MODE 各有自己的处置方向。
 */
export type BackupSkipReason = 'disabled' | 'running' | 'conflict' | 'locked'
/** 残留锁（含心跳降级）：重试/重启都不会自愈，必须去事故恢复回收 */
 | 'lock-stale'
/** 锁不可用（目录 IO/权限/未知状态）：稍后重试 */
 | 'lock-unavailable'
/** SAFE MODE 阻断写入：锁目录通常是空的，处置入口是事故恢复 */
 | 'safe-mode' | 'other';
/** 立即备份结果 → 客户端提示通道（壳据 kind 选 toast，据 reason 选文案键）。 */
export type BackupRunOutcome = {
    kind: 'ok';
} | {
    kind: 'skipped';
    reason: BackupSkipReason;
} | {
    kind: 'error';
    message: string | null;
};
/**
 * issue #43：宿主 `/backup-schedule/run` 对 `skipped` / `failed` 也回 HTTP 200 + `ok:true`
 * （见 src/index.ts 的 backup-schedule/run 路由），所以**不能**用「有没有抛异常」判成败 ——
 * 那会把「定时备份未启用 → 一个备份文件都没产出」读成「备份完成」。
 *
 * 本函数只做语义投影（零文案）：success → ok；skipped → 结构化 reason（**未知 token 归一为 other**，
 * 绝不把机器 token 原样摆到用户面前——仓库既有纪律：用户可见文本里不留裸 token）；
 * 其余（含 failed 与未来新增 status）→ error，fail-safe 地绝不宣称成功。
 * `failed` 但宿主没给出可用错误文本（undefined / 空串 / 全空白）→ message 为 null，由壳层回退通用文案
 * （否则会渲染出「备份失败：」这种半截提示）。
 */
export declare function backupRunOutcome(run: BackupRunResult): BackupRunOutcome;
