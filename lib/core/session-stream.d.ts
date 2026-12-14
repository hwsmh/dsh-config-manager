/** 日志解不出（容器损坏 / 缺 zstd 能力 / 帧撕裂）。调用方必须按「读不出」处理。 */
export declare class SessionLogDecodeError extends Error {
    constructor();
}
/** 日志字节 → 文本片段（帧边界处产出 '\n'，与 `decodeLogText` 的 join 等价）。 */
export declare function iterateLogText(bytes: Uint8Array): Generator<string>;
/**
 * 文本片段 → 规范事件行（空行丢弃，与 `canonicalEventLines` 同一过滤口径）。
 *
 * 半行留在 `carry` 里等下一块；结束时把残行也产出（末行无换行是最常见的真实形态）。
 */
export declare class CanonicalLineSplitter {
    private carry;
    /** 喂一块文本，返回这一块**完整**切出来的规范行（空行丢弃）。 */
    push(piece: string): string[];
    /** 收尾：残行也产出（末行无换行是最常见的真实形态）；空串返回 null。 */
    flush(): string | null;
}
export declare function canonicalLinesFromPieces(pieces: Iterable<string>): Generator<string>;
/**
 * 一遍拿到「事件条数 + 附件引用」（P1：比对与附件统计共用同一次解码）。
 *
 * 旧实现为了同一份日志做了两件事：`extractAttachmentIds(text)` 与 `canonicalEventLines(text)`，
 * 而 `text` 本身就是 7 GiB 的物化明文。这里只保留当前半行与 1 KiB 的扫描窗口。
 */
export declare function scanLog(bytes: Uint8Array): {
    events: number;
    attachmentIds: Set<string>;
};
/** 日志字节 → 规范事件行（流式；内存与日志长度无关）。 */
export declare function iterateCanonicalLines(bytes: Uint8Array): Generator<string>;
/**
 * 日志字节 → 被引用的 attachmentId（流式；与 `extractAttachmentIds(decodeLogText(...))` 等价）。
 *
 * 与规范行迭代共用同一次解码：比对与附件引用统计不再各解一遍（旧实现是两遍全量解压）。
 * 解不出的判定与 {@link iterateCanonicalLines} 相同（抛 {@link SessionLogDecodeError}）。
 */
export declare function iterateAttachmentIds(bytes: Uint8Array): Set<string>;
/**
 * 只数事件行、不产数组（`verdict: 'new' | 'unreadable'` 这些分支需要总数）。
 *
 * 解不出时同样抛 {@link SessionLogDecodeError}，由调用方决定「读不出」的处置；
 * 抛之前已数过的行数不会被用到（调用方在 catch 里整条日志作废）。
 */
export declare function countCanonicalLines(bytes: Uint8Array): number;
/** 文件读取块：4 MiB 只影响吞吐；峰值上限 = 最大单帧（zstd 必须整帧解码）。 */
export declare const FILE_CHUNK_BYTES: number;
/** 日志**文件** → 文本片段（与 {@link iterateLogText} 逐字符等价，内存只留当前帧）。 */
export declare function iterateLogTextFromFile(filePath: string): AsyncGenerator<string>;
/** 日志文件 → 规范事件行（流式异步；与 {@link iterateCanonicalLines} 等价）。 */
export declare function iterateCanonicalLinesFromFile(filePath: string): AsyncGenerator<string>;
/** 文件版 {@link scanLog}：一遍拿事件条数 + 附件引用（不物化明文与行数组）。 */
export declare function scanLogFromFile(filePath: string): Promise<{
    events: number;
    attachmentIds: Set<string>;
}>;
/** 文件版 {@link countCanonicalLines}（`verdict: new` 分支只要总数）。 */
export declare function countCanonicalLinesFromFile(filePath: string): Promise<number>;
