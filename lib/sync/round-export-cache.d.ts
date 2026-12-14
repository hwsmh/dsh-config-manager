/**
 * I 项：单轮自动同步的本地导出复用缓存（作用域只限一次 runOnceInternal 内部）。
 *
 * 解决的问题：单轮内 `detectPhase -> hasLocalChanges -> merge -> push` 对未变更分区重复调用
 * `adapter.export()`（无锁 3 次 / 有锁 4 次；当 `plugins` 含超限/软链/20k+ 本地插件导致
 * `local-plugin-host.packedCache` 放弃缓存时，每次导出都要重跑全树 stat / `npm pack`）。
 *
 * 边界不变量：
 * - 只缓存 `includeSecrets: false` 的导出结果（含 `warnings`/`counts`/`files`/`data`），含密导出恒绕过；
 * - cache key 的形状钉死在 `optionsKeyOf()`（D1-⑦）：**全部** `includeItems` 切片 + `sessions.limit`，
 *   而不是只有本分区那一项 —— 附件分区（`attachments`）的白名单放在 `includeItems.sessions` 里
 *   （计划 2026-11-28-sync-attachments D2），只按本分区 id 取 items 会让「整库导出」与「按会话白名单
 *   导出」共用同一个 key，先跑的那次结果被后一次错误复用（真机上表现为漏附件或带上孤儿对象）。
 * - 键首段恒为 `${id}\u0001`，`invalidate()` 靠这个前缀按分区失效，**不许把 id 挪出首段**；
 * - 磁盘写入（`applyMergePlan`）后按写入分区失效，失败回滚清空全池，绝不把写入前内容当落盘后状态；
 * - 有 `mutationLock` 时，锁前预检与锁内重检各自独立实例化缓存，不跨越锁边界复用（保住 TOCTOU 重检语义）。
 */
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';
export declare class RoundExportCache {
    private readonly entries;
    getOrExport(adapter: ConfigAdapter, ctx: HostContext, opts: ExportOptions): Promise<ExportSection>;
    /** 使指定分区的全部导出参数变体失效（applyMergePlan 写入磁盘后调用）。 */
    invalidate(ids: readonly SectionId[]): void;
    clear(): void;
}
