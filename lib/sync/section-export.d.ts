/**
 * 分区导出编排（计划 `docs/plans/2026-11-28-sync-attachments.md` D1/D2 的下沉模块）。
 *
 * 为什么单独成模块：这套编排要被 push / merge() 本地侧 / 落地后重导 / hasLocalChanges 四个入口共用，
 * 且每个入口都必须遵守同两条纪律 ——
 *  ① 伴随分区（`attachments`）只按 **D2 白名单**导出：白名单输入必须是「本机那份 sessions 产物」，
 *    绝不允许裸 `adapter.export(ctx, { includeSecrets: false })`（那会把整个附件库都装进载荷）；
 *  ② 白名单不许**二次导出** sessions：push 循环里 sessions 先于 attachments 产出，产物顺着参数传下来；
 *    没有同源产物可传的入口（settle / merge / hasLocalChanges）在这里自己导**一次**。
 *
 * ③ 载荷自洽（ADV-1）：sessions 载荷真正引用的附件对象必须都在附件载荷里。引用面索引按
 *   `mtime + size` 采信缓存，等长改写看不出来 —— 这里用**即将入包的那份字节**复核一次，并在
 *   必要时只重导一次（见 `reconcileRefs`）。
 *
 * 边界：只依赖 `src/core/**` 的纯函数与类型、`src/schema/**`、本目录的两个纯模块
 * （`companion-sections.ts` 的派生/白名单、`round-export-cache.ts` 的单轮缓存），以及
 * `src/adapters/**` 里**纯解析/纯索引**的三件（`refsOfLogBytes`、附件引用索引、会话单元 id）。
 * 不 import `src/index.ts`，不碰 client 端，也不持有引擎状态 —— 引擎只把当下环境交进来。
 */
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext, SecretScanner } from '../core/types.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { FileSectionSecretManifestEntry, FileSectionSecretRecord, SectionData, SectionId } from '../schema/types.ts';
import type { RoundExportCache } from './round-export-cache.ts';
/** 可选分区（sessions）的导出参数：显式勾选清单优先于「最新 N 个」。 */
export interface SessionsExportOption {
    limit?: number;
    include?: string[];
}
/**
 * 一个分区**实际会进载荷**的字节（#165：同步侧与导出侧同一套判定）。
 *
 * 为什么必须在这里统一：AGENTS.md 的硬规则是「『本地有改动』与导出载荷必须是同一份字节」——
 * 只要有一条入口还拿未脱敏的 `section.data` 去算 hash（或去上行），脱敏本身就会让 hash 每轮都变，
 * 自动同步退化成「每轮真推一次」。所以 push / merge 本地侧 / 落地后重导 / hasLocalChanges
 * 四个入口都走这一个函数。
 *
 * 语义：
 * - `includeSecrets=true`（凭据值保留、随后整体加密）→ 原样返回，不做任何改写；
 * - 文件类分区 → `redactFileSectionSecrets`（#164 的唯一实现：文本级脱敏 + 默认排除 + 二进制跳过）；
 *   它返回 null（不是 files 形状）时原样返回，绝不猜；
 * - 其它分区 → `sanitizeSectionData`（issue #136，剥值 + 标 `redactedPaths`）。
 */
export declare function packageSectionData(args: {
    adapter: ConfigAdapter;
    data: SectionData;
    includeSecrets: boolean;
    scanner: SecretScanner;
}): {
    data: SectionData;
    redactions: FileSectionSecretRecord[];
};
/**
 * 把文件类分区的脱敏/排除清单变成用户可见告警：**只有路径与原因码，绝不带值**。
 *
 * 目标机据此判断「这一行被剥空」还是「本来就没有」；一处一行，不聚合成摘要（聚合会把路径藏起来）。
 */
