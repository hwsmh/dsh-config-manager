import type { MigrationPlan, MigrationRunResult, MigrationVerifyReport } from './types.ts';
import type { PlanMigrationOptions } from './plan.ts';
/** 带盘面指纹的三段式迁移计划。 */
export interface PlannedMigrationWithId {
    readonly planId: string;
    readonly plan: MigrationPlan;
}
/** 受控重建归档结果。 */
export interface ResetCorruptResult {
    readonly archiveDir: string;
    readonly archivedFiles: readonly string[];
    readonly removedFiles: readonly string[];
}
/** v1 → v2 只读桥接摘要（从最新可读明文 v1 快照抽取，供首轮过渡对比）。 */
export interface V1ToV2BridgeHint {
    readonly sourceSnapshotId: string;
    readonly createdAt: string;
    readonly sectionIds: readonly string[];
    readonly fileCount: number;
}
/** 计算计划的确定性指纹（绑定状态 + 目标路径与字节，不依赖 takenAt 时间戳）。 */
export declare function computeMigrationPlanId(plan: MigrationPlan): string;
/** 阶段一（预览）：只读计算迁移计划与 `planId`（零写入）。 */
export declare function planMigrationWithId(options: PlanMigrationOptions): Promise<PlannedMigrationWithId>;
/**
 * 阶段二（执行）：重算当前盘面计划并比对 `expectedPlanId`，
 * 盘面已变时以 `plan-changed` 拒绝执行；通过后执行迁移并自动运行 `verifyMigration`。
 */
export declare function executeMigrationWithPlanId(options: PlanMigrationOptions, expectedPlanId: string): Promise<{
    readonly run: MigrationRunResult;
    readonly verify: MigrationVerifyReport;
}>;
/**
 * 受控重建出口（针对 `state-corrupt` / `target-conflict` 阻塞）：
 * 先把既有状态与迁移产物完整归档备份到 `archiveDir`，确认归档成功后才移除原文件，
 * 让 v2 以本机当前文件重新扫描建立干净基线，绝不静默丢失取证字节。
 */
export declare function resetCorruptMigrationState(options: {
    readonly syncDir: string;
    readonly archiveDir: string;
    readonly includeV1State?: boolean;
}): Promise<ResetCorruptResult>;
/**
 * v1 → v2 只读桥接摘要：从给定的本地 v1 快照目录中挑选最新一份可读明文快照，
 * 提取对象与分区摘要供首轮迁移对比（只读，不修改任何 v1 文件）。
 */
export declare function bridgeV1SnapshotToV2RemoteHint(snapshotDirs: readonly string[]): Promise<V1ToV2BridgeHint | null>;
