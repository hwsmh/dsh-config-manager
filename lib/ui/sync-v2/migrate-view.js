function actionForBlocker(reason) {
    switch (reason) {
        case 'state-corrupt':
        case 'state-unreadable':
        case 'target-conflict':
            return 'reset-corrupt-state';
        case 'snapshot-encrypted-locked':
            return 'provide-encryption-password';
        case 'unknown-section':
            return 'upgrade-plugin-first';
        case 'snapshot-corrupt':
        case 'snapshot-unreadable':
            return 'reset-corrupt-state';
    }
}
function actionForWarning(code) {
    if (code === 'pending-merge-preserved')
        return 'resolve-v1-pending-merge';
    return 'none';
}
/** 把三段式迁移计划投影为向导视图模型。 */
export function projectMigrationWizardView(plan, planId) {
    const blockers = plan.blockers.map((b) => ({
        reason: b.reason,
        path: b.path,
        detail: b.detail,
        recommendedAction: actionForBlocker(b.reason),
    }));
    const warnings = plan.warnings.map((w) => ({
        code: w.code,
        section: w.section,
        detail: w.detail,
        recommendedAction: actionForWarning(w.code),
    }));
    const canResetCorrupt = blockers.some((b) => b.recommendedAction === 'reset-corrupt-state');
    const hasPendingMergeWarning = warnings.some((w) => w.code === 'pending-merge-preserved');
    return {
        status: plan.status,
        planId,
        canExecute: plan.status === 'ready' && blockers.length === 0,
        canResetCorrupt,
        hasPendingMergeWarning,
        rescanCount: plan.rescanRequired.length,
        blockers,
        warnings,
    };
}
//# sourceMappingURL=migrate-view.js.map