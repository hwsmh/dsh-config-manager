/** 判定清单状态：形状不认识一律 `unknown`（宁可未知，也不拿半条事实冒充全量）。 */
export function fileSectionRedactionState(raw) {
    if (!Array.isArray(raw))
        return 'unknown';
    return raw.length === 0 ? 'empty' : 'recorded';
}
/**
 * 单条归一化：坏条目返回 undefined（调用方丢弃）。
 *
 * 为什么不给缺字段的值补默认：补出来的 `section`/`path` 会指向一个**可能不存在的位置**，
 * 那比不报更糟 —— 用户按报告去核对会一无所获。`excluded` 缺原因码时用机器码占位 `unknown`
 * （文案里明说「原因码：unknown」，不伪造成 `credentials-file` 之类具体原因）。
 */
function normalizeRow(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const rec = raw;
    if (typeof rec.section !== 'string' || rec.section === '')
        return undefined;
    if (typeof rec.path !== 'string' || rec.path === '')
        return undefined;
    if (rec.action !== 'redacted' && rec.action !== 'excluded')
        return undefined;
    const reason = typeof rec.reason === 'string' && rec.reason !== '' ? rec.reason : 'unknown';
    return { section: rec.section, path: rec.path, action: rec.action, reason };
}
/**
 * 生成报告行。
 *
 * @returns `undefined` = **未知**（清单缺失或形状不认识）→ 调用方**不要**出行，也不要把「未知」
 *          渲染成「没有脱敏」；数组 = 已知（可能是空数组：读到的是空清单）。
 *
 * 行序即清单原序（源机写入顺序，见 `exporter.ts:403-406`），不做重排或去重 —— 报告要能反查原清单。
 */
export function reportFileSectionRedactions(raw, msg) {
    const state = fileSectionRedactionState(raw);
    if (state === 'unknown')
        return undefined;
    const rows = raw.map(normalizeRow).filter((r) => r !== undefined);
    return rows.map((row) => row.action === 'redacted'
        ? msg('sync.fileSectionSecretRedacted', { section: row.section, path: row.path })
        : msg('sync.fileSectionSecretExcluded', { section: row.section, path: row.path, reason: row.reason }));
}
//# sourceMappingURL=file-section-redaction-report.js.map