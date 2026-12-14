import type { MigrationPlan, MigrationRollbackResult, MigrationRunResult, MigrationVerifyReport } from './types.ts';
import type { PlanMigrationOptions } from './plan.ts';
/** 目标路径 → 当前字节的 sha256（不存在 = null）。dry-run 断言「字节不变」就靠它。 */
export declare function fingerprintFiles(paths: readonly string[]): Promise<Record<string, string | null>>;
/**
 * 执行迁移计划。
 *
 * - `ready` → 先落事务快照，再逐目标写盘；任一步失败立即按快照回滚，返回 `rolled-back`。
 * - `up-to-date` / `nothing-to-migrate` → 零写入，返回 `applied`（幂等重跑不该再造一次写）。
 * - `blocked` → 抛 `plan-not-ready`，一个字节都不动（计划里有 blocker 时执行就是把问题写进盘）。
 */
export declare function executeMigration(plan: MigrationPlan): Promise<MigrationRunResult>;
/**
 * 回滚一次已执行的迁移。
 *
 * 快照文件是唯一凭据：找不到就失败（`rollback-failed`），绝不「大概是空的就当没写过」。
 */
export declare function rollbackMigration(syncDir: string, txId: string): Promise<MigrationRollbackResult>;
/**
 * 执行后的整体校验：计划重跑必须变成 `up-to-date`，清单必须能过 v2 校验器。
 *
 * 「重跑后 up-to-date」比任何字段比对都强：它证明盘上字节与计划期望逐字节相同、且幂等。
 */
export declare function verifyMigration(options: PlanMigrationOptions): Promise<MigrationVerifyReport>;
