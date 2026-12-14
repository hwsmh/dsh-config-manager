import type { AuditReport, AuditSectionCoverage } from '../schema/audit-report.ts';
import type { CoverageBucket } from '../schema/coverage-map.ts';
import type { SectionId } from '../schema/types.ts';
/** 只读目录遍历端口（**没有 readFile**：体检不读内容） */
export interface AuditFs {
    /**
     * 列一层子项。`kind` **必须按 `lstat` 判定**：符号链接与 Windows junction 一律报 `'symlink'`
     * （计划 RT18-2）。引擎绝不跟随链接，所以适配器不能拿 `stat` 的跟随结果当 kind。
     */
    readdir(rel: string): Promise<{
        name: string;
        kind: 'file' | 'dir' | 'symlink';
    }[]>;
    stat(rel: string): Promise<{
        sizeBytes: number;
        mtimeMs: number;
    }>;
}
/** 可注入时钟（单测靠它把第 N 次调用推过 `maxMs`） */
export interface AuditClock {
    now(): number;
}
/** 预算三档（`maxDepth` 只决定是否继续下钻，不决定条目计数） */
export interface AuditLimits {
    maxMs: number;
    maxEntries: number;
    maxDepth: number;
}
/**
 * 体检默认预算（冻结值）。
 *
 * 取值依据：30 s 覆盖「用户点开诊断卡愿意等」的上限；20 万条覆盖当前实测 home 的 20 倍余量；
 * 深度 8 足以穿透 `sessions/<id>/subagents/...`，再深基本是构建产物或缓存。
 */
export declare const AUDIT_LIMITS: AuditLimits;
/** 体检结果缓存 TTL（计划 §3m D11）：同一份 home 在 60 s 内不重复 walk，放行 §3i 的 200ms 断言 */
export declare const COVERAGE_AUDIT_CACHE_TTL_MS = 60000;
/** 四个分桶的初始计数（顺序固定，便于报告对账） */
export declare function emptyBuckets(): Record<CoverageBucket, number>;
/** 每个分区的初始结论：一律 `covered: false`，绝不假装「已覆盖」 */
export declare function emptySections(): Record<SectionId, AuditSectionCoverage>;
/** 体检缓存：key 由调用方按 `coverageAuditCacheKey()` 生成，值是不可变报告 */
export interface CoverageAuditCache {
    get(key: string, now: number): AuditReport | null;
    set(key: string, report: AuditReport, now: number): void;
    clear(): void;
}
/**
 * 造一个 TTL 缓存（默认 60 s）。用闭包而非 class：`erasableSyntaxOnly` 下少一类语法噪音。
 *
 * 命中返回的是**同一份对象**（报告是只读数据，调用方不得原地改；否则会污染后续命中）。
 */
export declare function createCoverageAuditCache(ttlMs?: number): CoverageAuditCache;
/**
 * 清空模块级缓存。
 *
 * 计划 D11 的三个失效点（导出完成后 / `executeImportPlan` 之后 / `/api/prefs` 写入之后）
 * 由 S4 调用；卸载目标 home 时 `homeDir` 已换，key 自然不撞。
 */
export declare function clearCoverageAuditCache(): void;
/** `runCoverageAudit()` 的可选入参（缺省时行为与 S1 的空实现调用方完全兼容） */
export interface CoverageAuditOptions {
    /** 其他档案名：`profiles/<name>` 命中即记 `skipped/otherProfile` 并不下钻（空 = 全部按本档案扫） */
    otherProfiles: string[];
    /** 是否把 `sessions/` 也算进覆盖（false 时只记一行 `covered` + `coverage: 'partial'`） */
    includeSessions: boolean;
    /** 被体检 home 的绝对路径；只用于报告溯源与缓存 key，**绝不据此写盘**。缺省 → 不缓存 */
    homeDir?: string;
    /** 档案名（只进缓存 key：同一份 home 别的档案结论不同） */
    profile?: string;
    /** 自定义缓存实例；缺省用模块级缓存。传 `null` 表示本次既不读也不写缓存 */
    cache?: CoverageAuditCache | null;
}
/**
 * 跑一次覆盖体检。
 *
 * 语义要点：
 *  - 结构性跳过（`node_modules` / `.git` / `cache` / `logs` / `tmp` …）与敏感路径一律不下钻，
 *    各记一行；
 *  - `profiles/<其他档案>` 记 `skipped/otherProfile` 且不下钻，`profiles/<本档案>` 记 `dynamic`
 *    并继续扫（profile 内路径的归属要适配器才知道，结构层不猜）；
 *  - 符号链接只记 `skipped/symlink`，**不 stat 不跟随**（`recursive-walk` 的跟随语义属文件收集，
 *    体检不改它、也不复用它的跟随行为）；
 *  - 目录 `readdir` 失败记 `skipped/unreadable` 并继续，**根目录读不出直接抛出**（调用方映射
 *    `audit-unreadable`，不能拿一份空报告冒充「干净」）；
 *  - 预算触顶 ⇒ `partial: true` + `partialReason: 'budget'` + `totals.unscanned`。
 *
 * 时间预算的检查粒度是**每个目录**（每弹出一个待展开目录查一次 `clock.now()`），不是每个条目：
 * 单测要靠「第 N 次调用」构造触顶，逐条查会让序列不可读；而单个巨型目录的越界由 `maxEntries`
 * 兜住（`visited` 逐条自增，到上限立刻收尾）。结论一样是 `partial` + `unscanned`。
 */
export declare function runCoverageAudit(fs: AuditFs, clock: AuditClock, limits: AuditLimits, opts: CoverageAuditOptions): Promise<AuditReport>;
