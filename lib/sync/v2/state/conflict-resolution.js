import { SyncV2NotFoundError, computeConflictPlanId, } from '../view-types.js';
export class SyncV2ConflictResolveError extends Error {
    code;
    constructor(code, detail, options) {
        super(`sync-v2-conflict:${code}: ${detail}`, options);
        this.name = 'SyncV2ConflictResolveError';
        this.code = code;
    }
}
export function planIdOfStoredConflict(record) {
    return computeConflictPlanId({
        path: record.path,
        reason: record.reason,
        ancestorHash: record.ancestor?.hash ?? null,
        localHash: record.local?.hash ?? null,
        remoteHash: record.remote?.hash ?? null,
    });
}
export function createSyncV2ConflictResolver(deps) {
    const now = deps.now ?? Date.now;
    return {
        async list() {
            const records = await deps.conflictStore.list();
            return records.map((rec) => ({
                path: rec.path,
                reason: rec.reason,
                detectedAt: rec.detectedAt,
                planId: planIdOfStoredConflict(rec),
                ancestorHash: rec.ancestor?.hash ?? null,
                localHash: rec.local?.hash ?? null,
                remoteHash: rec.remote?.hash ?? null,
            }));
        },
        async resolve(input) {
            const stored = await deps.conflictStore.get(input.path);
            if (stored === null) {
                throw new SyncV2NotFoundError(`sync-v2-conflict:not-found: ${input.path}`);
            }
            const currentPlanId = planIdOfStoredConflict(stored);
            if (currentPlanId !== input.planId) {
                throw new SyncV2ConflictResolveError('conflict-plan-changed', `${input.path}: expected ${input.planId}, actual ${currentPlanId}`);
            }
            const localHash = stored.local?.hash ?? null;
            const remoteHash = stored.remote?.hash ?? null;
            let restoreResult;
            if (input.choice === 'keep-local') {
                if (localHash === null) {
                    throw new SyncV2ConflictResolveError('conflict-choice-invalid', `${input.path}: cannot keep-local when local side is absent`);
                }
            }
            else if (input.choice === 'use-remote') {
                if (remoteHash === null) {
                    throw new SyncV2ConflictResolveError('conflict-choice-invalid', `${input.path}: cannot use-remote when remote side is absent`);
                }
                if (deps.restoreVersion === undefined) {
                    throw new SyncV2ConflictResolveError('conflict-resolve-unavailable', `${input.path}: restoreVersion is not wired`);
                }
                restoreResult = await deps.restoreVersion(input.path, remoteHash, { current: localHash });
            }
            else if (input.choice === 'delete') {
                if (localHash !== null) {
                    if (deps.removeLocalObject === undefined) {
                        throw new SyncV2ConflictResolveError('conflict-resolve-unavailable', `${input.path}: removeLocalObject is not wired`);
                    }
                    await deps.removeLocalObject(input.path, localHash);
                }
            }
            else {
                const exhaustive = input.choice;
                throw new SyncV2ConflictResolveError('conflict-choice-invalid', `unsupported choice: ${String(exhaustive)}`);
            }
            await deps.conflictStore.resolve(input.path);
            return {
                path: input.path,
                choice: input.choice,
                planId: currentPlanId,
                resolvedAt: new Date(now()).toISOString(),
                ...(restoreResult === undefined ? {} : { restore: restoreResult }),
            };
        },
    };
}
//# sourceMappingURL=conflict-resolution.js.map