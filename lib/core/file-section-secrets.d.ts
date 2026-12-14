/**
 * 文件类分区内容级凭据脱敏与默认排除（#164 / W8 共享单一事实源）。
 *
 * 抽取自 `src/core/exporter.ts`，供 GUI 导出、同步快照与离线 CLI（`collectBackupEntries`）
 * 共用同一套规则，绝不在离线分支另起第二套正则或排除表。
 */
import type { FileSectionExclusionReason } from '../schema/types.ts';
import type { SecretScanner, SensitiveHit } from './types.ts';
/**
 * 单文件处理字节上限（1 MiB）。超限文件只处理前 1 MiB：
 * 凭据通常出现在配置/脚本的头部；超过上限的剩余部分无法安全改写 —— 若前 1 MiB 已命中凭据，
 * 整个文件被排除（宁可少带一个文件，也不把未改写的命中后半段带出）。
 */
export declare const FILE_SECTION_SCAN_MAX_BYTES: number;
/** 一次导出中所有文件类分区的累计处理字节上限（16 MiB），防「成千上万小文件」拖慢导出 */
export declare const FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES: number;
/** 每个分区最多告警的**不同文件**数（不是 hit 条数）；超出部分由汇总告警兜底。 */
export declare const MAX_FILE_SECTION_WARNINGS_PER_SECTION = 5;
/**
 * 默认排除的凭据文件形态（#164）：命中即整文件不进包（不读内容、不做脱敏），
 * 报告与 manifest 只列路径与原因。命中判定只看相对路径。
 */
export declare const FILE_SECTION_SECRET_EXCLUSIONS: readonly {
    re: RegExp;
    reason: FileSectionExclusionReason;
}[];
/** 文件类分区脱敏结果（`data` 为**最终要写进 ZIP 的**分区数据；未变化时与原对象同一引用） */
export interface FileSectionSecretOutcome {
    data: unknown;
    /** 已实际改写落包字节的命中（path = 分区内相对路径，field = line:N） */
    hits: SensitiveHit[];
    /** 已脱敏的文件相对路径（manifest / 报告用，只有路径） */
    redactedPaths: string[];
    /** 被排除的文件与原因（只有路径与原因码） */
    excluded: {
        path: string;
        reason: FileSectionExclusionReason;
    }[];
    /** 累计预算耗尽后未做凭据检测的文件数（必须告警，不能静默） */
    unscannedCount: number;
    changed: boolean;
}
/** 排除原因码 → `messages.ts` 字典键（报告只给路径与原因，不含值） */
export declare function exclusionReasonMsgKey(reason: FileSectionExclusionReason): string;
/** 无宿主注入扫描器时的最小文本扫描适配器（离线 CLI 与单测共用，规则与模块级 `redactText` 同源）。 */
export declare const NOOP_OBJECT_SECRET_SCANNER: SecretScanner;
/**
 * 文件类分区凭据处理（#164 的唯一实现）：
 *  1. 默认排除 `oauth.json` / `credentials*.{json,yaml,yml}`；
 *  2. `.json/.yaml/.yml/.toml/.env` 文本走文本级脱敏；
 *  3. 其余文本命中凭据 → 整文件排除（`unsupported-file-type`）；
 *  4. 超出单文件上限且窗口内命中 → 整文件排除（`file-too-large`）。
 */
export declare function redactFileSectionSecrets(scanner: SecretScanner, data: unknown): FileSectionSecretOutcome | null;
