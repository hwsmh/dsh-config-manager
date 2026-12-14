const REASON_ORDER = ['bucket', 'section', 'skip', 'coverage', 'size', 'content'];
function hashOf(map, relPath) {
    if (map === undefined)
        return undefined;
    const value = map[relPath];
    if (typeof value !== 'string')
        return undefined;
    const norm = value.trim().toLowerCase();
    return norm === '' ? undefined : norm;
}
function rowOf(entry, hasHash) {
    const row = { relPath: entry.relPath, bucket: entry.bucket, hasHash };
    if (entry.sectionId !== undefined)
        row.sectionId = entry.sectionId;
    if (entry.skipCode !== undefined)
        row.skipCode = entry.skipCode;
    if (entry.coverage !== undefined)
        row.coverage = entry.coverage;
    if (entry.sizeBytes !== undefined)
        row.sizeBytes = entry.sizeBytes;
    return row;
}
function byRelPath(left, right) {
    return left.relPath < right.relPath ? -1 : left.relPath > right.relPath ? 1 : 0;
}
/**
 * 对比两份体检报告。
 *
 * `left` = 基线（较早的机器 / 较早的报告），`right` = 现状。`added` 因此是「右有左无」，
 * 与 `git diff` 的直觉一致（新出现的路径）。
 */
export function compareAuditReports(left, right, options = {}) {
    const leftHashes = options.leftHashes;
    const rightHashes = options.rightHashes;
    const leftByPath = new Map();
    for (const entry of left.entries)
        leftByPath.set(entry.relPath, entry);
    const rightByPath = new Map();
    for (const entry of right.entries)
        rightByPath.set(entry.relPath, entry);
    const added = [];
    const removed = [];
    const changed = [];
    const unchanged = [];
    const unknowns = [];
    let leftHashCount = 0;
    let rightHashCount = 0;
    // 只统计「两侧都出现过」的摘要：单侧摘要对判定没有意义，但计数要如实反映两侧可用量。
    for (const entry of left.entries)
        if (hashOf(leftHashes, entry.relPath) !== undefined)
            leftHashCount += 1;
    for (const entry of right.entries)
        if (hashOf(rightHashes, entry.relPath) !== undefined)
            rightHashCount += 1;
    for (const [relPath, rightEntry] of rightByPath) {
        const leftEntry = leftByPath.get(relPath);
        if (leftEntry === undefined) {
            added.push(rowOf(rightEntry, hashOf(rightHashes, relPath) !== undefined));
            continue;
        }
        const leftHash = hashOf(leftHashes, relPath);
        const rightHash = hashOf(rightHashes, relPath);
        const leftRow = rowOf(leftEntry, leftHash !== undefined);
        const rightRow = rowOf(rightEntry, rightHash !== undefined);
        const reasons = new Set();
        if (leftEntry.bucket !== rightEntry.bucket)
            reasons.add('bucket');
        if (leftEntry.sectionId !== rightEntry.sectionId)
            reasons.add('section');
        if (leftEntry.skipCode !== rightEntry.skipCode)
            reasons.add('skip');
        if (leftEntry.coverage !== rightEntry.coverage)
            reasons.add('coverage');
        // 内容档：只在「这一行是文件」时才有意义（目录 / 结构行 / 跳过行没有尺寸可比）。
        // 判据是「有尺寸或有摘要」而不是 bucket —— 未归属分区的真实文件同样要能判内容。
        const leftSize = leftEntry.sizeBytes;
        const rightSize = rightEntry.sizeBytes;
        const isFile = leftSize !== undefined || rightSize !== undefined || leftHash !== undefined || rightHash !== undefined;
        if (leftHash !== undefined && rightHash !== undefined) {
            if (leftHash !== rightHash)
                reasons.add('content');
        }
        else if (isFile) {
            if (leftSize !== undefined && rightSize !== undefined) {
                // 尺寸不同 = 字节不同（可证）；尺寸相同又没有摘要 = 判不了，进「未知」而不是冒充 changed。
                if (leftSize !== rightSize)
                    reasons.add('size');
                else {
                    unknowns.push({
                        relPath,
                        code: 'no-hash',
                        note: '同尺寸但两侧都没有内容摘要（--deep 未开启或未导出侧车），无法判内容',
                    });
                }
            }
            else if (leftSize !== undefined || rightSize !== undefined) {
                unknowns.push({ relPath, code: 'no-size', note: '至少一侧缺尺寸（结构行或读不出），无法比内容' });
            }
        }
        if (reasons.size === 0) {
            unchanged.push(relPath);
            continue;
        }
        const ordered = REASON_ORDER.filter((reason) => reasons.has(reason));
        changed.push({ relPath, reasons: ordered, left: leftRow, right: rightRow });
    }
    for (const [relPath, leftEntry] of leftByPath) {
        if (rightByPath.has(relPath))
            continue;
        removed.push(rowOf(leftEntry, hashOf(leftHashes, relPath) !== undefined));
    }
    added.sort(byRelPath);
    removed.sort(byRelPath);
    changed.sort(byRelPath);
    unchanged.sort();
    unknowns.sort(byRelPath);
    return {
        added,
        removed,
        changed,
        unchanged,
        unknowns,
        counts: {
            added: added.length,
            removed: removed.length,
            changed: changed.length,
            unchanged: unchanged.length,
            unknown: unknowns.length,
        },
        hashes: { left: leftHashCount, right: rightHashCount },
    };
}
//# sourceMappingURL=audit-compare.js.map