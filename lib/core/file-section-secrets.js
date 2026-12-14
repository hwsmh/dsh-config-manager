import { redactText as redactTextContent } from '../security/secret-scanner.js';
/**
 * 单文件处理字节上限（1 MiB）。超限文件只处理前 1 MiB：
 * 凭据通常出现在配置/脚本的头部；超过上限的剩余部分无法安全改写 —— 若前 1 MiB 已命中凭据，
 * 整个文件被排除（宁可少带一个文件，也不把未改写的命中后半段带出）。
 */
export const FILE_SECTION_SCAN_MAX_BYTES = 1024 * 1024;
/** 一次导出中所有文件类分区的累计处理字节上限（16 MiB），防「成千上万小文件」拖慢导出 */
export const FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES = 16 * 1024 * 1024;
/** 每个分区最多告警的**不同文件**数（不是 hit 条数）；超出部分由汇总告警兜底。 */
export const MAX_FILE_SECTION_WARNINGS_PER_SECTION = 5;
/** 二进制探测窗口（前 4 KiB 出现 NUL 即视为二进制，不按文本处理） */
const BINARY_SNIFF_BYTES = 4096;
/** 默认可做文本级脱敏的扩展名（其余文本文件命中凭据即整文件排除，绝不原样带出） */
const REDACTABLE_TEXT_EXTENSIONS = ['.json', '.yaml', '.yml', '.toml', '.env'];
/**
 * 默认排除的凭据文件形态（#164）：命中即整文件不进包（不读内容、不做脱敏），
 * 报告与 manifest 只列路径与原因。命中判定只看相对路径。
 */
export const FILE_SECTION_SECRET_EXCLUSIONS = [
    { re: /(^|\/)oauth\.json$/i, reason: 'oauth-token-file' },
    { re: /(^|\/)\.system(\/.*)?\/oauth\.json$/i, reason: 'oauth-token-file' },
    { re: /(^|\/)credentials[a-z0-9._-]*\.(json|ya?ml)$/i, reason: 'credentials-file' },
];
function looksBinary(bytes) {
    const n = Math.min(bytes.length, BINARY_SNIFF_BYTES);
    for (let i = 0; i < n; i++) {
        if (bytes[i] === 0)
            return true;
    }
    return false;
}
function isRedactableTextFile(relativePath) {
    const base = (relativePath.slice(relativePath.lastIndexOf('/') + 1)).toLowerCase();
    if (base === '')
        return false;
    if (base === '.env' || base.startsWith('.env.'))
        return true;
    const dot = base.lastIndexOf('.');
    if (dot <= 0)
        return false;
    return REDACTABLE_TEXT_EXTENSIONS.includes(base.slice(dot));
}
function exclusionReasonOf(relativePath) {
    for (const rule of FILE_SECTION_SECRET_EXCLUSIONS) {
        if (rule.re.test(relativePath))
            return rule.reason;
    }
    return undefined;
}
/** 排除原因码 → `messages.ts` 字典键（报告只给路径与原因，不含值） */
export function exclusionReasonMsgKey(reason) {
    switch (reason) {
        case 'oauth-token-file': return 'export.fileSectionReason.oauthTokenFile';
        case 'credentials-file': return 'export.fileSectionReason.credentialsFile';
        case 'unsupported-file-type': return 'export.fileSectionReason.unsupportedFileType';
        case 'file-too-large': return 'export.fileSectionReason.fileTooLarge';
    }
}
function extractFileEntryList(data) {
    if (data === null || typeof data !== 'object')
        return null;
    const files = data.files;
    return Array.isArray(files) ? files : null;
}
function isFileEntry(value) {
    return value !== null && typeof value === 'object'
        && typeof value.relativePath === 'string'
        && value.data instanceof Uint8Array;
}
/** 无宿主注入扫描器时的最小文本扫描适配器（离线 CLI 与单测共用，规则与模块级 `redactText` 同源）。 */
export const NOOP_OBJECT_SECRET_SCANNER = {
    scanAndRedact(data) {
        return { sanitized: data, hits: [] };
    },
};
/**
 * 文件类分区凭据处理（#164 的唯一实现）：
 *  1. 默认排除 `oauth.json` / `credentials*.{json,yaml,yml}`；
 *  2. `.json/.yaml/.yml/.toml/.env` 文本走文本级脱敏；
 *  3. 其余文本命中凭据 → 整文件排除（`unsupported-file-type`）；
 *  4. 超出单文件上限且窗口内命中 → 整文件排除（`file-too-large`）。
 */
export function redactFileSectionSecrets(scanner, data) {
    const files = extractFileEntryList(data);
    if (files === null)
        return null;
    const redactor = typeof scanner.redactText === 'function'
        ? scanner
        : { redactText: (text) => redactTextContent(text) };
    const scanTextFn = scanner.scanText;
    const textScanner = typeof scanTextFn === 'function'
        ? scanner
        : null;
    const detect = (text) => textScanner === null ? redactor.redactText(text).hits : textScanner.scanText(text);
    const hits = [];
    const redactedPaths = [];
    const excluded = [];
    const outFiles = [];
    const decoder = new TextDecoder('utf-8');
    const encoder = new TextEncoder();
    let budget = FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES;
    let unscannedCount = 0;
    let changed = false;
    for (const entry of files) {
        if (!isFileEntry(entry)) {
            outFiles.push(entry);
            continue;
        }
        const relativePath = entry.relativePath;
        const exclusion = exclusionReasonOf(relativePath);
        if (exclusion !== undefined) {
            excluded.push({ path: relativePath, reason: exclusion });
            hits.push({ path: relativePath, field: 'excluded' });
            changed = true;
            continue;
        }
        const bytes = entry.data;
        if (bytes.length === 0) {
            outFiles.push(entry);
            continue;
        }
        if (budget <= 0) {
            outFiles.push(entry);
            unscannedCount += 1;
            continue;
        }
        const window = bytes.subarray(0, Math.min(bytes.length, FILE_SECTION_SCAN_MAX_BYTES, budget));
        budget -= window.length;
        if (looksBinary(window)) {
            outFiles.push(entry);
            continue;
        }
        let text;
        try {
            text = decoder.decode(window);
        }
        catch {
            outFiles.push(entry);
            continue;
        }
        if (text.includes('\uFFFD')) {
            outFiles.push(entry);
            continue;
        }
        if (isRedactableTextFile(relativePath)) {
            const redacted = redactor.redactText(text);
            if (redacted.hits.length === 0) {
                outFiles.push(entry);
                continue;
            }
            if (window.length < bytes.length) {
                excluded.push({ path: relativePath, reason: 'file-too-large' });
                hits.push({ path: relativePath, field: 'excluded' });
                changed = true;
                continue;
            }
            outFiles.push({ ...entry, data: encoder.encode(redacted.text) });
            for (const hit of redacted.hits)
                hits.push({ path: relativePath, field: hit.path });
            redactedPaths.push(relativePath);
            changed = true;
            continue;
        }
        const detected = detect(text);
        if (detected.length > 0) {
            excluded.push({ path: relativePath, reason: 'unsupported-file-type' });
            for (const hit of detected)
                hits.push({ path: relativePath, field: hit.path });
            changed = true;
            continue;
        }
        outFiles.push(entry);
    }
    return {
        data: changed ? { ...data, files: outFiles } : data,
        hits,
        redactedPaths,
        excluded,
        unscannedCount,
        changed,
    };
}
//# sourceMappingURL=file-section-secrets.js.map