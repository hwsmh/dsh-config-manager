/**
 * m-blob-store：内容寻址的**大文件外置仓**（P1-4）。
 *
 * 问题：历史会话（sessions）是同步通道里唯一「大且多数 push 不变」的内容。此前每次 push
 * 都把选中的会话**整份字节**写进新快照 —— WebDAV 通道每次复制一遍（10 个快照 = 最多 10 份），
 * git 通道虽按 blob 去重，但工作树每次仍被整份重写。
 *
 * 方案：把这类分区的文件按 **sha256 内容哈希**存进通道根下的共享 blob 仓，快照里只留引用
 * （`<section>.blobs.json` / WebDAV 的 JSON 载荷里的 blobRefs）。内容没变 = 同一个哈希 =
 * 已在仓里 = 不再传输。快照保留策略裁剪快照时，无人引用的 blob 由 GC 回收。
 *
 * 兼容性（**这是对外格式变更**，必须同步 docs/contracts/）：
 *  - 外置只发生在**通道侧**：只有 transport 传了 BlobSink 才启用；引擎/导出/导入看到的
 *    仍是普通 FilesSection（含 data）。本地散文件副本、加密快照、加密载荷一律不外置。
 *  - 旧版插件读新格式：`<section>.blobs.json` 不是 FilesSection，旧版 layout 会当成
 *    「文件分区目录缺失」—— git 通道 missingFileDir='empty' 会降级为空分区（丢内容但不崩），
 *    WebDAV 通道 blobRefs 也认不出。因此 /sync/status 不下发版本协商，**跨版本混用不被支持**：
 *    两端插件版本应当一致（与既有「同步通道不做协议协商」的定位一致，见 docs/contracts/）。
 */
import type { FilesSection, SectionId } from '../schema/types.ts';
/**
 * 文件相对路径安全检查：拒绝空/'.'/'..'、绝对路径、Windows 盘符、反斜杠、
 * 含 '..' 或 '.' 片段（防穿越快照根目录）。
 *
 * 为什么定义在这里而不是 layout：`refsToSection` 的读路径也要用它（审计 ADV-5），
 * 而 layout 依赖本模块，反向 import 会成环。layout 仍原样 `export { isSafeRelPath }`，
 * 既有调用点与 `layout.test.ts` 的 import 不变。
 */
export declare function isSafeRelPath(rel: string): boolean;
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
export declare const BLOB_SECTIONS: readonly SectionId[];
/** 单个外置文件的引用。 */
export interface BlobRef {
    /** 分区内的相对路径（与 FilesSection.files[].relativePath 同口径，**身份**不是配置） */
    relativePath: string;
    /** sha256（hex）内容哈希 = blob 仓里的键 */
    blobHash: string;
    /** 字节数（GC/报告用；不参与寻址） */
    sizeBytes: number;
}
/** 外置引用形态：替换 FilesSection 出现在快照载荷里（**没有** data 字段）。 */
export interface BlobRefsSection {
    version: 1;
    blobRefs: BlobRef[];
}
/** duck-typing：是不是外置引用形态（version===1 + blobRefs 数组）。 */
export declare function isBlobRefsSection(v: unknown): v is BlobRefsSection;
/** duck-typing：普通文件分区（version===1 + files 数组）。 */
export declare function isFilesSectionLike(v: unknown): v is FilesSection;
/** blob 仓端口：由各通道按自己的存储实现（本地目录 / WebDAV 集合）。 */
export interface BlobSink {
    /** 写入 blob（已存在则跳过）；实现必须按哈希幂等。 */
    put(hash: string, bytes: Uint8Array): Promise<void>;
    /** 读取 blob；不存在 → null（调用方必须据此**硬失败**，绝不静默降级为空分区）。 */
    get(hash: string): Promise<Uint8Array | null>;
    /** 删除 blob（不存在视为成功）。 */
    delete(hash: string): Promise<void>;
    /** 列出仓内全部 blob（GC 用；含写入时间，供保护窗口判定）。 */
    list(): Promise<{
        hash: string;
        mtimeMs: number;
    }[]>;
}
/** FilesSection → 外置引用形态（逐个写入 sink；内容不变则 sink 内部幂等跳过）。 */
export declare function sectionToBlobRefs(section: FilesSection, sink: BlobSink): Promise<BlobRefsSection>;
/** 引用自证失败时报什么错。 */
export interface BlobRefMismatchInfo {
    /** 引用里声明的哈希（= blob 键 = 分区内的 contentHash） */
    hash: string;
    /** 分区内相对路径 */
    path: string;
    /** 取回字节的真实 sha256 */
    actualHash: string;
    /** 取回字节的字节数 */
    sizeBytes: number;
}
/** `refsToSection` 的可选项。 */
export interface RefsToSectionOptions {
    /**
     * 引用自证（sha256 / 字节数）不符时的错误工厂；缺省 `sync.blobCorrupt`。
     *
     * 为什么要能换：`attachments` 分区的逐文件校验必须在**读回阶段**给出自己的错误码
     * （`sync.layoutAttachmentHashMismatch`），而这个自证发生在本函数里、早于 layout 的
     * section 级 `sectionHashes` 检查。错误码要是由调用方给不了，分区专属的错误码就永远到不了
     * 用户眼前（成了死代码，审计 RT-25 的原始诉求）。缺省值保持既有语义：sessions 等分区仍报
     * `sync.blobCorrupt`。
     */
    mismatchError?: (info: BlobRefMismatchInfo) => Error;
}
/**
 * 外置引用形态 → FilesSection（逐个取回字节）。
 *
 * 任一 blob 取不到 → **抛错**：那说明远端仓被清理坏/被手工删过。静默降级成空分区会
 * 让「同步成功但对话没了」重演（issue #45 的老问题形态），必须硬失败。
 */
export declare function refsToSection(refs: BlobRefsSection, sink: BlobSink, opts?: RefsToSectionOptions): Promise<FilesSection>;
/** 从快照载荷收集「被引用的全部 blob 哈希」（GC 用；只认外置形态）。 */
export declare function referencedBlobHashes(sectionData: unknown): Set<string>;
/** GC 默认保护窗口：10 分钟内的新 blob 一律不删（避免与并发 push 竞态）。 */
export declare const BLOB_GC_MIN_AGE_MS: number;
/**
 * 回收无人引用的 blob（best-effort）：
 *  - 只删「不在 referenced 集合里」且**写入时间早于保护窗口**的 blob；
 *  - 保护窗口是并发安全阀：另一台机器可能正在上传引用该 blob 的快照，删除会让它的下载硬失败；
 *  - 返回被删列表供上层写告警/日志（绝不静默）。
 */
export declare function gcBlobs(opts: {
    sink: BlobSink;
    referenced: ReadonlySet<string>;
    nowMs: number;
    minAgeMs?: number;
}): Promise<string[]>;
