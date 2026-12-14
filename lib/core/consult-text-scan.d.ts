/**
 * 文件分区的文本扫描 —— 把流式字节切成**整行**、跳过二进制、累加敏感命中。
 *
 * 为什么单独成一个模块：同一份条目字节有两个消费者 —— `analyzeBundle` 的条目读出（算摘要 /
 * 大条目落地）与咨询的文本扫描。切片逻辑必须只有一份实现，否则「一处修了行号、另一处没修」
 * 会让 `sensitiveHits` 与报告数字悄悄对不上。
 *
 * 用法：`createConsultTextScan()` 造一份扫描，`begin(name)` 拿一个 sink，把条目字节 `push()`
 * 进去、喂完 `end()`；命中的 `path` 形如 `${name}:line:N`（与历史实现逐字一致）。
 */
import type { SensitiveHit } from './types.ts';
/** 一条条目的扫描进度：喂字节，喂完调 `end()` 把尾巴那段行刷出去。 */
export interface ConsultTextScanSink {
    push(chunk: Uint8Array): void;
    end(): void;
}
/** `DCM_BENCH=1` 时的分段耗时（`slab` = push 总时间减去 `scanText`，即拼接/解码/数换行）。 */
export interface ConsultTextScanBench {
    /** 参与文本扫描（非二进制）的条目数 */
    entries: number;
    /** 喂进扫描器的字节数 */
    textBytes: number;
    scanTextMs: number;
    pushMs: number;
}
export interface ConsultTextScan {
    /** 开始扫描一条条目；返回 null 形态不需要 —— 调用方决定是否调用本条。 */
    begin(name: string): ConsultTextScanSink;
    /** 累计命中（顺序 = 喂入顺序；报告只消费 `.length`）。 */
    readonly hits: SensitiveHit[];
    readonly bench: ConsultTextScanBench | null;
    /** 把分段耗时打到 stderr（仅 `DCM_BENCH=1` 才有内容）。 */
    report(): void;
}
/**
 * 造一份文件分区文本扫描。
 *
 * 与历史的 `scanEntries` 逐字等价：二进制条目按首块 NUL 探测整条跳过（不 flush 空切片）、
 * 行号 = 片基行 + 片内行号，落不出行号时退化为「基行 + 1」。
 */
export declare function createConsultTextScan(highEntropy: boolean): ConsultTextScan;
