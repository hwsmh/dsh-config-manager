import { sha256Hex } from '../utils/hashing.js';
import { engineMsg } from './messages.js';
/**
 * 文件相对路径安全检查：拒绝空/'.'/'..'、绝对路径、Windows 盘符、反斜杠、
 * 含 '..' 或 '.' 片段（防穿越快照根目录）。
 *
 * 为什么定义在这里而不是 layout：`refsToSection` 的读路径也要用它（审计 ADV-5），
 * 而 layout 依赖本模块，反向 import 会成环。layout 仍原样 `export { isSafeRelPath }`，
 * 既有调用点与 `layout.test.ts` 的 import 不变。
 */
export function isSafeRelPath(rel) {
    if (rel === '' || rel === '.' || rel === '..')
        return false;
    if (rel.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rel))
        return false;
    if (rel.includes('\\'))
        return false;
    const parts = rel.split('/');
    if (parts.some((p) => p === '' || p === '.' || p === '..'))
        return false;
    return true;
}
/**
 * 走内容寻址外置的分区。
 *
 * 放 sessions 与 attachments：两者的身份**就是内容本身**（会话日志按字节、附件按 `sha256` 命名），
 * 单对象可达数十 MB，且连续两次 push 的绝大多数字节完全相同 ⇒ 去重收益最大。
 * attachments 的键天然是内容哈希（`sha256:<hex>` 去前缀即 blob 键），外置后同一张图片在多次快照间
 * 只占一份字节；加密快照仍不外置（明文进单一密文载荷，见各通道 externalize 的加密短路）。
 * skills / pluginFiles 这类分区的条目小且改动频繁，外置只会增加往返次数而无实际收益
 * （故**不**放进来自动生效）。
 */
export const BLOB_SECTIONS = ['sessions', 'attachments'];
/** duck-typing：是不是外置引用形态（version===1 + blobRefs 数组）。 */
export function isBlobRefsSection(v) {
    if (v === null || typeof v !== 'object')
        return false;
    const o = v;
    return o.version === 1 && Array.isArray(o.blobRefs);
}
/** duck-typing：普通文件分区（version===1 + files 数组）。 */
export function isFilesSectionLike(v) {
    if (v === null || typeof v !== 'object')
        return false;
    const o = v;
    return o.version === 1 && Array.isArray(o.files);
}
/** FilesSection → 外置引用形态（逐个写入 sink；内容不变则 sink 内部幂等跳过）。 */
export async function sectionToBlobRefs(section, sink) {
    const blobRefs = [];
    for (const file of section.files) {
        const actualHash = sha256Hex(file.data);
        const declared = file.contentHash;
        // 声明的 contentHash **就是** blob 的键，因此必须在写入前与字节比对（审计 AUD-S2）。
        // 不比对的话有两条真实故障路径：① 键与字节不符 ⇒ 本次写进去的 blob 在**读回时必然自证失败**
        // （refsToSection 报 blobCorrupt / layoutAttachmentHashMismatch），报错点离故障点隔着整个网络往返；
        // ② 同一份内容挂在不同键下 ⇒ 内容寻址的去重与 GC 判据同时失真。所以这里是硬失败而不是纠正：
        // 声明错了就说明上游算哈希的地方有 bug，替它改键只会把 bug 藏起来。
        if (declared !== undefined && declared !== '' && declared !== actualHash) {
            throw new Error(engineMsg('sync.blobContentHashMismatch', {
                path: file.relativePath,
                hash: declared,
                actual: actualHash,
            }));
        }
        const hash = declared !== undefined && declared !== '' ? declared : actualHash;
        await sink.put(hash, file.data);
        blobRefs.push({ relativePath: file.relativePath, blobHash: hash, sizeBytes: file.data.byteLength });
    }
    return { version: 1, blobRefs };
}
/**
 * 外置引用形态 → FilesSection（逐个取回字节）。
 *
 * 任一 blob 取不到 → **抛错**：那说明远端仓被清理坏/被手工删过。静默降级成空分区会
 * 让「同步成功但对话没了」重演（issue #45 的老问题形态），必须硬失败。
 */
