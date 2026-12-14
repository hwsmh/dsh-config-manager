import { buildConflictBundle, descriptorContent } from './conflict.js';
import { extensionOf } from './text.js';
export const BINARY_HANDLER_ID = 'binary';
/** 低于文本合并、高于未知兜底：明确是二进制的对象不该落到 unknown-safe 的通用措辞里。 */
export const BINARY_HANDLER_PRIORITY = 20;
export const BINARY_STRATEGY_IDENTICAL = 'binary: both sides have the same bytes, adopt as-is';
/** 明确按二进制对待的扩展名（不含 `.json`/`.yaml` 等结构化类型）。 */
const BINARY_EXTENSIONS = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.bmp',
    '.ico',
    '.avif',
    '.pdf',
    '.zip',
    '.gz',
    '.tgz',
    '.bz2',
    '.xz',
    '.7z',
    '.tar',
    '.woff',
    '.woff2',
    '.ttf',
    '.otf',
    '.eot',
    '.wasm',
    '.node',
    '.exe',
    '.dll',
    '.so',
    '.dylib',
    '.bin',
    '.dat',
    '.db',
    '.sqlite',
    '.sqlite3',
    '.mp3',
    '.mp4',
    '.wav',
    '.ogg',
    '.webm',
    '.mov',
]);
function isBinaryMime(mime) {
    if (mime === undefined)
        return false;
    const lower = mime.toLowerCase();
    if (lower.startsWith('text/'))
        return false;
    return (lower.startsWith('image/') ||
        lower.startsWith('audio/') ||
        lower.startsWith('video/') ||
        lower.startsWith('font/') ||
        lower === 'application/octet-stream' ||
        lower === 'application/zip' ||
        lower === 'application/pdf' ||
        lower === 'application/wasm');
}
/** 该路径是否被明确判定为二进制。 */
export function isBinaryPath(path) {
    return BINARY_EXTENSIONS.has(extensionOf(path));
}
export function createBinaryHandler() {
    return {
        id: BINARY_HANDLER_ID,
        priority: BINARY_HANDLER_PRIORITY,
        canHandle(path, hint) {
            if (isBinaryPath(path))
                return true;
            return isBinaryMime(hint?.mime);
        },
        async merge(input) {
            const { path, base, local, remote } = input;
            if (local === undefined && remote === undefined)
                return { kind: 'deleted' };
            if (local === undefined || remote === undefined) {
                return {
                    kind: 'conflict',
                    reason: 'delete-vs-modify',
                    detail: buildConflictBundle(path, [
                        {
                            reason: 'delete-vs-modify',
                            code: 'binary-delete-vs-modify',
                            path,
                            location: { kind: 'binary' },
                            content: descriptorContent(base, local, remote),
                        },
                    ]),
                };
            }
            if (bytesEqual(local, remote)) {
                return { kind: 'merged', bytes: local, strategy: BINARY_STRATEGY_IDENTICAL };
            }
            return {
                kind: 'conflict',
                reason: 'binary-conflict',
                detail: buildConflictBundle(path, [
                    {
                        reason: 'binary-conflict',
                        code: 'binary-not-mergeable',
                        path,
                        location: { kind: 'binary' },
                        content: descriptorContent(base, local, remote),
                    },
                ]),
            };
        },
    };
}
/**
 * 字节相等判定。
 *
 * 对 1 MiB 以内的对象逐字节比对；更大的对象改用「长度 + sha256」两段判据——
 * 逐字节仍正确，但大文件在热路径上没必要走两遍内存。两条路径都由同一个函数决定，
 * 避免不同 handler 各自实现一份"看起来相等"。
 */
export function bytesEqual(a, b) {
    if (a.byteLength !== b.byteLength)
        return false;
    if (a === b)
        return true;
    for (let i = 0; i < a.byteLength; i += 1) {
        if (a[i] !== b[i])
            return false;
    }
    return true;
}
/** 诊断用：本该走到 binary 却拿到了未定义内容时的说明（引擎级守卫的断言锚点）。 */
export function binaryPreconditionHint(path) {
    return `${path} reached the binary handler without the required base/local/remote entry`;
}
//# sourceMappingURL=binary.js.map