export declare function fileSectionRedactionWarnings(msg: MsgFunc, section: SectionId, redactions: readonly FileSectionSecretRecord[]): string[];
/** 引擎交给编排器的当下环境（每次调用现取，绝不缓存引擎状态）。 */ export interface SectionExportEnv {
    ctx: HostContext;
    /** 顺序即 adapters 注册顺序（`sessions` 恒在 `attachments` 之前）。 */
    adapters: readonly ConfigAdapter[];
    scanner: SecretScanner;
    /** 单轮缓存（null = 停用：外部手动 API 不走缓存）。 */
    cache: RoundExportCache | null;
    /** 文案（引擎注入，保证告警键与其它路径同源）。 */
    msg: MsgFunc;
    /** pluginData 区域白名单（`pluginData:<relPath>`；缺省/空 = 不带任何区域，绝不退化成全量）。 */
    pluginDataInclude?: readonly string[];
    /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；缺省/空 = 不带任何区域，绝不退化成全量）。 */
    pluginAssetsInclude?: readonly string[];
}
export declare class SectionExporter {
    /** 引擎交给编排器的当下环境（每次调用现取）。 */
    private readonly env;
    /** 同一次编排内的导出复用（AUD-E1；实例寿命 = 一次入口调用，故不会跨轮）。 */
    private readonly reused;
    constructor(env: SectionExportEnv);
    /**
     * sessions 分区的导出选项（opt-in 分区）：显式勾选清单优先于「最新 N 个」。
     *
     * 为什么 include 非空时必须让 limit 失效：adapter 里 restrictUnits（最新 N 个）先于
     * includeItems 白名单执行 —— 两者叠加得到的是交集，用户要的是他勾中的那些。
     * 返回值直接展开进 adapter.export 的 options，其余分区恒返回 {}（零变化）。
     */
    static sessionOptions(sectionId: SectionId, sessions: SessionsExportOption | undefined): {
        sessions?: {
            limit?: number;
        };
        includeItems?: Partial<Record<SectionId, string[]>>;
    };
    /**
     * pluginData 分区的导出选项（区域级白名单，与 v2 `scan-scope.ts` 同口径）：
     * 缺省/空数组 = `includeItems: { pluginData: [] }`（一个区域都不带，绝不退化成全量导出）。
     */
    static pluginDataOptions(sectionId: SectionId, pluginDataInclude: readonly string[] | undefined): {
        includeItems?: Partial<Record<SectionId, string[]>>;
    };
    /** pluginAssets 分区导出选项（区域级白名单，与 pluginData 同口径：空/缺省 = 不带任何区域）。 */
    static pluginAssetsOptions(sectionId: SectionId, pluginAssetsInclude: readonly string[] | undefined): {
        includeItems?: Partial<Record<SectionId, string[]>>;
    };
    /** 合并单分区导出选项（sessions + pluginData + pluginAssets，其余分区恒为空对象）。 */
    static sectionOptions(sectionId: SectionId, sessions: SessionsExportOption | undefined, pluginDataInclude: readonly string[] | undefined, pluginAssetsInclude?: readonly string[] | undefined): {
        sessions?: {
            limit?: number;
        };
        includeItems?: Partial<Record<SectionId, string[]>>;
    };
    /** 伴随分区 adapter（当前只有 attachments；由 `isCompanionSection` 判定，不看 portability）。 */
    companions(): ConfigAdapter[];
    /**
     * 本机 sessions 导出产物 = 伴随分区（attachments）白名单的**唯一**来源（D2）。
     *
     * `fresh` = 绕开单轮缓存：基线/落地结算要的是本机此刻的字节，吃到写盘前的缓存会把基线记成旧内容。
     * 拿不到（adapter 缺失 / 导出抛错）返回 `null`，由调用方解释成「白名单为空」——少带对象，
     * 绝不因此把整轮同步变成硬失败，也绝不退回「整库导出」。
     */
    localSessions(fresh?: boolean, sessions?: SessionsExportOption): Promise<ExportSection | null>;
    /**
     * 单个分区的导出（**唯一**入口）：伴随分区必须按 D2 白名单导出，绝不允许裸 `adapter.export`。
     *
     * `sessionsExport` 三种取值（同源纪律，审计看这个）：
     *  - 具体产物：调用方**刚刚**导出的那一份（push 循环里 sessions 先于 attachments 产出）；
     *  - `null`：本轮确定没有 sessions 产物（被扣下 / 未选中 / 导出失败）⇒ 白名单为空（0 对象）；
     *  - `undefined`：调用方没有同源产物可传（settle / merge / hasLocalChanges）⇒ 这里按 `fresh`
     *    的口径自己导一次，绝不第二次导出「另一个 opts 的 sessions」来凑白名单。
     */
    forTarget(adapter: ConfigAdapter, opts: ExportOptions, sessionsExport?: ExportSection | null, fresh?: boolean, sessions?: SessionsExportOption): Promise<ExportSection>;
    /**
     * 载荷自洽（ADV-1）：sessions 载荷真正引用的对象必须都在附件载荷里。
     *
     * 为什么需要这一层：引用面索引（`src/adapters/attachments.ts` 的 `scanRefIndex`）按
     * `mtime + size` 采信缓存条目 —— 等长改写同一份日志（时间与大小都不变）在它眼里「没变」，
     * 于是推出去的快照里会话引用了 X、附件载荷却没带 X（悬空引用），而且零告警。
     *
     * 口径（三条，都是「宁可多带、不可静默少带」）：
     *  ① 引用集只从**即将入包的那份字节**算（`refsOfLogBytes`），不二次导出 sessions；
     *  ② 解不出引用面的日志（帧损坏 ⇒ `null`）**不扩集、只告警** —— 绝不当成「零引用」；
     *  ③ 差集并进白名单后**只重导一次**（防死循环）；扩集后仍缺 = 对象不在本机 ⇒ 告警但不阻断推送。
     */
    private reconcileRefs;
    /**
     * 用载荷字节校准持久化引用索引（ADV-1 的写入侧）。
     *
     * 索引条目是 `posix 路径 → mtime + size → 引用了谁`；同一份日志「时间与大小都没变、内容却变了」
     * 时它答错。这里把这一批日志的真实引用面按**当前 stat** 写回（缓存自己的契约就是「键相等才采信」，
     * 我们只是把值换成事实），再丢掉进程内那份按同一把键采信的记忆 —— 否则本次重导仍读旧表。
     */
    private correctRefIndex;
    /**
     * `hasLocalChanges()` 口径：与**最近一次基线**同参导出（AUD-E2）。
     *
     * 基线可能来自受限推送（`sessions.limit` / `include`）—— 比对时若用全量 sessions 的引用面，
     * 附件白名单与 sessions 字节都会和基线不同源，于是永远「有改动」。这里把当时那份选项一起带上，
     * 白名单来源（`localSessions`）与 sessions 自身的导出因此吃到同一组参数。
     */
    forBaseline(adapter: ConfigAdapter, sessions?: SessionsExportOption): Promise<ExportSection>;
    /**
     * push：按「伴随分区排末尾」的稳定顺序逐个导出并脱敏。
     *
     * 顺序是硬要求（D2 同源纪律）：`attachments` 的白名单要吃**同一轮**刚导出的 sessions 产物，
     * 所以伴随项压到末尾，且 sessions 产物只在循环里传下去 —— **绝不**为拿白名单再导一次 sessions
     * （§5 硬要求 1：一次 push 中 sessions 的 `export` 调用计数恒为 1）。
     * 单项失败只告警跳过（§34.17），是否「全部失败」由调用方判定。
     */
    pushSections(targets: readonly ConfigAdapter[], opts: {
        includeSecrets: boolean;
        sessions?: SessionsExportOption;
        pluginDataInclude?: readonly string[];
        pluginAssetsInclude?: readonly string[];
    }): Promise<{
        sections: Partial<Record<SectionId, SectionData>>;
        warnings: string[];
        failed: SectionId[];
        /**
         * 文件类分区被脱敏/排除的条目（只路径 + 动作 + 原因码）。
         * 目标机据此判断「这份载荷里的某文件是被剥空还是本来就没有」—— 文件类分区的载荷是**字节**，
         * 塞不进 `redactedPaths`（哈希会被改），故随 manifest 走（issue #165）。
         */
        fileSectionRedactions: FileSectionSecretManifestEntry[];
    }>;
    /**
     * merge() 的本地侧：一次导出「会参与合并的分区」。
     *
     * 伴随分区的白名单只能来自本机 sessions 产物（D2），所以点到了 sessions 或伴随分区时先导一次；
     * 单项失败照旧跳过（两方/三方合并会把缺失侧当「无」）。
     */
    localSections(ids: ReadonlySet<SectionId>, sessions?: SessionsExportOption): Promise<{
        sections: Partial<Record<SectionId, SectionData>>;
        /**
         * 本机被单分区字节闸门**整单元剔除**的条目数（`ExportSection.droppedUnits` 的长度，按分区）。
         * 合并预览要如实报「本机有 N 个对象没能入包」，这份数是唯一来源：载荷里已经看不到它们，
         * 事后从 `sections` 反推不出来。未剔除的分区不出现该键。
         */
        dropped: Partial<Record<SectionId, number>>;
    }>;
    /**
     * 重新导出**已应用**的分区（F-2，2026-10）：基线的唯一正确来源是「实际落地的本机内容」。
     *
     * 口径与 merge() 的本地侧导出一致（文件类分区直接取 data，其余过 SecretScanner 剥离），
     * 但走 `fresh = true` 裸导出：这里要的是**写盘之后**的本机字节，吃到写盘前的单轮缓存会把基线
     * 记成旧内容（下一轮假冲突）。含伴随分区时同样按 D2 白名单导出，白名单来源只导一次 sessions。
     * 任一分区导出失败 → 返回 null（调用方**不推进基线**并明确告警）：绝不写半个基线。
     */
    appliedSections(ids: readonly SectionId[], sessions?: SessionsExportOption): Promise<Record<string, SectionData> | null>;
    /**
     * 唯一导出入口：同一次编排内按「分区 + 参数字面量 + `fresh`」复用（AUD-E1）。
     *
     * 为什么必须复用：sessions 既是**一个分区**、又是**白名单来源** —— 点开 sessions 与伴随分区时，
     * 同一份 sessions 会被请求两次（一次入包、一次算白名单）。不复用就是每次多导一遍全量会话日志
     * （手动 API 路径 `cache === null` 时尤其明显）；`appliedSections` 的两次还都是 `fresh`，
     * 单轮缓存按设计旁路，同样吸收不了。实例寿命 = 一次入口调用，故复用不会跨轮吃到旧字节。
     */
    private exportOnce;
}
/**
 * 预览侧体积口径（计划 D4）：该分区**本趟真正入包的那一份载荷**的字节数。
 *
 * 与 push 的载荷同源（调用方传进来的就是刚刚导出的 `data`）—— 附件因此天然是「白名单集合」
 * 而不是整库，也**不需要**为算体积再导一次 sessions（§5 硬要求 1 的探针恒为 1 次）。
 *
 *  - 文件类分区：`files[].data.byteLength` 合计（条目 data 就是入包字节）；
 *  - JSON 类分区：`JSON.stringify` 的 UTF-8 字节数（与导出载荷同一份对象，不另造）；
 *  - 无载荷（分区为空 / 未导出）：`0` —— 界面按数值分支，故不给 `undefined`。
 */
export declare function sectionPayloadBytes(sectionId: SectionId, data: SectionData): number;
/**
 * 一组分区告警 → 一行展示文案（`'; '` 分隔，与 push 报告同一风格）。
 *
 * 空集返回 `undefined`，**不是** `''`：预览侧把 `message` 直接当 `hint` 渲染，
 * 空串会被界面当成「有话说」从而多出一条空提示（ADV-3：空就是没有告警）。
 */
export declare function sectionWarningsText(warnings: readonly string[]): string | undefined;
/** 测试用：清空引用面记忆（模块级状态，跨用例会互相干扰）。 */
export declare function resetRefProbeCache(): void;
/** 测试用：本进程内累计解压过的日志份数（ADV-10 的计数探针，不用时间做判据）。 */
export declare function refProbeDecodeCount(): number;