export async function refsToSection(refs, sink, opts = {}) {
    const files = [];
    for (const ref of refs.blobRefs) {
        // ADV-5：`.blobs.json` 与 blob 仓同样是**不可信输入**（远端快照一律不可信）。写路径早有
        // isSafeRelPath 预校验（layout 写前扫全部 relativePath），读路径此前直接透传：一份自洽的
        // 引用（blobHash 与 sectionHashes 全对）可以带 `../etc/passwd`，取回后被拼到 baseDir
        // 写成快照之外的文件。这里 fail-closed，且用专用码 —— 默认码会把「恶意引用」说成
        // 「仓损坏」，排查方向完全不同。
        if (!isSafeRelPath(ref.relativePath)) {
            throw new Error(engineMsg('sync.blobRefPathUnsafe', {
                path: ref.relativePath,
                hash: ref.blobHash,
            }));
        }
        const data = await sink.get(ref.blobHash);
        if (data === null) {
            throw new Error(engineMsg('sync.blobMissing', { hash: ref.blobHash, path: ref.relativePath }));
        }
        // 内容寻址仓的引用自带 sha256（+ 字节数），取回后必须自证（审计 P6-3）。
        // 注释承诺「远端仓被清理坏/被手工删过」必须硬失败，但此前只覆盖「删了」：
        // 内容被改、半截写、base64 传输丢字符都会畅通无阻地把错误字节当成会话原样写回，
        // 而「静默损坏」比「硬失败」更糟 —— 用户看不到任何错误，只发现对话内容变了。
        const actualHash = sha256Hex(data);
        if (actualHash !== ref.blobHash || (ref.sizeBytes !== undefined && data.byteLength !== ref.sizeBytes)) {
            const info = {
                hash: ref.blobHash,
                path: ref.relativePath,
                actualHash,
                sizeBytes: data.byteLength,
            };
            if (opts.mismatchError !== undefined)
                throw opts.mismatchError(info);
            throw new Error(engineMsg('sync.blobCorrupt', {
                hash: ref.blobHash,
                path: ref.relativePath,
                actual: actualHash,
                size: String(data.byteLength),
            }));
        }
        files.push({ relativePath: ref.relativePath, data, contentHash: ref.blobHash });
    }
    return { version: 1, files };
}
/** 从快照载荷收集「被引用的全部 blob 哈希」（GC 用；只认外置形态）。 */
export function referencedBlobHashes(sectionData) {
    const out = new Set();
    if (!isBlobRefsSection(sectionData))
        return out;
    for (const ref of sectionData.blobRefs) {
        if (typeof ref.blobHash === 'string' && ref.blobHash !== '')
            out.add(ref.blobHash);
    }
    return out;
}
/** GC 默认保护窗口：10 分钟内的新 blob 一律不删（避免与并发 push 竞态）。 */
export const BLOB_GC_MIN_AGE_MS = 10 * 60 * 1000;
/**
 * 回收无人引用的 blob（best-effort）：
 *  - 只删「不在 referenced 集合里」且**写入时间早于保护窗口**的 blob；
 *  - 保护窗口是并发安全阀：另一台机器可能正在上传引用该 blob 的快照，删除会让它的下载硬失败；
 *  - 返回被删列表供上层写告警/日志（绝不静默）。
 */
export async function gcBlobs(opts) {
    const minAgeMs = opts.minAgeMs ?? BLOB_GC_MIN_AGE_MS;
    const deleted = [];
    for (const { hash, mtimeMs } of await opts.sink.list()) {
        if (opts.referenced.has(hash))
            continue;
        if (opts.nowMs - mtimeMs < minAgeMs)
            continue;
        await opts.sink.delete(hash);
        deleted.push(hash);
    }
    return deleted;
}
//# sourceMappingURL=blob-store.js.map