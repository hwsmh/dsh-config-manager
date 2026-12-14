/**
 * 覆盖体检报告（`report/audit.json`）的类型与**纯解析器**（2026-11-24 extras 计划 §3k.1 冻结）。
 *
 * 为什么解析器也放在 schema 层：它是**跨端共用的契约检查** —— 导出侧（S2 的 `runCoverageAudit`）、
 * 包内 `report/audit.json`（S3 写入）、`dcm audit --compare`（S6）与 `POST /coverage-audit`（S5）
 * 必须对「什么算一份合法报告」只有一份实现。读取端永远不信任包内文件（ZIP 视为不可信）：
 * 解析失败只返回 `{ ok: false, code: 'audit-invalid' }`，不抛异常、不回显原文。
 *
 * 分层：本文件只依赖 schema 内模块与 `src/utils`，**不 import `src/core/**`**。
 */
import { parseJsonSafe } from '../utils/json.js';
import { SECTION_IDS } from './section-registry.js';
const BUCKETS = ['covered', 'skipped', 'unknown', 'dynamic'];
const SKIP_CODES = [
    'sensitive', 'too-large', 'budget', 'unreadable', 'symlink', 'nodeModules', 'otherProfile',
    'cache', 'log', 'tmp', 'dotGit', 'envOverride', 'sameContent',
];
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isNonNegativeInt(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}
function hasOnlyKeys(record, allowed) {
    return Object.keys(record).every((key) => allowed.includes(key));
}
function parseEntry(value) {
    if (!isRecord(value))
        return null;
    const relPath = value['relPath'];
    const bucket = value['bucket'];
    if (typeof relPath !== 'string' || relPath === '')
        return null;
    if (typeof bucket !== 'string' || !BUCKETS.includes(bucket))
        return null;
    const entry = { relPath, bucket: bucket };
    const sectionId = value['sectionId'];
    if (sectionId !== undefined) {
        if (typeof sectionId !== 'string' || !SECTION_IDS.includes(sectionId))
            return null;
        entry.sectionId = sectionId;
    }
    const skipCode = value['skipCode'];
    if (skipCode !== undefined) {
        if (typeof skipCode !== 'string' || !SKIP_CODES.includes(skipCode))
            return null;
        entry.skipCode = skipCode;
    }
    const sizeBytes = value['sizeBytes'];
    if (sizeBytes !== undefined) {
        if (!isNonNegativeInt(sizeBytes))
            return null;
        entry.sizeBytes = sizeBytes;
    }
    const mtimeMs = value['mtimeMs'];
    if (mtimeMs !== undefined) {
        if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs) || mtimeMs < 0)
            return null;
        entry.mtimeMs = mtimeMs;
    }
    const coverage = value['coverage'];
    if (coverage !== undefined) {
        if (coverage !== 'full' && coverage !== 'partial')
            return null;
        entry.coverage = coverage;
    }
    const contentUnverified = value['contentUnverified'];
    if (contentUnverified !== undefined) {
        if (typeof contentUnverified !== 'boolean')
            return null;
        entry.contentUnverified = contentUnverified;
    }
    // 未知字段直接拒绝：报告是对账依据，静默忽略等于让两份报告「看起来相同」。
    if (!hasOnlyKeys(value, [
        'relPath', 'bucket', 'sectionId', 'skipCode', 'sizeBytes', 'mtimeMs', 'coverage', 'contentUnverified',
    ]))
        return null;
    return entry;
}
/**
 * 解析并校验一份 `report/audit.json`。
 *
 * 只做形状校验（不解释数值、不比较两份报告）：任何一处不符都只返回 `audit-invalid`。
 * 调用方（S6 `--compare` / S5 端点）负责把 code 映射成用户可见文案。
 */
