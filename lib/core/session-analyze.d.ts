/**
 * 分析期的会话体检：格式版本探针、逐条比对、解析结果告警 —— 从 analyzer.ts 下沉。
 * （计划项标记不在这里：它只写展示字段、属于计划期，见 core/session-verdict-plan.ts。）
 *
 * 为什么独立成模块：analyzer 越过体量棘轮（tests/file-size-ratchet.test.ts），而这些函数的
 * 依赖全部由入参给出（探针、适配器表、文案函数、本机支持版本），搬出来不改变任何调用点的
 * 语义，也不新增对外契约。**判定口径仍只有一处**：纯比对算法在 core/session-compare.ts。
 */
import type { FilesSection, SectionId } from '../schema/types.ts';
import type { MsgFunc } from './messages.ts';
import type { ConfigAdapter, HostContext, SessionCompareSummary, SessionFormatProbeResult } from './types.ts';
/** 会话格式体检的「已落定」结果（探针 + 本机支持版本；不可判定时整体缺省）。 */
export interface ResolvedSessionFormats {
    target: number;
    unreadable: {
        unitId: string;
        version: number;
    }[];
    /** 本次体检真正看过的会话条数（解出 header 的 + 解不出的） */
    examined: number;
    /** 因抽样上限未检查的会话条数 */
    skipped: number;
}
/**
 * 会话格式体检（探针注入：core 不解析会话格式）。
 *
 * 「包里的版本 > 本机支持的版本」告警；本机版本解析不到时**不猜**（宁可不报，也不谎报兼容）。
 * 不可判定（无探针 / 无 sessions / 本机版本解析不到 / 探针抛错）一律返回 null。
 */
export declare function resolveSessionFormats(sections: Map<SectionId, unknown>, probe: ((files: readonly {
    relativePath: string;
    data: Uint8Array;
}[]) => SessionFormatProbeResult) | undefined, target: number | undefined): ResolvedSessionFormats | null;
export declare function sessionFormatWarnings(result: ResolvedSessionFormats | null, msg: MsgFunc): string[];
/**
 * 会话逐条比对（包内同名会话 vs **本机**）—— 与格式体检一样**每份归档只跑一次**。
 *
 * 为什么由 sessions adapter 执行而不是这里：解会话日志要用 zstd 帧与首帧能力，那是会话字节
 * 工具（core 不 import 它）；纯比对算法在 core/session-compare.ts。此处只负责「找到适配器、
 * 调一次、再补上附件缺口」。
 *
 * 附件缺口是**纯包内判定**（包内会话引用到的 id ∩ 包内实际带上的附件对象），因此不读本机、
 * 也不会因为本机文件被用户删了而误报：它回答的是「按这个包恢复，哪些图会缺」。
 */
export declare function resolveSessionCompare(sections: Map<SectionId, unknown>, adapters: readonly ConfigAdapter[], ctx: HostContext, externalEntries?: ReadonlyMap<string, {
    path: string;
    size: number;
}>): Promise<SessionCompareSummary | null>;
/**
 * 逐条比对的告警（只在**真会丢东西**时说话）：
 *  - 本机比包内多内容 → 「导入会覆盖掉本机 N 条消息」（这是本功能存在的理由）；
 *  - 引用了包内没有的附件 → 恢复后图会缺；
 *  - 预算截断 → 「另有 N 条未比对」（绝不让用户以为全都比过了）。
 */
export declare function sessionCompareWarnings(result: SessionCompareSummary | null, msg: MsgFunc): string[];
/**
 * 导入侧的**撕裂可见性**：包内会话日志末帧不完整时给一条告警，否则 `null`。
 *
 * 为什么必须有：导出瞬间仍在追加的日志（以及被传输截断的日志）末尾会留半帧；仓库读取侧
 * （`readSessionLogShapeFromBytes` / DSH 自己）会**静默**截到最后一个完整帧 —— 于是那一帧里
 * 的消息在对面机器上永久消失。导出侧已有 `guardTornSessionLogs` 兜底，导入侧只在包外
 * （别的机器/旧版本导出的包）才可能见到撕裂，所以判断放在分析期、且只报事实不猜内容。
 *
 * 为什么用 `scanZstdFrames` 而不是 `readSessionLogShapeFromBytes`：
 *  - 成本：前者只走帧头 + 块头（O(帧数)），后者对健康日志**全帧解压 + 逐行 JSON.parse**
 *    （O(明文字节)，20 MB 级日志在 analyzeImport 里是秒级）。
 *  - 可用性：后者在没有 zstd 运行时返回 `unavailable`，会让整轮判定静默失效；前者是纯 JS
 *    的帧遍历，不依赖运行时。
 *  - 语义足够：本函数只需要「末帧是否完结」，不需要事件形状。
 *
 * 未检查项（计入 `unchecked`，三条成因各自独立判定、互不吞并）：
 *  - 外部条目（超限落盘，`file.data` 为空，字节在 `externalEntries` 指的文件里）；
 *  - 少于一个 zstd 魔数（`data.byteLength < 4`）：连容器都不成立 —— `scanZstdFrames` 对 0 字节
 *    返回空帧表（不抛）、对 1..3 字节返回 `tornStart = 0`，两个方向都会误判，故在调用前拦住；
 *  - 帧头不合法抛错的条目（魔数/保留位/保留块类型不合法，含 4+ 字节的明文 `session.jsonl`：
 *    有内容但没有帧结构 ⇒ 无法判定，不能当成「没撕裂」）。
 *
 * 三条都只加 `unchecked` 计数、不各自造文案：用户需要知道的是「有几条我没能检查」，
 * 而不是内部成因分类。
 *
 * 嵌套在 `session-analyze.ts` 而不是新建模块：它和同目录的 `sessionFormatWarnings` /
 * `sessionCompareWarnings` 是同一份「分析期会话告警」职责，入参同形（分区 + 外部条目 + msg）。
 *
 * @param section 包内 `sessions` 分区（形状已由调用点窄化；`undefined` = 包内没有该分区）
 * @param externalEntries 超限落盘条目表（key 与 `file.relativePath` 同口径）
 * @param msg 文案函数（zh/en 各一条）：`import.sessionTornTail` 撕裂本体、
 *   `import.sessionTornTailUncheckedSuffix` 混合场景的未检查尾句（仅 `unchecked > 0` 才拼）、
 *   `import.sessionTornTailUnchecked` 只有未检查项时的独立句；见 `messages.ts`
 */
export declare function sessionTornTailWarning(section: FilesSection | undefined, externalEntries: ReadonlyMap<string, unknown> | undefined, msg: MsgFunc): string | null;
