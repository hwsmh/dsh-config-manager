import { classifyError, planRetry } from './errors.js';
import { createPhaseController } from './phase.js';
import { evaluateRemoteSafety } from './safety-gate.js';
import { planItemKey } from './types.js';
/** 方向 → 必须具备的能力位。缺一个就不执行（R-06：能力不支持不得静默成功）。 */
const REQUIRED_CAPABILITIES = {
    push: ['write'],
    pull: ['read'],
    bidirectional: ['read', 'write'],
};
function taskDraft(groupId, item, trigger) {
    return {
        kind: 'sync',
        groupId,
        providerId: item.providerId,
        priority: 1,
        idempotencyKey: `sync:${groupId}:${item.providerId}:${item.sectionId}`,
        payload: { sectionId: item.sectionId, trigger },
    };
}
export function createSyncGroup(options) {
    const providers = new Map();
    for (const provider of options.providers) {
        providers.set(provider.id, provider);
    }
    const nowMs = options.now ?? (() => Date.now());
    const random = options.random ?? Math.random;
    function buildRetry(item, failure, attempts, trigger) {
        const attemptsSoFar = attempts?.[planItemKey(item)] ?? 0;
        const decision = planRetry(attemptsSoFar, failure, nowMs(), random);
        const plan = {
            item: { sectionId: item.sectionId, providerId: item.providerId },
            failure,
            retryable: decision.retryable,
            dead: decision.dead,
            attemptsAfterFailure: decision.attemptsAfterFailure,
            task: taskDraft(options.groupId, item, trigger),
        };
        if (decision.nextAttemptAt !== undefined)
            plan.nextAttemptAt = decision.nextAttemptAt;
        return plan;
    }
    async function run(input) {
        const direction = input.direction ?? 'bidirectional';
        const phase = createPhaseController('idle');
        const diagnostics = [];
        const outcomes = [];
        const landed = [];
        const landedObjects = [];
        const retries = [];
        phase.to('detecting');
        const safety = evaluateRemoteSafety({
            previous: input.baseline,
            remote: input.remote,
            encrypted: input.encrypted === true,
            maxDropRatio: options.maxDropRatio,
        });
        if (safety.decision === 'refuse') {
            phase.to('conflict');
            diagnostics.push(`[${safety.risk}] ${safety.code}: ${safety.message}`);
            const refusalResult = {
                groupId: options.groupId,
                mode: options.mode,
                trigger: input.trigger,
                direction,
                phase: phase.current,
                verdict: 'CONFLICT',
                outcomes: [],
                landed: [],
                landedObjects: [],
                notLanded: input.plan.map((item) => ({ sectionId: item.sectionId, providerId: item.providerId })),
                baselineAdvance: [],
                baselineComplete: false,
                retries: [],
                refusal: safety,
                diagnostics,
            };
            return refusalResult;
        }
        diagnostics.push(safety.reason);
        phase.to('scanning');
        phase.to('comparing');
        phase.to('planning');
        phase.to('validating');
        phase.to('snapshotting');
        phase.to('merging');
        phase.to(direction === 'pull' ? 'downloading' : 'uploading');
        // 去重：同一 provider × section 一轮只能执行一次（同一路径不出现两个写者）。
        const seen = new Set();
        const queue = [];
        for (const item of input.plan) {
            const key = planItemKey(item);
            if (seen.has(key)) {
                diagnostics.push(`duplicate execution unit ignored: ${key}`);
                continue;
            }
            seen.add(key);
            queue.push({ sectionId: item.sectionId, providerId: item.providerId });
        }
        let cancelled = false;
        for (let index = 0; index < queue.length; index += 1) {
            const item = queue[index];
            if (item === undefined)
                continue;
            if (input.signal?.aborted) {
                cancelled = true;
                for (let rest = index; rest < queue.length; rest += 1) {
                    const pendingItem = queue[rest];
                    if (pendingItem === undefined)
                        continue;
                    outcomes.push({
                        sectionId: pendingItem.sectionId,
                        providerId: pendingItem.providerId,
                        status: 'skipped',
                        skipReason: 'cancelled',
                    });
                }
                diagnostics.push(`cancelled: ${queue.length - index} execution units not run`);
                break;
            }
            const provider = providers.get(item.providerId);
            if (provider === undefined) {
                const failure = classifyError({ kind: 'unsupported', message: `provider ${item.providerId} not configured` });
                outcomes.push({
                    sectionId: item.sectionId,
                    providerId: item.providerId,
                    status: 'failed',
                    failure,
                });
                retries.push(buildRetry(item, failure, input.attempts, input.trigger));
                continue;
            }
            const missing = REQUIRED_CAPABILITIES[direction].filter((cap) => !provider.capabilities.has(cap));
            if (missing.length > 0) {
                const failure = classifyError({
                    kind: 'unsupported',
                    message: `provider ${item.providerId} missing capability: ${missing.join(',')}`,
                });
                outcomes.push({
                    sectionId: item.sectionId,
                    providerId: item.providerId,
                    status: 'failed',
                    failure,
                });
                retries.push(buildRetry(item, failure, input.attempts, input.trigger));
                continue;
            }
            try {
                const execution = await options.executor.execute(item, {
                    groupId: options.groupId,
                    mode: options.mode,
                    direction,
                    trigger: input.trigger,
                    signal: input.signal,
                });
                if (execution.status === 'succeeded') {
                    outcomes.push({ sectionId: item.sectionId, providerId: item.providerId, status: 'succeeded' });
                    landed.push({ sectionId: item.sectionId, providerId: item.providerId });
                }
                else if (execution.status === 'skipped') {
                    outcomes.push({
                        sectionId: item.sectionId,
                        providerId: item.providerId,
                        status: 'skipped',
                        skipReason: execution.reason,
                    });
                }
                else {
                    // 执行器用返回值表达「失败但已落地一部分」，与抛错同一条记账路径。
                    const failure = classifyError(execution.error);
                    outcomes.push({
                        sectionId: item.sectionId,
                        providerId: item.providerId,
                        status: 'failed',
                        failure,
                    });
                    retries.push(buildRetry(item, failure, input.attempts, input.trigger));
                }
                // C5（DD-03）：落地记录与执行终态解耦 —— 执行器报了什么就收什么。
                // 执行器只在「真的处理完某个对象」时才记录；同分区后面的对象失败/报冲突，
                // 不得让前面已落地的对象失去基线推进资格。
                if (execution.landedObjects !== undefined) {
                    landedObjects.push(...execution.landedObjects);
                }
            }
            catch (error) {
                const failure = classifyError(error);
                outcomes.push({
                    sectionId: item.sectionId,
                    providerId: item.providerId,
                    status: 'failed',
                    failure,
                });
                retries.push(buildRetry(item, failure, input.attempts, input.trigger));
            }
        }
        phase.to('verifying');
        phase.to('committing');
        const failed = outcomes.filter((outcome) => outcome.status === 'failed');
        const succeeded = outcomes.filter((outcome) => outcome.status === 'succeeded');
        const skipped = outcomes.filter((outcome) => outcome.status === 'skipped');
        const conflictFailure = failed.find((outcome) => outcome.failure?.class === 'conflict');
        let target;
        let verdict;
        if (cancelled) {
            target = 'cancelled';
            verdict = succeeded.length > 0 ? 'PARTIAL' : 'CANCELLED';
        }
        else if (conflictFailure !== undefined) {
            target = 'conflict';
            verdict = 'CONFLICT';
        }
        else if (failed.length === 0) {
            target = 'completed';
            verdict = 'PASS';
        }
        else if (succeeded.length > 0) {
            target = 'partially_completed';
            verdict = 'PARTIAL';
        }
        else {
            target = 'failed';
            verdict = 'FAIL';
        }
        phase.to(target);
        const landedKeys = new Set(landed.map(planItemKey));
        const notLanded = queue.filter((item) => !landedKeys.has(planItemKey(item)));
        if (options.retrySink !== undefined) {
            for (const retry of retries) {
                if (!retry.retryable || retry.dead)
                    continue;
                try {
                    await options.retrySink.enqueue(retry.task);
                }
                catch (error) {
                    diagnostics.push(`retry task enqueue failed: ${classifyError(error).message}`);
                }
            }
        }
        diagnostics.push(`outcomes: succeeded=${succeeded.length} failed=${failed.length} skipped=${skipped.length} cancelled=${cancelled}`);
        return {
            groupId: options.groupId,
            mode: options.mode,
            trigger: input.trigger,
            direction,
            phase: phase.current,
            verdict,
            outcomes,
            landed,
            landedObjects,
            notLanded,
            baselineAdvance: landed.map((item) => ({ sectionId: item.sectionId, providerId: item.providerId })),
            baselineComplete: notLanded.length === 0,
            retries,
            diagnostics,
        };
    }
    return {
        groupId: options.groupId,
        mode: options.mode,
        run,
    };
}
//# sourceMappingURL=sync-group.js.map