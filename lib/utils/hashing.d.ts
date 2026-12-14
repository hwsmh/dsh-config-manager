/**
 * 单次 `Hash.update` 的块大小。
 *
 * 为什么必须分块：Node 的 `crypto.Hash.update` 单次入参上限是 **2^31−1 字节**
 * （`update(2147483647)` ok，`update(2147483648)` → `ERR_OUT_OF_RANGE: data is too long`）。
 * 整包上限抬到 2 GiB 后，单个附件/会话日志可以正好 2 GiB —— 一次 update 会在导出
 * **算出 checksums 的那一步**抛错（实测 4 ms、0 字节写出）。64 MiB 只是「够小、少循环」，
 * 与 zlib/`defalteRaw` 的输入上限无关（后者 2 GiB 输入本身没问题）。
 */
export declare const SHA256_CHUNK_BYTES: number;
/**
 * 计算 SHA-256 十六进制摘要（分块喂入，支持 >2 GiB 输入）。
 *
 * @param chunkBytes 分块大小；测试注入小值来验证「分块逻辑本身」而不真吃 2 GiB。
 */
export declare function sha256Hex(data: Uint8Array | string, chunkBytes?: number): string;
/** 生成一组 ZIP 相对路径 → SHA-256 的校验表（路径必须为 ZIP 内正斜杠相对路径） */
export declare function buildChecksums(entries: {
    name: string;
    data: Uint8Array;
}[]): Record<string, string>;
/**
 * 同一判据的「摘要已在手」版本：调用方（文件后端归档）能流式算出 SHA-256，
 * 就不必为了校验把整条目再读成 Buffer —— 2 GiB 条目在这里会白占 2 GiB。
 * 语义与 `verifyChecksums` 逐字等价（同样的 missing / mismatches / ok）。
 */
export declare function verifyChecksumsByDigest(digests: ReadonlyMap<string, string>, checksums: Record<string, string>): ChecksumVerifyResult;
export interface ChecksumVerifyResult {
    ok: boolean;
    mismatches: string[];
    missing: string[];
}
/**
 * 校验：checksums 表内每个相对路径必须在 entries 中存在且 SHA-256 一致。
 * entries 中多余的文件（如 manifest.json / checksums.json 自身）不参与校验。
 */
export declare function verifyChecksums(entries: ReadonlyMap<string, Uint8Array>, checksums: Record<string, string>): ChecksumVerifyResult;
/**
 * 计算磁盘文件的 SHA-256（分块读，内存占用 = 一块）。
 *
 * 为什么需要：导入比对要判「包内条目与本机文件是否同一份」。2 GiB 的会话日志/附件
 * 若先 `readFile` 再哈希，等于把 2 GiB 常驻内存 —— 与整包不驻留的目标直接冲突。
 */
export declare function sha256File(filePath: string, chunkBytes?: number): Promise<string>;
