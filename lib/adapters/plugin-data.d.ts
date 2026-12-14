import type { RecursiveListing } from '../utils/recursive-walk.ts';
import type { PluginDataArea, PluginDataSource, PluginDataSection, IdentityTable } from '../core/plugin-data-registry.ts';
import { FileCollectionAdapter } from './file-collection.ts';
import type { FilesSection } from '../schema/types.ts';
import type { ManifestArea } from '../schema/types.ts';
import type { ApplyResult, ExportOptions, ExportSection, ExportUnit, HostContext, ImportContext, PlanItem, SectionPreview } from '../core/types.ts';
/** 区域条目（来源 + 区域），编译期与运行期唯一的区域表示 */
export type PluginDataEntry = {
    source: PluginDataSource;
    area: PluginDataArea;
};
/** `P1-11`：读 `resolve` 配置文件失败的七种原因（不再全部折叠成静默 `null`）。 */
export type ResolveReadFailureReason = 'missing' | 'unreadable' | 'too-large' | 'not-regular' | 'bad-json' | 'key-absent' | 'empty' | 'unsafe-path' | 'invalid-value';
export type ResolveReadResult = {
    readonly ok: true;
    readonly value: string;
} | {
    readonly ok: false;
    readonly reason: ResolveReadFailureReason;
};
/** 一条包内区域在本机的判定 */
export type BundleAreaVerdict = 'matched' | 'unknown-package' | 'declaration-changed';
export interface BundleAreaJudgement {
    readonly area: ManifestArea;
    readonly verdict: BundleAreaVerdict;
}
export interface BundleAreasReview {
    /** 包里没有 `areas[]`（旧包）：按本机白名单重算，**不拒** */
    readonly legacy: boolean;
    readonly matched: readonly BundleAreaJudgement[];
    /** 认不出来的那些（未装插件 / 声明已变）——调用方必须让用户看见，绝不静默 */
    readonly anomalies: readonly BundleAreaJudgement[];
}
/**
 * `P1-3` 导入侧的三种情况。
 *
 * 判据只看**身份与命名空间**，不看包内 `relPath`：
 *  - 本机身份表里有同一身份 ⇒ `matched`（路径搬过家也算对得上，这正是身份稳定的意义）；
 *  - 没有、但同 `pkg + areaId` 存在且位置不同 ⇒ `declaration-changed`；
 *  - 连这个包在本机都不存在 ⇒ `unknown-package`。
 *
 * 三条都**不拒整包**：包里有这块数据是事实，本机有没有它能放的位置是另一件事。
 */
