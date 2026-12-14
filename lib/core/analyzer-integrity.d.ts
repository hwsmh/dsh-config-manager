import type { Manifest } from '../schema/types.ts';
import type { ChecksumVerifyResult } from '../utils/hashing.ts';
import type { ZipArchive } from '../utils/zip.ts';
import type { SectionExtraction } from './bundle-types.ts';
import type { MsgFunc } from './msg-types.ts';
/** 校验表读取所需的归档子集（结构子集，`ZipArchive` 可赋值）。 */
export interface ChecksumsSource {
    has(name: string): boolean;
    readEntryText(name: string): string;
}
/**
 * 读 `integrity/checksums.json` 原文（`null` = 表缺失或不可解析）。
 *
 * 为什么留在读入侧：`Bundle` 仍要携带**表本身**（纯数据，缓存安全），而「逐条解压比对」下沉到
 * 本模块 —— 两件事都不再需要第二次整包遍历。判据与旧 `scanArchiveIntegrity` 逐字一致：
 * `has` 判存在、`parseJsonSafe` 容错解析（非法 JSON → null → 按「表缺失」口径告警 + fail-closed）。
 */
export declare function readChecksumsTable(archive: ChecksumsSource): Record<string, string> | null;
/**
 * 文件分区条目字节的**旁路消费者**（第二消费者，仍只有一次 inflate）。
 *
 * 为什么需要：咨询要逐行扫文件分区的文本，分析要算摘要 / 落地大条目；两个各自读一遍包，墙钟
 * 就是相加（493 MB 的包实测 16 s + 19.6 s）。这里让读出方在解压当口把字节再喂一份，判据
 * 「扫哪些条目」仍由 `plan.fileTargets` 决定 —— 与咨询侧原来的扫描面同一份。
 */
export interface EntryByteSink {
    push(chunk: Uint8Array): void;
    end(): void;
}
export interface EntryByteTap {
    /** 为一条文件分区条目开 sink；返回 null = 这条不关心（仍走同一次 inflate）。 */
    begin(name: string, uncompressedSize: number): EntryByteSink | null;
}
export interface MergedExtractionInput {
    archive: ZipArchive;
    manifest: Manifest;
    /** `readChecksumsTable` 的产出（表原文；null → 不做正向校验，只发 `import.checksumsMissing`） */
    checksums: Record<string, string> | null;
    /** 落盘旁路目录（文件后端才有）；null = 全部驻留内存 */
    externalDir: string | null;
    /** 允许落盘旁路的分区 id（适配器声明了 `supportsExternalEntries`） */
    externalizable: ReadonlySet<string>;
    msg: MsgFunc;
    /** 让出事件循环的间隔（缺省 64 条；测试可调小以观察分片） */
    yieldEvery?: number;
    /** 同步 inflate 的字节上限（缺省 `SYNC_INFLATE_MAX`；测试可调 0 强制走流式路径） */
    syncInflateMax?: number;
    /** 文件分区条目字节的旁路消费者（缺省 null = 只做提取与校验） */
    tap?: EntryByteTap | null;
    /** 可选已知分区白名单注入点（缺省 = `SECTION_IDS`；用于模拟旧版本读新分区包） */
    knownSectionIds?: readonly string[];
}
/** 合并扫描的产出：分区提取结果 + 完整性结论 + 反向覆盖名单。 */
export interface MergedExtraction extends SectionExtraction {
    /** 正向校验结果（失败已在函数内抛出；此处只供诊断与用例断言） */
    integrity: ChecksumVerifyResult;
    /** 表外条目（反向覆盖）—— `applyUnverifiedFileBlocks` 与告警文案的唯一输入 */
    unverified: string[];
    /** 完整性告警（目前只有「校验表缺失」）；调用方拼在 `zipWarnings` **最前**，与旧顺序一致 */
    integrityWarnings: string[];
    /**
     * 本次扫描已算出的 SHA-256（条目名 → 十六进制；未做正向校验时为空）。
     *
     * 为什么要露出来：摘要是在同一次 inflate 里顺手算的（`inflateEntry` 无条件算），咨询侧若
     * 再自己算一遍就是白读第二遍整包。
     */
    digests: ReadonlyMap<string, string>;
}
/**
 * 提取 + 完整性校验的**唯一**入口：一次遍历同时产出「给 extract 的整条 Buffer / 落盘文件」
 * 与「给 integrity 的增量摘要」。
 */
export declare function extractSectionsMerged(input: MergedExtractionInput): Promise<MergedExtraction>;
