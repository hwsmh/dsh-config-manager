import { type ZipArchive, type ZipSafetyLimits } from '../utils/zip.ts';
import { type BundleMemoryBudget } from './bundle-memory.ts';
import type { SectionId } from '../schema/types.ts';
import type { SensitiveHit } from './types.ts';
import type { ConsultSourceData, ConsultSourceRef, MigratabilityResult } from './migration-consult.ts';
/**
 * 咨询读 ZIP 的默认限额 = `BUNDLE_ZIP_LIMITS`（本插件自己的产物）。
 *
 * 导出单一常量而不是在函数里直接写常量名：`tests/bundle-limits-wiring.test.ts` 用它钉住
 * 「咨询的默认限额就是备份包读侧限额」，改动这两个常量之一都要红。
 */
export declare const CONSULT_SOURCE_ZIP_LIMITS: ZipSafetyLimits;
/**
 * 一次咨询的 ZIP 读取总时长上限（缺省 10 分钟）。
 *
 * 为什么必须有：文件后端的读取量随包线性增长（checksums 全量摘要 + 文件分区全量文本扫描），
 * 磁盘慢 / 包巨大时只读端点会长时间占住事件循环外的 I/O 与宿主的那条请求。取 10 分钟是因为
 * 路由侧 `withImportReadTimeout` 是 15 分钟 —— 这条先到，用户拿到的才是「读包超时」这个
 * 具体原因，而不是笼统的导入超时。
 */
export declare const CONSULT_SOURCE_READ_TIMEOUT_MS: number;
/**
 * 受控区内「**源本身**不可用」的 fs 错误码（路由据此给 400；ENOENT / ENOTDIR 另有 404）。
 *
 * 与「包读不出来」是两件事：源不可用必须原样上抛，由路由给结构化 404/400 —— 绝不能吞成
 * `zipParseFailure`，否则尾随空格 / 目录自身这类路径会被报成「备份包损坏」，还会把 fs 原文
 * （含服务端绝对路径）写进给浏览器看的报告里。
 */
export declare const CONSULT_SOURCE_UNREADABLE_CODES: readonly string[];
/** 源不可用（路径不存在 / 读不了）⇒ 上抛；其余才归「包读不出来」。 */
export declare function isConsultSourceUnreadable(error: unknown): boolean;
export interface ConsultSourceReaderOptions {
    /** 计算可迁移性（宿主注入；缺省 null = 不评估） */
    computeMigratability?: (zipPath: string) => Promise<MigratabilityResult>;
    /** 高熵扫描开关（固定 true 保证确定性；缺省 true） */
    highEntropy?: boolean;
    /** ZIP 读侧限额（缺省 `CONSULT_SOURCE_ZIP_LIMITS` = BUNDLE；测试注入小值用） */
    limits?: ZipSafetyLimits;
    /** 读取总时长上限毫秒（缺省 `CONSULT_SOURCE_READ_TIMEOUT_MS`） */
    timeoutMs?: number;
    /**
     * 融合分析（`Importer.analyzeForConsult`）交出的「同一次 pass 副产物」。
     *
     * 给了它就跳过 statSync / openZipFile / 峰值复核 / 整包扫描 —— 那几样融合分析刚做过，同一份
     * 字节不再读第二遍。**不给就是今天的行为**（独立调用、用例、融合失败的回退路径）。
     */
    preloaded?: ConsultPreloadedPass;
    /**
     * 整包内存预算闸门（缺省读 `os.freemem()`）。与 Analyzer / Exporter 同一注入点：
     * 测试给小 `freeBytes` 触发，不必真的吃掉几个 GiB。
     */
    memoryBudget?: BundleMemoryBudget;
}
/**
 * 融合分析的副产物：已打开的归档 + 同一次 pass 算出的条目摘要与文本命中。
 *
 * `archive` 是那次分析打开的归档：本函数用它继续读 manifest / 校验表 / 分区 JSON，**不重新打开**
 * 整包。文件后端的 fd 按需租用、读完自动排到下一轮宏任务关闭 —— 没有需要调用方收尾的句柄。
 * `digests` 与 `checksums.json` 同集（`verifyChecksumsByDigest` 只遍历表里的键，超集无副作用）。
 */
export interface ConsultPreloadedPass {
    archive: ZipArchive;
    digests: ReadonlyMap<string, string>;
    sensitiveHits: SensitiveHit[];
}
/** 从导出 ZIP 读取并归一化源数据（只读） */
export declare function readExportZipSource(ref: ConsultSourceRef, zipPath: string, opts?: ConsultSourceReaderOptions): Promise<ConsultSourceData>;
export interface LocalSnapshotSourceInput {
    /** 快照捕获的分区数据（按 adapter 分组；best-effort） */
    sections: Map<SectionId, unknown>;
    /** 快照完整性校验结果（verifySnapshot） */
    verify: {
        ok: boolean;
        reason?: string;
    };
    /** 恢复计划（planRestore）→ 可迁移性 */
    restorePlan: {
        itemCount: number;
        conflicts: number;
        warnings: number;
        sections: SectionId[];
        errors: string[];
    };
    /** 合成 manifest 的源信息（宿主 dshVersion/platform） */
    sourceDsh: string;
    sourcePlatform: string;
}
/**
 * 从本地快照（rollback 点）构建 ConsultSourceData。
 * 快照无导出 manifest → 用合成 manifest（schemaVersion=1，sections 来自捕获分区），
 * 避免「无导出 manifest」被误判为 compatibility/integrity critical。
 * 完整性 = verifySnapshot（blob hashes / metadataHash）；可迁移性 = planRestore。
 * 本分支**不解析 ZIP**（不做导出包限额措辞：快照是目录，读法完全不同）。
 */
export declare function buildLocalSnapshotSource(ref: ConsultSourceRef, input: LocalSnapshotSourceInput): ConsultSourceData;
