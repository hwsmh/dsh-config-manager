/**
 * 环境页「健康」2×2 概览卡的纯函数展示模型（零 DOM / 零 node 依赖，node 可测）。
 *
 * 职责：把各诊断端点的原始数据投影为四张概览卡所需的数字与状态判定，
 * 组件层只做装配与渲染，不在 JSX 里散落业务计算。
 */
import type { SessionHealthResponse } from '../session-inventory-view.ts';
import type { SessionLayoutPlanView } from '../session-layout-view.ts';
import type { AuditReportInput, CoverageCount } from '../coverage-audit-view.ts';
import type { rollbackRetentionLimits } from '../rollback-view.ts';
export type RollbackRetentionLimits = ReturnType<typeof rollbackRetentionLimits>;
export type EnvironmentHealthDetail = 'layout' | 'coverage' | 'sessions' | 'rollback';
export interface LayoutCardSummary {
    /** 待归位/待处理的条目数（优先取只读计划的 move+quarantine，未出计划时取体检候选数） */
    pendingCount: number;
    /** 需隔离副本数 */
    quarantineCount: number;
    /** 待选定保留哪一份的重复 id 数 */
    needsKeepCount: number;
    /** 仅报告（跳过）条数 */
    onlyReportCount: number;
    /** 是否存在「首帧没有 cwd」导致仅报告的条目 */
    hasMissingCwd: boolean;
    /** 数据是否已就绪 */
    ready: boolean;
}
export declare function buildLayoutCardSummary(response: SessionHealthResponse | null, plan: SessionLayoutPlanView | null): LayoutCardSummary;
export interface CoverageCardSummary {
    ready: boolean;
    covered: CoverageCount;
    skipped: CoverageCount;
    dynamic: CoverageCount;
    partial: boolean;
    partialReasonKey: string | null;
}
export declare function buildCoverageCardSummary(report: AuditReportInput | null): CoverageCardSummary;
export interface SessionHealthCardSummary {
    ready: boolean;
    total: number;
    needsAttention: number;
    structurallyChecked: number;
    deepVerified: number;
    deepUnverified: number;
}
export declare function buildSessionHealthCardSummary(response: SessionHealthResponse | null): SessionHealthCardSummary;
export interface RollbackCardSummary {
    ready: boolean;
    points: number;
    sessions: number;
    ledgerBytes: number | null;
    autoEnabled: boolean | null;
    limits: RollbackRetentionLimits | null;
}
export declare function buildRollbackCardSummary(input: {
    ready: boolean;
    points: number;
    sessions: number;
    ledgerBytes: number | null;
    autoEnabled: boolean | null;
    limits: RollbackRetentionLimits | null;
}): RollbackCardSummary;
/** 格式化「上次体检」时刻为 `HH:mm`（本地 24 小时制）；未体检返回 null。 */
export declare function formatLastCheckTime(timestampMs: number | null): string | null;
/** 千分位格式化整数（未知返回 null）。 */
export declare function formatCountNumber(n: number | null): string | null;
