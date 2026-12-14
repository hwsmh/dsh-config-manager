import type { CoverageBucket, CoverageEntry } from './coverage-map.ts';
import type { SectionId } from './types.ts';
/** 一份分区覆盖结论 */
export interface AuditSectionCoverage {
    covered: boolean;
    /** 该分区只被部分覆盖（如 `storages/` 只有一个文件归 workspaces） */
    partialCoverage?: boolean;
}
/** 覆盖体检报告（`report/audit.json`；冻结签名见计划 §3k.1） */
export interface AuditReport {
    schemaVersion: 1;
    /** ISO-8601 UTC */
    createdAt: string;
    /** 被体检的 home 绝对路径（溯源；导入端绝不据此写盘） */
    home: string;
    /** 是否因预算触顶提前收尾 */
    partial: boolean;
    partialReason?: 'budget';
    totals: {
        entries: number;
        bytes: number;
        /** 因预算触顶**整片**没扫到的相对路径（不逐条展开，避免报告撑爆） */
        unscanned: string[];
    };
    buckets: Record<CoverageBucket, number>;
    /** 每个分区的结论：`Record<SectionId>` ⇒ 新增分区不补一行即 tsc 报错 */
    sections: Record<SectionId, AuditSectionCoverage>;
    entries: CoverageEntry[];
}
export type ParseAuditReportResult = {
    ok: true;
    report: AuditReport;
} | {
    ok: false;
    code: 'audit-invalid';
};
/**
 * 解析并校验一份 `report/audit.json`。
 *
 * 只做形状校验（不解释数值、不比较两份报告）：任何一处不符都只返回 `audit-invalid`。
 * 调用方（S6 `--compare` / S5 端点）负责把 code 映射成用户可见文案。
 */
export declare function parseAuditReport(text: string): ParseAuditReportResult;
