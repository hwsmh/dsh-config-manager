import { mergeBytesThreeWay } from '../../../text-merge.js';
import { buildConflictBundle, bytesContent, decodeTextStrict, parseTextLocation, encodeText, } from './conflict.js';
import { TOML_DEGRADED_STRATEGY, isTomlPath } from './structured-text.js';
export const TEXT_HANDLER_ID = 'text-3way';
/** 低于结构化 handler、高于二进制与未知兜底。 */
export const TEXT_HANDLER_PRIORITY = 80;
/** 明确按「文本」对待的扩展名。不在表里、mime 也不是 text/* 的一律交给 unknown-safe。 */
const TEXT_EXTENSIONS = new Set([
    '.txt',
    '.md',
    '.markdown',
    '.log',
    '.csv',
    '.tsv',
    '.ini',
    '.cfg',
    '.conf',
    '.env',
    '.properties',
    '.xml',
    '.html',
    '.htm',
    '.css',
    '.js',
    '.mjs',
    '.cjs',
    '.ts',
    '.mts',
    '.cts',
    '.jsonc',
    '.yaml',
    '.yml',
    '.toml',
]);
/** 取小写扩展名（含点）；没有扩展名返回空串。 */
export function extensionOf(path) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    if (dot <= 0)
        return '';
    return name.slice(dot).toLowerCase();
}
function isTextMime(mime) {
    if (mime === undefined)
        return false;
    const lower = mime.toLowerCase();
    return lower.startsWith('text/') || lower === 'application/xml' || lower === 'application/x-toml' || lower === 'application/toml';
}
/** v1 冲突原因 → 契约原因。`too-large` 与 `format` 的成因进 code。 */
function mapReason(conflict, kind) {
    if (kind === 'too-large')
        return { reason: 'both-modified-same-region', code: 'too-large' };
    if (kind === 'binary')
        return { reason: 'binary-conflict', code: 'binary' };
    if (kind === 'json')
        return { reason: 'unparseable', code: 'json-normalize-failed' };
    if (conflict === undefined)
        return { reason: 'both-modified-same-region', code: 'text-overlap' };
    switch (conflict.reason) {
        case 'overlap':
            return { reason: 'both-modified-same-region', code: 'text-overlap' };
        case 'array':
            return { reason: 'both-modified-same-region', code: 'json-array' };
        case 'format':
            return { reason: 'unparseable', code: 'text-format' };
        case 'binary':
            return { reason: 'binary-conflict', code: 'binary' };
        case 'too-large':
            return { reason: 'both-modified-same-region', code: 'too-large' };
        default: {
            const exhaustive = conflict.reason;
            throw new Error(`unknown v1 conflict reason: ${String(exhaustive)}`);
        }
    }
}
/** 文本冲突的坐标与内容：行区间来自 v1 的 `'line X-Y'`，内容给该侧片段字节。 */
function toDetail(path, conflict) {
    const mapped = mapReason(conflict, 'text');
    const toBytes = (value) => {
        if (value === undefined)
            return undefined;
        return typeof value === 'string' ? encodeText(value) : encodeText(JSON.stringify(value));
    };
    return {
        reason: mapped.reason,
        code: mapped.code,
        path,
        location: parseTextLocation(conflict.path),
        content: bytesContent(toBytes(conflict.ancestor), toBytes(conflict.local), toBytes(conflict.remote)),
    };
}
/** 行级三方文本合并。 */
export function createTextHandler() {
    return {
        id: TEXT_HANDLER_ID,
        priority: TEXT_HANDLER_PRIORITY,
        canHandle(path, hint) {
            if (TEXT_EXTENSIONS.has(extensionOf(path)))
                return true;
            return isTextMime(hint?.mime);
        },
        async merge(input) {
            const { path, base, local, remote } = input;
            if (local === undefined || remote === undefined) {
                return {
                    kind: 'conflict',
                    reason: 'delete-vs-modify',
                    detail: buildConflictBundle(path, [
                        {
                            reason: 'delete-vs-modify',
                            code: 'handler-precondition',
                            path,
                            location: { kind: 'whole-file' },
                            content: bytesContent(base, local, remote),
                        },
                    ]),
                };
            }
            if (base === undefined) {
                return {
                    kind: 'conflict',
                    reason: 'both-modified-same-region',
                    detail: buildConflictBundle(path, [
                        {
                            reason: 'both-modified-same-region',
                            code: 'ancestor-missing',
                            path,
                            location: { kind: 'whole-file' },
                            content: bytesContent(base, local, remote),
                        },
                    ]),
                };
            }
            const result = mergeBytesThreeWay(base, local, remote);
            if (result.ok && result.merged !== undefined) {
                const strategy = resolveStrategy(path, result.kind);
                return { kind: 'merged', bytes: result.merged, strategy };
            }
            if (result.kind === 'too-large' || result.kind === 'binary') {
                const mapped = mapReason(undefined, result.kind);
                return {
                    kind: 'conflict',
                    reason: mapped.reason,
                    detail: buildConflictBundle(path, [
                        {
                            reason: mapped.reason,
                            code: mapped.code,
                            path,
                            location: result.kind === 'binary' ? { kind: 'binary' } : { kind: 'whole-file' },
                            content: bytesContent(base, local, remote),
                        },
                    ]),
                };
            }
            const conflicts = result.conflicts.length > 0
                ? result.conflicts.map((conflict) => toDetail(path, conflict))
                : [
                    {
                        reason: mapReason(undefined, result.kind).reason,
                        code: mapReason(undefined, result.kind).code,
                        path,
                        location: { kind: 'whole-file' },
                        content: bytesContent(base, local, remote),
                    },
                ];
            const first = conflicts[0];
            if (first === undefined)
                throw new Error(`text-3way: ${path} failed to merge yet no conflict was recorded`);
            return { kind: 'conflict', reason: first.reason, detail: buildConflictBundle(path, conflicts) };
        },
    };
}
/** 策略串：必须能解释「用了什么合并、有没有被降级」。 */
function resolveStrategy(path, kind) {
    if (isTomlPath(path))
        return TOML_DEGRADED_STRATEGY;
    switch (kind) {
        case 'json':
            return 'text-3way: json-normalized (re-serialized after structural merge, key order kept)';
        case 'text':
            return 'text-3way: line-level three-way merge';
        case 'binary':
        case 'too-large':
            // 这两种 kind 不会走到 ok:true；保留分支只为穷尽。
            return `text-3way: ${kind} (should not happen)`;
        default: {
            const exhaustive = kind;
            throw new Error(`unknown merge kind: ${String(exhaustive)}`);
        }
    }
}
/** 供测试与上层诊断：本 handler 是否会把该路径当文本。 */
export function isTextPath(path) {
    return TEXT_EXTENSIONS.has(extensionOf(path));
}
/** 供测试：确认文本解码也走严格 UTF-8（非法字节应当由嗅探判成 binary）。 */
export function canDecodeAsText(bytes) {
    return decodeTextStrict(bytes) !== null;
}
//# sourceMappingURL=text.js.map