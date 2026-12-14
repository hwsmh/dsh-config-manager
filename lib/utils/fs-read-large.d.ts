/** 单次 `read` 的块大小（64 MiB：够小以摊平系统调用，够大以避免 2 GiB 输入上的 32 次以上循环开销）。 */
export declare const READ_CHUNK_BYTES: number;
export interface ReadFileChunkedOptions {
    /** 分块大小；缺省 `READ_CHUNK_BYTES`。测试注入小值用。 */
    chunkBytes?: number;
    /** 测试注入：stat 之后、首次读之前执行（构造「读过程中文件变大/变小」）。生产不传。 */
    afterStat?: () => Promise<void>;
}
/** 读取整个文件（分块），返回 Buffer。文件不存在/无权限时抛 Node 的原始错误。 */
export declare function readFileChunked(filePath: string, opts?: ReadFileChunkedOptions): Promise<Buffer>;
