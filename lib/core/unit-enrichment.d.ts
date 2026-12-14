import type { ConfigAdapter, ExportSection, ExportUnit, HostContext } from './types.ts';
import { type IdentityMigrationPreview } from './selection-model.ts';
/**
 * 预览富化（G5）：给单元补展示名与跨分区归属（附件挂在「用它的那条会话」下面）。
 *
 * 从 `src/index.ts` 的 `/export-preview` 下沉 —— 那里是体量棘轮盯着的入口文件，而这段
 * 逻辑与路由无关，只是「调用适配器钩子 + 兜住失败」。
 *
 * 失败方向只有一条：**退回原样**。适配器返回 `null`（算不出归属）与抛错都不得让预览失败
 * —— 归属是展示层的补充，缺了它顶多是扁平列表，丢了整个预览就成了功能回退。
 */
export declare function enrichExportUnits<TSection>(ctx: HostContext, adapter: ConfigAdapter<TSection>, units: readonly ExportUnit[]): Promise<ExportUnit[]>;
/**
 * 预览顺带取到的单元活跃时间（会话日志 mtime）——元数据缓存没覆盖的会话靠它排序。
 *
 * 为什么把它从预览端点里搬出来：本趟预览已经 stat 过一遍（`statInfo` 同时给体积与 mtime），
 * 把 `statTimes` 顺下去就省掉第二趟逐文件 stat；这条「顺带」关系写在路由里太容易被误删。
 * 适配器没有该钩子或抛错一律 `undefined`（排序退回缓存口径，绝不让预览失败）。
 */
export declare function previewActivityTimes<TSection>(ctx: HostContext, adapter: ConfigAdapter<TSection>, section: ExportSection<TSection>, statTimes: ReadonlyMap<string, number> | undefined): Promise<Map<string, number> | undefined>;
/**
 * P1-1b：单个分区适配器的身份迁移预览（只读、零额外 I/O）。
 *
 * 从 `src/index.ts` 的 `/export-preview` 下沉以守住体量棘轮与路由切片窗：
 * 只有适配器开启了 `stableIdentity` 且本次传了历史选择键时才算，否则返回 `undefined`。
 */
export declare function previewAdapterIdentityMigration<TSection>(adapter: ConfigAdapter<TSection>, section: ExportSection<TSection>, persistedSelections: readonly string[] | undefined): IdentityMigrationPreview | undefined;
/**
 * `/export-preview` 的 `sessions` 单元标题、工作区分组与子代理父链接补全。
 *
 * 从 `src/index.ts` 下沉：标题尽力而为，拿不到父对话关系只记录一条可观测 warn，绝不拖垮预览。
 */
export declare function enrichPreviewSessions(host: HostContext, preview: readonly {
    section: string;
    items: ExportUnit[];
}[], sessionActivityTimes: Map<string, number> | undefined, onParentRelationsError: (err: unknown) => void): Promise<void>;
