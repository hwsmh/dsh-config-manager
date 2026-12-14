import type { SectionId } from '../schema/types.ts';
import type { SnapshotFs } from './fs.ts';
import { isSafeRelPath } from './blob-store.ts';
import type { BlobSink } from './blob-store.ts';
import type { SyncSnapshot } from './transport.ts';
export declare const SNAPSHOT_MANIFEST_FILE = "manifest.json";
/**
 * 空文件类分区的 git 占位文件（git 不跟踪空目录）：
 * 上传方（GitTransport.upload）给 files 为空的文件类分区目录写入本占位文件，
 * 保证远端仓库保留该目录；读回时仅当「文件名 + 内容」同时匹配才过滤，
 * 避免吞掉用户真实同名文件。占位文件不参与 sectionHashes（基于传入数据计算）。
 * 注意：占位内容不得含换行 —— Windows core.autocrlf 会把 LF 转 CRLF，内容校验会失败。
 */
export declare const SNAPSHOT_KEEP_FILE = ".gitkeep";
/**
 * 内容寻址外置（P1-4）：文件类分区若走 blob 仓，快照目录里用本文件记录引用
 * （`<section>.blobs.json`），不再写 `<prefix>/**` 的字节。
 */
export declare const SNAPSHOT_BLOB_REFS_SUFFIX = ".blobs.json";
export declare function blobRefsFile(sid: SectionId): string;
/** 外置选项：**缺省不外置**（行为与改造前逐字节一致）；只有通道传了仓才启用。 */
export interface SnapshotBlobOptions {
    /** blob 仓（通道实现：git = 仓库内 blobs/ 目录；webdav = 远端集合） */
    blobs?: BlobSink;
    /** 允许外置的分区（缺省 BLOB_SECTIONS = sessions + attachments） */
    sections?: readonly SectionId[];
}
export declare const SNAPSHOT_KEEP_CONTENT = "DSH Config Manager sync placeholder (keep empty section dir)";
/** 快照根目录下的 manifest.json 结构 */
export interface SnapshotDirManifest {
    id: string;
    createdAt: string;
    manifest: SyncSnapshot['manifest'];
    /** 各分区内容 hash（写入时由 hashSection 计算） */
    sectionHashes: Partial<Record<SectionId, string>>;
}
/**
 * 文件相对路径安全检查：实现已下沉到 blob-store（读路径 `refsToSection` 也要用，放在这里
 * 会成环 —— 见 blob-store 的同名函数注释）。这里原样再导出，既有调用点与测试 import 不变。
 */
export { isSafeRelPath };
/**
 * 递归列出 dir 下的全部文件（相对 dir 的正斜杠路径，字典序）；目录不存在 → []。
 *
 * ADV-3：遇到**符号链接**一律硬失败（fail-closed）。`stat`/`readFile` 都跟随链接，被入侵的
 * 远端（git 通道 core.symlinks=true 时）可以放一个指向快照外文件的链接，把宿主文件读进内存
 * 快照、再经合并/上传流出。静默跳过不能接受——那就是内容缺失再次隐身。
 * 注入的 `SnapshotFs` 若没有 `isSymbolicLink`，此处无法防护（只能按旧行为继续）。
 *
 * R2-1：`dir` **自身**也要判一次链接。只判子项会漏掉整层——一个分区目录可以被换成指向
 * 另一个分区（或快照外目录）的 junction/目录链接，其下文件照样被读进本分区（分区串味）。
 * 根级别没有「条目名」可报，走专用根键 `sync.layoutSymlinkUnsupportedRoot`（只带 `prefix`），
 * 不编造绝对路径（跨机不可复现），也不渲染成「含有符号链接 .」那种分不清层级的文案。
 */
export declare function listSnapshotFiles(fsx: SnapshotFs, dir: string, opts?: {
    prefix?: string;
}): Promise<string[]>;
/**
 * 将快照写入散文件目录。
 * 非法输入（不支持的子分区 / 穿越路径）在任何写入发生前抛错，不留半成品目录。
 */
export declare function writeSnapshotToDir(snapshot: SyncSnapshot, dir: string, fsx?: SnapshotFs, opts?: SnapshotBlobOptions): Promise<SnapshotDirManifest>;
/**
 * 从散文件目录读回快照。
 * manifest 声明的分区必须可解析：JSON 分区文件缺失 / 文件分区目录缺失 → 抛错（不静默降级），
 * 但 opts.missingFileDir='empty' 时文件分区目录缺失降级为空分区
 * （git 通道专用：git 不跟踪空目录，目录缺失 = 空文件分区；提交原子性保证非空目录不会缺失）。
 * 读回时过滤 git 占位文件（SNAPSHOT_KEEP_FILE），使 files 与上传方数据一致。
 *
 * R2-1：快照根自身是链接 ⇒ 读的是**另一份快照**（或快照外的目录）。那种盘面每个分区的
 * 声明哈希与读回内容可能完全自洽（另一份快照本身合法），哈希校验救不了，只能链接硬失败。
 */
export declare function readSnapshotFromDir(dir: string, fsx?: SnapshotFs, opts?: {
    missingFileDir?: 'throw' | 'empty';
} & SnapshotBlobOptions): Promise<SyncSnapshot>;
