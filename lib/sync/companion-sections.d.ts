import type { FilesSection, SectionId } from '../schema/types.ts';
/**
 * 内容寻址分区：载荷的键就是内容本身（路径里嵌 sha256），因此合并语义是「按 relativePath
 * 逐文件并集」，**不参与三方合并、不传播删除**（计划 D6）。本任务只有 attachments。
 */
export declare const CONTENT_ADDRESSED_SECTIONS: ReadonlySet<SectionId>;
/** 该分区是否是伴随分区（不能单独勾选、不能单独关闭）。 */
export declare function isCompanionSection(id: SectionId): boolean;
/**
 * 把「计划携带的分区」补成「实际携带的分区」：入参含 `'sessions'` ⇒ 末尾追加 `'attachments'`。
 *
 * 规则（逐字钉住，六处接入点唯一入口）：
 *  - 返回**新数组**（永不返回入参本身），顺序 = 入参原顺序（不排序、不对入参去重）；
 *  - **当且仅当**入参含 `'sessions'` 时追加 `'attachments'`；入参已含则不重复追加；
 *  - 入参不含 sessions ⇒ 原样复制返回（附件不可单独携带，也不因「曾经勾过」而残留）。
 */
export declare function withCompanions(sectionIds: readonly SectionId[]): SectionId[];
/**
 * 会话单元 id 规则 = `<projectKey>/<sessionDir>`，实现只有一份：
 * `src/adapters/session-units.ts` 的 `sessionUnitIdOf` / `sessionUnitIdsOf`
 * （`SessionsAdapter.unitIdOf` 现在也转调它）。这里**不**再写第二份镜像 ——
 * 两套规则一旦分叉就是「包里有会话、白名单却少一个单元」的静默缺附件。
 *
 * 本函数额外承担的一件事是「不可信形状过滤」：快照里的分区数据来自远端/旧包，
 * `files[].relativePath` 可能不是字符串。共享模块按类型契约直接读该字段，
 * 守卫放在调用侧，命中即当该条目不存在（不抛）。
 */
/**
 * 附件白名单 = 即将入包的 sessions 分区里**实际存在的会话单元 id**（去重，按首次出现顺序）。
 *
 * 入参是 sessions 的 `SectionData` 导出产物，不是 snapshot：
 *  - 快照路径（pull / download / preview / merge 远端）：调用方先 `stripTombstonedSessionsInPlace`
 *    再取 `snapshot.sections.sessions` —— 这个函数**不**剥墓碑，忘了剥会多带一个单元；
 *  - 写入路径（push / settle / `exportAppliedSections` / `merge()` 本地侧）：直接传本机导出产物
 *    （本机日志里已无墓碑会话，语义等价）。
 *
 * 「最新 N 个」/ 父链补全 / 2 GiB 闸门剔除已经体现在这份产物里，这里不重算。
 *
 * 形状不合法（`{}`、`files` 缺失或非数组、条目缺 `relativePath`）一律当「没有会话」返回 `[]`，
 * 绝不抛：「白名单为空」是可解释的结果（少带对象），抛异常会把整轮同步变成硬失败。
 */
export declare function attachmentWhitelist(sessionsSection: FilesSection): string[];
