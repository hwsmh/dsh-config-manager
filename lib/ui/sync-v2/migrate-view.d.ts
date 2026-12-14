/**
 * Sync v1 → v2 迁移向导纯视图模型（Phase 3，无 React/DOM 依赖）。
 *
 * 把 `MigrationPlan` 的 blockers / warnings / rescanRequired 映射为可执行的引导动作，
 * 让用户在 `blocked` 或存在 `pendingMerge` 时知道下一步该点什么，而不是面对冷冰冰的机器码。
 */
import type { MigrationBlockerReason, MigrationPlan, MigrationStatus, MigrationWarningCode } from '../../sync/v2/migrate/types.ts';
export type MigrationWizardAction = 'execute-migration' | 'resolve-v1-pending-merge' | 'reset-corrupt-state' | 'upgrade-plugin-first' | 'provide-encryption-password' | 'none';
export interface MigrationBlockerItemView {
    readonly reason: MigrationBlockerReason;
    readonly path: string | null;
    readonly detail: string;
    readonly recommendedAction: MigrationWizardAction;
}
export interface MigrationWarningItemView {
    readonly code: MigrationWarningCode;
    readonly section: string | null;
    readonly detail: string;
    readonly recommendedAction: MigrationWizardAction;
}
export interface MigrationWizardView {
    readonly status: MigrationStatus;
    readonly planId: string;
    readonly canExecute: boolean;
    readonly canResetCorrupt: boolean;
    readonly hasPendingMergeWarning: boolean;
    readonly rescanCount: number;
    readonly blockers: readonly MigrationBlockerItemView[];
    readonly warnings: readonly MigrationWarningItemView[];
}
/** 把三段式迁移计划投影为向导视图模型。 */
export declare function projectMigrationWizardView(plan: MigrationPlan, planId: string): MigrationWizardView;
