/** 计划 §10 B7：远端 objects 骤降 > 30% 即拒绝。 */
export const DEFAULT_MAX_DROP_RATIO = 0.3;
function countEntries(record) {
    return Object.keys(record).length;
}
function refuse(risk, code, message, detail) {
    return { decision: 'refuse', risk, code, message, detail };
}
function allow(reason, detail) {
    const result = { decision: 'allow', reason };
    if (detail !== undefined)
        result.detail = detail;
    return result;
}
/**
 * 提交前远端观测闸门。
 *
 * 判定顺序：损坏 → 缺失 → 加密不变量 → 骤降。顺序即优先级：
 * 损坏时谈骤降没有意义（数值不可信）。
 */
export function evaluateRemoteSafety(input) {
    const maxDropRatio = input.maxDropRatio ?? DEFAULT_MAX_DROP_RATIO;
    const previous = input.previous;
    const remote = input.remote;
    if (remote.status === 'corrupt') {
        return refuse('R-03', 'remote-manifest-corrupt', `remote manifest corrupt: ${remote.reason} (not the same as missing)`, {
            reason: remote.reason,
        });
    }
    if (remote.status === 'missing') {
        if (previous === null) {
            return allow('first-push: no baseline and remote manifest missing');
        }
        const previousObjects = countEntries(previous.objects);
        if (previousObjects === 0) {
            return allow('remote-missing-but-baseline-empty');
        }
        return refuse('R-01', 'remote-vanished', `remote manifest vanished but baseline recorded ${previousObjects} objects => refusing empty-remote commit`, { previousObjects });
    }
    const manifest = remote.manifest;
    if (input.encrypted) {
        const sectionCount = countEntries(manifest.sections);
        if (sectionCount === 0) {
            return refuse('R-02', 'encrypted-sections-empty', 'encrypted channel manifest.sections empty => content safety net disabled, refusing commit', { sectionCount });
        }
        const plainSections = Object.entries(manifest.sections)
            .filter(([, section]) => !section.encrypted)
            .map(([id]) => id);
        if (plainSections.length > 0) {
            return refuse('R-02', 'encrypted-section-not-marked', `encrypted channel has unmarked sections: ${plainSections.join(',')}`, { plainSections: plainSections.join(',') });
        }
    }
    if (previous !== null) {
        const previousObjects = countEntries(previous.objects);
        const nextObjects = countEntries(manifest.objects);
        if (previousObjects > 0) {
            const dropRatio = (previousObjects - nextObjects) / previousObjects;
            if (dropRatio > maxDropRatio) {
                return refuse('R-01', 'remote-objects-collapsed', `remote objects dropped from ${previousObjects} to ${nextObjects} ` +
                    `(drop ${(dropRatio * 100).toFixed(1)}% > ${(maxDropRatio * 100).toFixed(0)}%) => refusing commit`, { previousObjects, nextObjects, dropRatio });
            }
        }
        const previousSections = countEntries(previous.sections);
        const nextSections = countEntries(manifest.sections);
        if (previousSections > 0) {
            const sectionDrop = (previousSections - nextSections) / previousSections;
            if (sectionDrop > maxDropRatio) {
                return refuse('R-01', 'remote-sections-collapsed', `remote sections dropped from ${previousSections} to ${nextSections} (drop ${(sectionDrop * 100).toFixed(1)}%) => refusing commit`, { previousSections, nextSections, dropRatio: sectionDrop });
            }
        }
    }
    return allow('remote-observation-consistent', {
        objects: countEntries(manifest.objects),
        sections: countEntries(manifest.sections),
    });
}
/**
 * 完整性闸门（R-02）。
 *
 * 关键点：`unsupported` **不是通过**。v1 的失效链条正是「加密对象做不了内容比对 ⇒
 * 判 unknown ⇒ 跳过检查」。v2 在这里把 unknown 显式变成拒绝：通道证明不了，就不要提交。
 */
export function evaluateIntegrityGate(checks) {
    for (const check of checks) {
        if (check.verdict === 'ok')
            continue;
        if (check.verdict === 'mismatch') {
            return refuse('R-02', 'integrity-mismatch', `object ${check.path} mismatch (expected ${check.expected})`, {
                path: check.path,
                expected: check.expected,
            });
        }
        if (check.verdict === 'missing') {
            return refuse('R-02', 'integrity-missing', `object ${check.path} missing on remote`, { path: check.path });
        }
        return refuse('R-02', 'integrity-unverified', `object ${check.path} integrity unsupported => must not count as pass`, { path: check.path });
    }
    return allow(`integrity-all-ok: ${checks.length} objects verified`, { objects: checks.length });
}
//# sourceMappingURL=safety-gate.js.map