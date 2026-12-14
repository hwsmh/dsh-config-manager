/**
 * 「备份里携带、但本插件不会执行」的可执行文件清单 —— **单一来源**，零 Node 依赖
 * （`src/client/**` 可直接取值使用，也可只 `import type`）。
 *
 * 为什么单独成模块：
 *  - 改动前同一份扩展名黑名单抄在两处（`core/analyzer.ts` 拿来逐条生成
 *    `import.executableWarning` 文案、`security/zip-security.ts` 拿来做解压侧判定），
 *    任一处漂移就出现「分析报告里没有、解压侧却拦下」的错位；
 *  - 旧版把**每个**条目都写成一条完整句子塞进 `analysis.warnings`：一包 114 个
 *    `node.exe` 就是 114 行一模一样的句子，用户真正要的信息（哪些文件、属于哪个分区、
 *    一共多少个）反而被淹掉。现在分析器只产出结构化清单，界面按块渲染一次标题 + 折叠。
 *
 * 分区归属规则（顺序敏感，见 `sectionOfArchivePath`）：
 *  ① **精确 JSON 文件优先**（`SECTION_JSON_PATHS`）—— `custom/prompts.json` 属于 prompts，
 *     绝不能因为「看着像 custom/」被认成 skills；
 *  ② **最长目录前缀**（`SECTION_FILE_PREFIXES`，均以 `/` 结尾）；
 *  ③ 都不命中 → `unknown`（例：`meta/extras/symlinks.json`）。
 */
import type { SectionId } from '../schema/types.ts';
import type { ImportAnalysis, ImportResult } from './types.ts';
/** 推不出分区的条目归到这里（渲染时排在已知分区之后）。 */
export declare const UNKNOWN_SECTION: 'unknown';
/** 条目所属分区：注册表里的分区 id，或 `'unknown'`。 */
export type ExecutableSectionId = SectionId | typeof UNKNOWN_SECTION;
/**
 * 归档内一个可执行条目：分区归属 + ZIP 内相对路径。
 *
 * `path` 是**折叠 `.`/`..` 之后**的相对路径（大小写原样保留）；折叠后仍越根的条目
 * 在 `executableEntriesOf()` 里就被丢掉，所以这里不会出现 `../` 开头的幻影路径。
 */
export interface ExecutableEntry {
    section: ExecutableSectionId;
    path: string;
}
/**
 * ZIP 内可执行文件扩展名黑名单（§19.6：本插件从不执行归档内任何文件，只如实列出）。
 *
 * 小写、带前导点；比对时条目名先小写化（ZIP 大小写敏感，但 Windows 侧 `NODE.EXE` 同样是可执行文件）。
 */
export declare const EXECUTABLE_EXTENSIONS: readonly string[];
/**
 * 单个条目名是否疑似可执行文件（只看最后一段文件名，按扩展名，大小写不敏感）。
 *
 * 只取最后一段的理由：`dir.exe/file.txt` 不是可执行文件；旧实现用
 * `name.slice(name.lastIndexOf('.'))` 会拿到 `.exe/file.txt`（判 false 属巧合，不是设计）。
 */
export declare function isExecutableArchivePath(name: string): boolean;
/**
 * ZIP 内路径 → 分区 id（`'unknown'` = 不属于任何已登记分区）。
 *
 * 规则见文件头：精确 JSON 文件 → 最长目录前缀 → `'unknown'`。
 */
export declare function sectionOfArchivePath(name: string): ExecutableSectionId;
/**
 * 从归档条目名挑出可执行条目并**排好序**（分析器 / 结果页共用同一次推导，顺序恒一致）。
 *
 * 排序即界面分组顺序：已知分区按 `SECTION_IDS` 的 applyOrder 升序、`unknown` 组最后，
 * 组内按路径字典序 —— 因此消费方按出现顺序分组即可，不必再排一次。
 */
export declare function executableEntriesOf(names: readonly string[]): ExecutableEntry[];
/**
 * 从旧载荷里读清单（**缺失即空数组**）：跨版本 / 跨请求都按「没有清单」处理，绝不抛错。
 *
 * 为什么需要它：`/analyze` 的结果会进 sessionStorage（`run-store.ts` 的持久化白名单原样带
 * 任意字段），刷新页面拿到的可能是旧版本（无该字段）或已被持久化改写过的对象；界面必须
 * 自己再校验一次形状，而不是相信类型断言。**输出同样排好序**，与服务端推导顺序一致。
 */
export declare function executableEntriesFromAnalysis(analysis: unknown): readonly ExecutableEntry[];
/**
 * `analyzeImport` 的返回：分区分析 + 可执行文件清单（**生产侧口径**：分析器与 api 实现一定带清单）。
 *
 * 类型放在这里而不是 `core/types.ts`：`ImportAnalysis` 是对外契约（多处会话在改），
 * 本字段是导入分析页专用投影，用交集类型扩展即可，不改动既有契约定义。
 */
export type ImportAnalysisWithExecutables = ImportAnalysis & {
    executableEntries: ExecutableEntry[];
};
/**
 * 端口层的**消费侧口径**（`ImportPort.analyzeImport`）：清单可以缺席 ——
 * 旧版本落盘的分析结果（sessionStorage 里的旧对象）、以及测试夹具里的 `ImportAnalysis` 字面量都没有它。
 *
 * 因此消费方禁止直接下标访问，必须先过 `executableEntriesFromAnalysis()`（缺失 ⇒ 空数组）。
 * 生产侧仍用上面的严格类型，让「分析器忘了附清单」在编译期就暴露，而不是靠运行时兜底掩盖。
 */
export type ImportAnalysisPortResult = ImportAnalysis & {
    executableEntries?: ExecutableEntry[];
};
/**
 * `executeImportPlan` 的返回：结果页同样需要这份清单（错误/回滚分支不产出它 ⇒ 可选）。
 *
 * 为什么是可选：`executeImportPlan` 有几条提前返回（未确认、回滚、终止后回滚）走的是
 * `rollbackApplied(...)`，那些路径根本没走到分析结果，字段缺失比给一个空数组更诚实。
 */
export type ImportResultWithExecutables = ImportResult & {
    executableEntries?: ExecutableEntry[];
};
