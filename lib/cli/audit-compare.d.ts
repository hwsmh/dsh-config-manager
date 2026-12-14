/**
 * 两份 `report/audit.json` 的对比（计划 §3d / D6）—— **纯函数、零 I/O、零 node 依赖**。
 *
 * 四桶（计划的 `missing`/`resized` 在这里统一成 `removed`/`changed`，见 `docs` 报告）：
 *  - `added`：只在右侧报告里出现的路径（右机多出来的）；
 *  - `removed`：只在左侧报告里出现的路径（左机有、右机没有）；
 *  - `changed`：两侧都有，且差异**可证** —— 结构字段（bucket / sectionId / skipCode / coverage）
 *    不同，或文件尺寸不同，或两侧摘要都比过且不相等；
 *  - `unchanged`：两侧都有且没有可证差异；
 *  - `unknowns`：内容判不了的条目，逐条点名（`no-hash` = 同尺寸但没有摘要，`no-size` = 缺尺寸）。
 *
 * 三条口径（为什么这么判）：
 *  ① **`mtime` 不参与判定**：跨机核对时解压不会还原 mtime、`atomic-write` 也不还原，
 *     拿它当判据会把每台机器都报成 `changed`（计划 §3o RT18-1 同一结论）；
 *  ② **同尺寸需要摘要**：体检不读字节（`contentUnverified` 恒 true），所以「尺寸相同 ⇒ 内容相同」
 *     不成立。只有两侧都有摘要（`--deep` 导出的侧车）时才判 `changed`，否则进 `unknowns`
 *     并明确写「无摘要，无法判内容」（计划 §3h / RT15-2：绝不冒充 changed）；
 *  ③ **尺寸不同即可证**：这是观察得到的事实，不必等摘要 —— 它归 `changed`，摘要只补「同尺寸」这一档。
 */
import type { AuditReport } from '../schema/audit-report.ts';
import type { CoverageBucket, SkipCode } from '../schema/coverage-map.ts';
import type { SectionId } from '../schema/types.ts';
/** 对比行里对某一侧的摘要（不回指原报告对象，避免调用方误改） */
export interface CompareRow {
    relPath: string;
    bucket: CoverageBucket;
    sectionId?: SectionId;
    skipCode?: SkipCode;
    coverage?: 'full' | 'partial';
    sizeBytes?: number;
    /** 该侧是否提供了内容摘要（决定这一行能不能进 `changed` 的 content 档） */
    hasHash: boolean;
}
/** 差异原因（顺序 = 输出顺序；`size` / `content` 是内容档，其余是结构档） */
export type CompareChangeReason = 'bucket' | 'section' | 'skip' | 'coverage' | 'size' | 'content';
/** 一条「变了」的明细 */
export interface CompareChangedRow {
    relPath: string;
    reasons: CompareChangeReason[];
    left: CompareRow;
    right: CompareRow;
}
/** 一条「内容判不了」的明细 */
export interface CompareUnknownRow {
    relPath: string;
    code: 'no-hash' | 'no-size';
    note: string;
}
/** 四桶 + 未知明细（`counts` 供机器读，行本身供人读） */
export interface AuditCompareResult {
    added: CompareRow[];
    removed: CompareRow[];
    changed: CompareChangedRow[];
    unchanged: string[];
    unknowns: CompareUnknownRow[];
    counts: {
        added: number;
        removed: number;
        changed: number;
        unchanged: number;
        unknown: number;
    };
    /** 两侧摘要的可用条数：0 表示这份对比完全没有内容判定力（`changed` 只能靠尺寸与结构） */
    hashes: {
        left: number;
        right: number;
    };
}
/** 摘要表（`relPath` → 小写十六进制摘要）；缺键或空串都按「这一侧没摘要」处理 */
export type AuditHashMap = Readonly<Record<string, string>>;
/** 对比入参里的可选项（摘要只能由 `--deep` 或包内 checksums 提供） */
export interface CompareOptions {
    leftHashes?: AuditHashMap | undefined;
    rightHashes?: AuditHashMap | undefined;
}
/**
 * 对比两份体检报告。
 *
 * `left` = 基线（较早的机器 / 较早的报告），`right` = 现状。`added` 因此是「右有左无」，
 * 与 `git diff` 的直觉一致（新出现的路径）。
 */
export declare function compareAuditReports(left: AuditReport, right: AuditReport, options?: CompareOptions): AuditCompareResult;
