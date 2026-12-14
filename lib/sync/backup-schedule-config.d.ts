import type { SectionId } from '../schema/types.ts';
import type { RetentionPolicy } from './retention-policy.ts';
export declare const BACKUP_SCHEDULE_FILE = "backup-schedule.json";
export declare const BACKUP_SCHEDULE_SCHEMA_VERSION = 1;
export declare const BACKUP_SESSIONS_LIMIT_MIN = 1;
export declare const BACKUP_SESSIONS_LIMIT_MAX = 10000;
/** 定时备份支持按区域细选（includeItems）的分区集合 */
export type BackupIncludeItemsSection = Extract<SectionId, 'pluginData' | 'pluginAssets'>;
export type BackupScheduleIncludeItems = Partial<Record<BackupIncludeItemsSection, string[]>>;
/** 定时备份间隔档位（全量备份无需太频繁；默认 24h）。
 *  - '6h' | '12h' | '24h' | '7d'：固定间隔；
 *  - 'custom'：每周固定时刻（见 customSchedule）。 */
export type BackupInterval = '6h' | '12h' | '24h' | '7d' | 'custom';
/**
 * 自定义（每周固定时刻）档配置：
 * - dayOfWeek：0-6（0 = 周日，1 = 周一 … 6 = 周六）；
 * - hour：0-23；
 * - minute：0-59。
 * 语义 = 每周该时刻触发一次全量备份（错过的时间点不补跑——下次排期自然对齐）。
 */
export interface BackupWeeklySchedule {
    dayOfWeek: number;
    hour: number;
    minute: number;
}
/** 缺省间隔 */
export declare const DEFAULT_BACKUP_INTERVAL: BackupInterval;
/** 缺省启动触发最小间隔阈值（1 小时，防频繁重启反复备份） */
export declare const DEFAULT_STARTUP_MIN_INTERVAL_MS: number;
/** 最近一次定时备份执行状态 */
export type BackupRunStatus = 'success' | 'skipped' | 'failed';
/** 定时备份配置（持久化面） */
export interface BackupScheduleConfig {
    /** 总开关 */
    enabled: boolean;
    /** 备份间隔档位 */
    interval: BackupInterval;
    /** custom 档的每周固定时刻（仅 interval='custom' 时有意义；写入/读取宽容：其他档位忽略） */
    customSchedule?: BackupWeeklySchedule;
    /** 重启触发的「启动备份」最小间隔阈值（ms） */
    startupMinIntervalMs: number;
    /**
     * m-retention：定时备份产物的保留策略（GFS 分层）。
     * 缺省/缺字段 = `DEFAULT_RETENTION_POLICY`（= 既有的「保留最近 10 个」）；
     * 非法值 → 回退缺省（读取宽容，绝不崩——见 readBackupSchedule 的 warning 语义）。
     */
    retention?: RetentionPolicy;
    /**
     * 自定义定时备份分区列表；缺省（undefined）= 默认按各 adapter.defaultIncluded 全量推荐导出。
     * 安全不变量：永不含 `'secrets'`；`'attachments'` 仅在同时包含 `'sessions'` 时有效。
     */
    sections?: SectionId[];
    /**
     * 勾选 `sessions` 时的最近会话数量上限（正整数 1..10000）；缺省（undefined）= 全部会话。
     */
    sessionsLimit?: number;
    /**
     * 插件数据分区（`pluginData` / `pluginAssets`）的区域级白名单；
     * 缺省或对应键缺席 = 备份该分区的全部区域；非空数组 = 仅备份指定的区域单元 id。
     */
    includeItems?: BackupScheduleIncludeItems;
    /** 连续失败计数（用于通知判定） */
    consecutiveFailures: number;
    /** 最近一次执行时间（ISO-8601 UTC）；''/undefined = 从未执行 */
    lastRunAt?: string;
    /** 最近一次执行状态 */
    lastRunStatus?: BackupRunStatus;
    lastRunMessage?: string;
}
/** 缺省配置（首次无文件 / 损坏 / 不支持 schema 时回退） */
export declare function defaultBackupSchedule(): BackupScheduleConfig;
/**
 * 解析并校验持久化的保留策略（m-retention）：
 * 缺字段 / 非法 → 返回缺省策略（读取宽容，绝不崩）。
 * 校验走 `validateRetentionPolicy`（与 UI/host 草稿校验同一实现，避免两套规则漂移）。
 */
export declare function parseRetentionPolicy(raw: unknown): RetentionPolicy;
/** 定时备份是否允许选择该分区：已注册 SectionId 且绝不含 secrets。 */
export declare function isSelectableBackupSection(v: unknown): v is SectionId;
/**
 * 宽容解析持久化的自定义备份分区（读盘绝不崩）：
 * - 非数组 / 过滤后为空 → undefined（回退默认推荐导出）；
 * - 剔除非法值与 `'secrets'`，按 `SECTION_IDS` 顺序去重；
 * - 若不含 `'sessions'`，自动剥离 `'attachments'`（附件只随会话存在）。
 */
export declare function parseBackupSections(raw: unknown): SectionId[] | undefined;
/** 宽容解析持久化的会话数量上限：仅 1..10000 的整数有效，其余回退 undefined（全部会话）。 */
export declare function parseBackupSessionsLimit(raw: unknown): number | undefined;
/** 宽容解析持久化的区域级白名单（仅 pluginData / pluginAssets 且对应分区已在 sections 内）。 */
export declare function parseBackupIncludeItems(raw: unknown, sections: readonly SectionId[] | undefined): BackupScheduleIncludeItems | undefined;
/** 间隔 → ms 换算（固定间隔档；'custom' 无固定周期 → NaN，调用方改用 nextBackupDelayMs） */
export declare function backupIntervalToMs(interval: BackupInterval): number;
/** 校验自定义周档（0-6 周几 / 0-23 时 / 0-59 分）；非法返回 null。 */
export declare function parseWeeklySchedule(v: unknown): BackupWeeklySchedule | null;
/**
 * 计算下一次「定时备份」触发的 delay ms（相对 now；至少 >0）。
 * - 固定间隔档：直接返回 interval ms（与旧行为一致——从上次排期算固定周期）；
 * - 'custom'：计算从 now 到下一个匹配「周几 时:分」时刻的毫秒数（跨周自动对齐；
 *   若今天正好是该时刻且已过 → 排到下周同刻；未过 → 今天同刻）。
 * 配置非法（custom 无 valid customSchedule）→ 返回 null（调用方不排期）。
 */
export declare function nextBackupDelayMs(cfg: Pick<BackupScheduleConfig, 'interval' | 'customSchedule'>, now?: Date): number | null;
/** 读取定时备份配置；文件不存在 / 损坏 / 不支持 schema → 缺省值（不抛错）。 */
export declare function readBackupSchedule(dir: string): Promise<BackupScheduleConfig>;
/** 写入定时备份配置（原子写：临时文件 + rename；自动创建目录）。 */
export declare function writeBackupSchedule(dir: string, cfg: BackupScheduleConfig): Promise<void>;