export declare function judgeBundleAreas(areas: readonly ManifestArea[] | undefined, local: IdentityTable, section: string): BundleAreasReview;
export interface PluginDataAdapterOptions {
    /** 内置来源（缺省 = BUILTIN_PLUGIN_DATA_SOURCES；测试注入假来源） */
    readonly sources?: readonly PluginDataSource[];
    /** 自述声明缓存 TTL；测试可传 0 关闭缓存 */
    readonly declaredTtlMs?: number;
    /**
     * 环境变量快照（缺省 process.env）。
     */
    readonly env?: Readonly<Record<string, string | undefined>>;
}
export declare class PluginDataAdapter extends FileCollectionAdapter {
    readonly id: PluginDataSection;
    readonly displayName: string;
    /** 第三方插件数据（pluginData / pluginAssets）默认均不自动包含，需用户显式勾选（可在定时备份或手动导出中按区域细选）。 */
    readonly defaultIncluded = false;
    readonly portability: 'deviceSpecific';
    /** home 根（相对路径 = 根内相对路径，与 agentInstructions 同形） */
    readonly baseDir = "";
    private readonly builtin;
    private readonly declaredTtlMs;
    private readonly env;
    /** 本轮身份表（`stableIdentity` 开着时建好，`unitIdOf` 读它） */
    private readonly identityTables;
    /**
     * 产物 section → 包内区域清单（`P1-3`）。
     *
     * 与 `unitsOf` 同一个理由：清单必须在**收完之后**被读（`exporter` 在分区循环里取），那时作用域
     * 已退出；重新解析会和实际收集面不一致。
     */
    private readonly areasOf;
    /**
     * 自述声明缓存（含该快照对应的告警、诊断与提示）。**必须带 ctx 键**（homeDir + profile）：
     * 缓存快照不可变，每次调用绑定到本次 `CollectScope`，既防止并发串台又防止 TTL 命中丢失提示。
     */
    private declaredMemo;
    /** 每次收集调用一份作用域（listRelPaths 写、unitIdOf 读）：绝不放实例字段，否则并发两路互相覆盖 */
    private readonly scope;
    /**
     * 产物 section → 本轮区域表。
     *
     * `listUnits()` 在收集**结束之后**才被调用（作用域已退出），但它必须用「当初归组这批文件的那张区域表」
     * —— 重新解析会与清单不一致（声明来源在这期间装了/卸了插件就会出现「单元 id 不在清单里」）。
     * 键是产物对象本身，因此两路并发各挂各的，不存在覆盖。
     */
    private readonly unitsOf;
    constructor(section: PluginDataSection, options?: PluginDataAdapterOptions);
    /**
     * 区域对应的门面：osHome = 系统主目录门面；dshHome = 宿主 $DSH_HOME 门面（恒存在）。
     *
     * absolute（`allowOutsideHome` 解析到主目录外）必须经 `facadeForAbsoluteArea` 按具体声明区域
     * 构造「栅栏严格收敛在该区域目录内」的受限门面，绝不退回 homeFs。
     */
    private facadeOf;
    /** 为已解析的 `absolute` 区域取受限门面（禁区或旧宿主未提供 `absoluteFsOf` 时返回 null）。 */
    private facadeForAbsoluteArea;
    /** 为 `absolute` 区域内的单文件或子文件取受限门面（单文件区域退回父目录门面 + basename，与 backup.ts 同口径）。 */
    private facadeForAbsoluteFile;
    /**
     * 本适配器已按根精确校验 `isReservedInternalRel`（仅限 `dshHome` 根）；
     * 关闭基类的无条件 `$DSH_HOME` 保留前缀拦截，避免误杀 `~/sessions`、`D:/Data/skills` 等合法区域。
     */
    protected enforceReservedInternalRel(): boolean;
    /** 多根适配器（osHome / dshHome / absolute）禁止基类用单根 `ctx.fs` 预取预览 stat（P2-05）。 */
    protected shouldPrefetchPreviewStat(): boolean;
    /**
     * 对外只读解析入口（P1-02）：供 GUI 插件树（`PluginsAdapter`）与 `PluginDataAdapter`
     * 共用同一套 `applyPosition` + 内置阴影 + 三阶段非父子重叠检测，避免双端分叉。
     */
    resolveEffectiveSources(ctx: HostContext): Promise<readonly PluginDataSource[]>;
    /** 真实磁盘上校验 `absolute` 区域根（含祖先段及可选子路径）的符号链接/junction/禁区逃逸（P0-01）。 */
    private absoluteAreaSafetyError;
    /** 结构化提示只进本次调用的作用域（绝不放实例字段：审计 P2-7 的并发串台） */
    private pushHint;
    private pushDiagnostic;
    private collectDiagnostics;
    /**
     * 本轮的结构化提示：声明扫描快照那份（含 `notAuthorized` 与 `droppedRule`）+ 收集期那份（作用域）。
     *
     * 空数组、同一 (kind, plugin, area, field) 只留一条：界面按 kind 分组渲染，重复行只会是噪音。
     */
    private collectHints;
    /** 本分区可收集区域（内置 + 自述声明；父子扣除为 v1 固定语义） */
    private allowedEntries;
    private allSources;
    /**
     * C 的读取侧：`$DSH_HOME/plugin-data/<pkg>/` = 磁盘上存在 ∩ 本 profile `dependencies`。
     *
     * 白名单取本 profile 装的 `package.json`（`$DSH_HOME` 是全局的，而安装是 per-profile，
     * 用别的 profile 的清单会漏收或越权收）；逐个 `exists` 比列举更稳 —— 不受 pnpm 布局与链接
     * 影响，也不遍历 `node_modules`（计划 D4）。目录不存在 = 空，DSH 未落地也不阻塞。
     */
    private reservedSources;
    /**
     * 预留根的诚实面：「磁盘上有、白名单没有」与「超过读取上限」必须在导出告警里可见，
     * 否则这部分数据既没收进包、也不会出现在任何清单里（审计 AU-3 的形状）。
     */
    private reservedWarnings;
    /**
     * 已安装插件的自述声明（dsh.dataDirs）—— 本方法只做**缓存**，扫描实现见 plugin-data-declared.ts。
     *
     * 与内置来源的重叠在这里一次性消解（`resolveDeclaredOverlaps`）：内置可收集区域覆盖声明区域、
     * 内置 cache 区域不覆盖（cache 不参与收集，覆盖会让声明的 config 区域凭空消失）。
     * 被覆盖的包名进 `shadowed`，收集期如实报码（否则用户会以为「这插件没声明过」）。
     */
    /**
     * 声明里 `resolve` 指向的位置读出来，写进区域的 root/relPath（v2 §4.10）。
     *
     * 读文件的三道闸都在读之前定：普通文件（`statSize` 对目录与缺失都返回 null）、不超过
     * `MAX_RESOLVE_CONFIG_BYTES`、同一 (from,key) 一轮只读一次。任何一侧不成立都按 v2 §4.11
     * 「值不成立 ⇒ 回 path」处理 —— 声明里的 `path` 本身就是作者给的默认值，不必让区域消失。
     *
     * 必须在覆盖判定**之前**应用：内置覆盖按 root+relPath 比，拿声明里的旧 path 比会把
     * 「解析到主目录外」的区域误判成被内置目录覆盖，从而静默丢掉一个真实区域。
     */
    private applyPosition;
    /** 读 `resolve` 指向的配置键（P1-11）：返回成功值或七类失败原因之一（不抛）。 */
    private readResolveValue;
    private declaredSnapshot;
    /** AUD-09 / P2-01：核验已卸载插件的残留目录在磁盘上是否确实仍然存在（兼容 POSIX 与 Windows 绝对路径）。 */
    private unclaimedAreaExistsOnDisk;
    /**
     * 漂移记账：比对「本次声明」与「上次声明」，把新增 / 消失 / 改名记进告警。
     *
     * 为什么在只读扫描里也要读一次台账：不做对比就只能看见「这一次有什么」，看不见
     * 「上次有什么而现在没了」—— 那正是插件升级后数据静默脱管的那一段。
     * 台账读不出 / 写坏 → 当作没有历史（只丢提示，不丢区域、不阻塞）。
     */
    private refreshDrift;
    /** 把本次声明写回台账（best-effort：写失败只影响下一次的「上次声明」，不影响本次收集） */
    private recordLedger;
    /**
     * storages/ 的顶层枚举告警（审计 AU-6）。
     *
     * 为什么必须有：storages/ 整片被 extras 认领，而本来源只声明了其中 5 条 —— 其余条目
     * （如 mcp_connector.json.bak-*）若不报，就谁也导不出、用户也看不见（静默丢弃）。
     * 三条规则：读到的白名单外条目 → storagesUncovered（只列名字）；*.lock → storagesSkipped；
     * 读不出的目录 → dirsUnreadable（连名字都没读到，不计入 uncovered）。
     * 宿主没实现 listRecursiveDetailed 时静默返回：不猜、不假装是空目录。
     */
    private storagesWarnings;
    /**
     * 区域是否被环境变量覆盖（覆盖 → 返回变量名；未覆盖 / 未声明 → null）。
     *
     * 判定口径：变量**存在且解析结果与默认位置不同**才算覆盖 —— 仅仅 `DSH_WE_DATA_DIR=~/.dsh-wallpaper-engine`
     * 这种「设成同一个值」的写法不该让区域凭空消失（那会让用户以为「没有数据」）。
     * 解析只做 `~` 展开与分隔符归一（不做 realpath：不读盘、不猜）。
     */
    private envPositionOf;
    /**
     * 区域是否是**普通文件**（而不是目录 / 不存在）。
     *
     * 判据顺序为什么是这样：`statSize` 对「非普通文件」与「不存在」都返回 null，无法单独区分
     * 目录与缺失；所以先判「是文件」，其余一律按目录走遍历 —— 目录不存在时遍历返回空，
     * 结果同样是「没有内容」，不会把缺失误报成文件，也不会把目录误读成空内容而静默丢数据。
     * 门面未实现 statSize（旧宿主）时退回读一次内容：读得出来就是文件。
     */
    private isRegularFile;
    private static emptyListing;
    /**
     * 清单枚举 = 来源注册表的区域（覆写基类的目录递归；baseDir='' 时基类实现会递归**整个根**）。
     *
     * **必须覆写**：home 根上递归会遍历 profiles/ sessions/ attachments/ 等全部内容（本机实测
     * 4000+ 文件 / 数百 MB），既慢又会把无关目录当成该分区的「可勾选单元」。
     */
    protected listRelPaths(ctx: HostContext): Promise<RecursiveListing>;
    /**
     * 敏感文件判据：路径形态（`.credentials.yaml` / `~/.ssh/...`）**或**文件名形态（`id_rsa`、
     * `secrets.json`、`*.pem`）。两道都必须有 —— 声明 `.dsh` 时靠前者，声明 `.ssh` / 某个包目录时
     * 靠后者（`<pkg>/id_rsa` 路径形态并不敏感）。
     */
    private isSensitiveRef;
    /**
     * 单元 = 区域（按根 + 最长前缀归属）。
     *
     * 用「本轮清单写入的区域表」而不是重新解析：listRelPaths 与本函数在同一次 collect 里成对调用，
     * 重算会让两次解析结果不一致时出现「单元 id 不在清单里」（选择器勾不上）。测试/异常路径下
     * 作用域可能没有区域表（例如直接调 listUnits），此时退回**内置来源**的最长前缀 —— 与清单口径同源。
     */
    protected unitIdOf(relativePath: string): string;
    /**
     * 一轮清单的身份表（按区域表缓存：一张表服务整轮，不逐文件重算）。
     *
     * 表从**本轮区域表**建而不是从实例字段：同样的 (根, 相对路径) 在两路并发里可能属于不同来源，
     * 实例字段会串台（审计 P2-7 的同一条根因）。
     */
    private identityTableFor;
    private identityRecordFor;
    /**
     * `P1-3` 写入侧：把本轮实际导出到本分区的区域摊成包内清单。
     *
     * 只写身份与位置，**不含内容**；`relPath` 是导出时的物理位置，`identity` 才是跨机器认得出的那串。
     * 必须按本轮实际导出的 `files` 收窄：未勾选的插件、空区域及归属另一分区的区域绝不得混入 `manifest.areas[]`。
     */
    private buildAreaManifest;
    /** `P1-3` 导出侧入口（`exporter` 通过可选能力调用；没有清单就返回空，不产字段） */
    areaManifestOf(section: ExportSection): ManifestArea[];
    /** `P1-1b`：本适配器是否开启了身份稳定（缺省 false；未开启前宿主不下发迁移预览）。 */
    isStableIdentityEnabled(): boolean;
    /** `P1-1b`：返回某次 preview/export 产物对应的本轮身份表（零额外 I/O，复用本轮作用域缓存）。 */
    identityTableOf(section: ExportSection): IdentityTable | undefined;
    /**
     * 读一个成员文件：**按根换门面**（基类的其余逻辑 —— 体积、哈希、字节闸门 —— 一字不动）。
     *
     * 能走到这里说明 listRelPaths 产出过条目，因此解不出根 / 缺门面即**抛错**，
     * 不再造一个「空文件」出来（那会把缺通道伪装成空内容）。
     */
    protected readMember(ctx: HostContext, rel: string, mode: 'content' | 'size', statTimes?: Map<string, number>): Promise<{
        data: Uint8Array;
        sizeBytes: number;
        contentHash: string;
    }>;
    export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>>;
    /** 给单元附着所属插件/内置来源名（供导出/备份/同步树形选择器归组，避免未装插件或内置来源被平铺）。 */
    private attachUnitGroups;
    preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>>;
    /**
     * 收集结束后按**那一次收集**的区域表归组（审计 P2-7）。
     *
     * listUnits 通常在 export/preview 返回之后才被调用（作用域已退出），因此 export/preview 把区域表
     * 挂在产物对象上；这里重新铺作用域再交给基类，unitIdOf 规则只有一处实现。
     * 拿不到登记（例如消费者自己构造的 section、来自快照反序列化）→ 交给基类，走内置来源的兜底口径。
     */
    listUnits(section: ExportSection<FilesSection>): ExportUnit[];
    /**
     * include 子路径白名单（写侧同口径）：`includeRel` 是**区域相对**前缀，空清单 = 全部允许。
     *
     * 区域本身就是一个文件时，白名单非空一律不放行 —— 文件没有「子路径」可匹配，
     * 否则声明 `include` 的文件区域会变成「写什么都过」的后门。
     */
    private includeAllows;
    /** 导入目标是否「存在但读不出」（按根 + 目录记忆化；只在白名单已通过后调用） */
    private targetUnreadable;
    /**
     * 导入分析 + **写入路径白名单**（本分区唯一的越界防线）。
     *
     * 判据：路径必须是本机可解析的某个区域（内置来源，或已安装插件的自述声明）之下、按 `(root, rel)`
     * 精确匹配，且未被该区域的 excludeRel 排除、不在 cache 洞里、不是敏感文件。
     * 不满足 → Error（计划里可见、执行期不写），绝不「尽力而为」地写出去。
     *
     * 三格决策（§3.4）：目标不存在 → 允许创建并写入；存在且目录可读 → 正常写；
     * 存在但目录读不出 → 该项 Skip（`adapter.pluginDataTargetUnreadable`），其余照写。
     * 判定不依赖任何导出期状态 —— 跨机恢复时本进程没有「上次列过什么」，白名单必须能独立重算。
     */
    analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]>;
    /**
     * 一条包内条目的本机比对结论（Create / Skip / Conflict / Error）。
     *
     * 为什么不用基类 \`analyzeImport\` 逐条判定（2026-11 E2E 实测）：基类把 \`relativePath\` 当「本机根内
     * 相对路径」直接喂给 \`ctx.target.fs\`，而本分区的包内身份是**带根**的（dshHome 以 \`@$/\` 为前缀）——
     * 把编码后的 ref 交给基类，读盘必然 ENOENT，所有条目都被判成 Create，目标机既有文件因此**不会**
     * 被判冲突，一次导入就静默覆盖。所以这里按 (root, rel) 自己换门面判定，其余语义与基类逐条对齐：
     * 读不出只放行 ENOENT → Create，其余 errno → Error（「读不出」≠「不存在」）。
     */
    private decide;
    /** 应用前再查一遍白名单（纵深防御：plan 可能来自消费者手工构造/缓存反序列化） */
    applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult>;
}