export function parseAuditReport(text) {
    if (typeof text !== 'string' || text.trim() === '')
        return { ok: false, code: 'audit-invalid' };
    let parsed;
    try {
        parsed = parseJsonSafe(text);
    }
    catch {
        // 坏 JSON 与形状不符同码：读取端只需要「这份报告不可用」，不区分细节（也不回显原文）。
        return { ok: false, code: 'audit-invalid' };
    }
    if (!isRecord(parsed))
        return { ok: false, code: 'audit-invalid' };
    if (parsed['schemaVersion'] !== 1)
        return { ok: false, code: 'audit-invalid' };
    const createdAt = parsed['createdAt'];
    if (typeof createdAt !== 'string' || createdAt === '' || Number.isNaN(Date.parse(createdAt))) {
        return { ok: false, code: 'audit-invalid' };
    }
    if (typeof parsed['home'] !== 'string')
        return { ok: false, code: 'audit-invalid' };
    if (typeof parsed['partial'] !== 'boolean')
        return { ok: false, code: 'audit-invalid' };
    const partialReason = parsed['partialReason'];
    if (partialReason !== undefined && partialReason !== 'budget')
        return { ok: false, code: 'audit-invalid' };
    const totals = parsed['totals'];
    if (!isRecord(totals))
        return { ok: false, code: 'audit-invalid' };
    if (!isNonNegativeInt(totals['entries']) || !isNonNegativeInt(totals['bytes']))
        return { ok: false, code: 'audit-invalid' };
    const unscanned = totals['unscanned'];
    if (!Array.isArray(unscanned) || !unscanned.every((v) => typeof v === 'string'))
        return { ok: false, code: 'audit-invalid' };
    const buckets = parsed['buckets'];
    if (!isRecord(buckets))
        return { ok: false, code: 'audit-invalid' };
    if (!hasOnlyKeys(buckets, BUCKETS))
        return { ok: false, code: 'audit-invalid' };
    for (const bucket of BUCKETS) {
        if (!isNonNegativeInt(buckets[bucket]))
            return { ok: false, code: 'audit-invalid' };
    }
    const sections = parsed['sections'];
    if (!isRecord(sections))
        return { ok: false, code: 'audit-invalid' };
    // 每个分区都必须有结论（缺一行 = 报告与当前分区集合不一致 ⇒ 不可对账），未知分区同理。
    if (!hasOnlyKeys(sections, SECTION_IDS))
        return { ok: false, code: 'audit-invalid' };
    for (const id of SECTION_IDS) {
        const row = sections[id];
        if (!isRecord(row))
            return { ok: false, code: 'audit-invalid' };
        if (typeof row['covered'] !== 'boolean')
            return { ok: false, code: 'audit-invalid' };
        if (row['partialCoverage'] !== undefined && typeof row['partialCoverage'] !== 'boolean') {
            return { ok: false, code: 'audit-invalid' };
        }
    }
    const rawEntries = parsed['entries'];
    if (!Array.isArray(rawEntries))
        return { ok: false, code: 'audit-invalid' };
    const entries = [];
    for (const raw of rawEntries) {
        const entry = parseEntry(raw);
        if (entry === null)
            return { ok: false, code: 'audit-invalid' };
        entries.push(entry);
    }
    const report = {
        schemaVersion: 1,
        createdAt,
        home: parsed['home'],
        partial: parsed['partial'],
        ...(partialReason === undefined ? {} : { partialReason }),
        totals: {
            entries: totals['entries'],
            bytes: totals['bytes'],
            unscanned: [...unscanned],
        },
        buckets: {
            covered: buckets['covered'],
            skipped: buckets['skipped'],
            unknown: buckets['unknown'],
            dynamic: buckets['dynamic'],
        },
        sections: Object.fromEntries(SECTION_IDS.map((id) => {
            const row = sections[id];
            const coverage = { covered: row['covered'] };
            if (row['partialCoverage'] !== undefined)
                coverage.partialCoverage = row['partialCoverage'];
            return [id, coverage];
        })),
        entries,
    };
    return { ok: true, report };
}
//# sourceMappingURL=audit-report.js.map