import { sha256Hex } from '../../../../utils/hashing.js';
/** 内容摘要的唯一算法（D-3）。 */
export function hashBytes(bytes) {
    return `sha256:${sha256Hex(bytes)}`;
}
/** 构造摘要描述。 */
export function describeBytes(bytes) {
    return { hash: hashBytes(bytes), size: bytes.byteLength };
}
/**
 * 三方字节内容。缺省的一侧不进字段（区别于「显式空内容」）。
 * `exactOptionalPropertyTypes` 未开启，但这里仍按条件写入，避免存出 `undefined` 键。
 */
export function bytesContent(base, local, remote) {
    const content = { kind: 'bytes' };
    if (base !== undefined)
        content.base = base;
    if (local !== undefined)
        content.local = local;
    if (remote !== undefined)
        content.remote = remote;
    return content;
}
/** 三方摘要内容（二进制/大文件）。 */
export function descriptorContent(base, local, remote) {
    const content = { kind: 'descriptor' };
    if (base !== undefined)
        content.base = describeBytes(base);
    if (local !== undefined)
        content.local = describeBytes(local);
    if (remote !== undefined)
        content.remote = describeBytes(remote);
    return content;
}
/** 把多条叶级冲突收成一个 bundle；`reason` 取第一条（契约只有一个 reason 位）。 */
export function buildConflictBundle(path, conflicts) {
    const first = conflicts[0];
    if (first === undefined) {
        throw new Error(`buildConflictBundle: ${path} has no conflict yet a bundle was requested`);
    }
    return { reason: first.reason, path, conflicts };
}
/** 严格 UTF-8 解码；非法字节返回 null（不允许用替换字符把坏文件当文本合并）。 */
export function decodeTextStrict(bytes) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    catch {
        return null;
    }
}
/** 文本 → 字节。 */
export function encodeText(text) {
    return new TextEncoder().encode(text);
}
/**
 * 解析 v1 文本合并给出的冲突坐标：`'line 12-14'` / `'line 7'` / `''`。
 * v1 的坐标是 1-based、在 base 上的闭区间；解析不出来就退回整文件级。
 */
export function parseTextLocation(rawPath) {
    const match = /^line (\d+)(?:-(\d+))?$/.exec(rawPath);
    if (match === null)
        return { kind: 'whole-file' };
    const start = Number(match[1]);
    const endRaw = match[2];
    const end = endRaw === undefined ? start : Number(endRaw);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1)
        return { kind: 'whole-file' };
    return { kind: 'text-lines', lineStart: start, lineEnd: Math.max(start, end) };
}
/** 把 v1 的点号路径翻成可读坐标（根是 `$`）。 */
export function jsonFieldLocation(rawPath) {
    return { kind: 'json-field', jsonPath: rawPath === '' ? '$' : `$.${rawPath}` };
}
/** 把叶子值序列化成字节，供冲突记录携带（`undefined` = 该侧没有这个键）。 */
export function serializeLeaf(value) {
    if (value === undefined)
        return undefined;
    return encodeText(JSON.stringify(value));
}
//# sourceMappingURL=conflict.js.map