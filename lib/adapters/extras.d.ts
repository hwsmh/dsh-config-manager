import type { RecursiveListing, SkippedDepDir } from '../utils/recursive-walk.ts';
import type { ApplyResult, HostContext, ImportContext, PlanItem, SectionPreview, ExportOptions, ExportSection, ExportUnit } from '../core/types.ts';
import type { FilesSection, ManifestExtrasSkipped } from '../schema/types.ts';
import { FileCollectionAdapter } from './file-collection.ts';
/**
 * 这条 home 相对路径是否允许作为 extras 成员。
 *
 * 两件事：顶层条目未被别的分区认领（含 `profiles/`）、**通过严格路径规则**
 * （S13：Windows 保留名/尾点尾空格/ADS/8.3/超长 —— 只对这个分区生效，既有分区逐字节不变）。
 * 大小写折叠交给平台语义：登记表里的名字都是 DSH 自己创建的小写形态，原样比较即可。
 *
 * 敏感文件（凭据 / 私钥）**不在这里判** —— 见 `isExtrasSensitiveRel`。分开判的理由：这一层是
 * 「能不能进包」的形态判据，那一层要产出**可见的跳过条目**（`reason:'sensitive'`），而
 * `listRelPaths()` 的返回形状没有地方挂原因（计划 §3b「跳过项必须可见」）。
 */
export declare function isExtrasMemberRel(rel: string): boolean;
/**
 * 这条 home 相对路径是否「允许搬、但内容绝不该离开源机」：凭据形态（`isSensitiveHomeRel`：
 * `.env*` / `credentials*` / `secrets.*` / `auth.json` / `vault/`）+ 私钥证书形态
 * （`isSensitiveFileName`：`*.pem`/`*.key`/`id_rsa`/`keystore` 一类，**任意层级**）。
 *
 * 为什么两个判据都要：前者只认顶层凭据文件名，管不到 `notes/id.pem` 这种嵌套私钥；后者是写侧
 * 的唯一判据（`core/backup-plan.ts`），收集侧不跟它对齐就会「源机私钥进包、目标机拒写」——
 * 那是最坏的组合：泄漏了、也没搬成，且清单上看不见。
 */
export declare function isExtrasSensitiveRel(rel: string): boolean;
/**
 * 本分区的预算 = **读侧默认值**（计划 §3h / §5「预算唯一来源」）。
 *
 * 不做成可配置：导出侧上限一旦比读侧宽，就会出现「导出成功却导不回」——那正是 t36 在条目数上
 * 已经堵掉的缺口。要放宽必须先改读侧默认值（`DEFAULT_ZIP_SAFETY_LIMITS`），而不是在这里飘一个数。
 *
 * 2026-11 整包上限抬到 2 GiB（BUNDLE_ZIP_LIMITS）后这里**刻意不变**：extras 是第三方插件数据，
 * 既不受本插件控制、也不是用户点「备份」时的主要体积来源；跟着放大只会让「随手导出到一半失败」
 * 的概率变高。它按默认 100 MiB/文件、500 MiB/总分区的保守预算继续走 DEFAULT（判据 →
 * docs/evidence/sessions-import-export.md「整包上限 256 MiB → 2 GiB」）。
 */
export declare const EXTRAS_BUDGET: {
    readonly maxSingleBytes: number;
    readonly maxTotalBytes: number;
    readonly maxEntries: number;
    readonly maxRatio: number;
};
/**
 * 单元授权粒度阈值（计划 §3o RT16-6）：一个 extras 单元 = 一次点击授权整棵顶层目录，
 * 所以「> 200 文件」或「> 50 MiB」的单元必须在 `listUnits()` / `preview()` 侧带上**可判定的标记**，
 * 由 S8/S9 决定要不要弹确认框。本 adapter **不弹窗**（host 侧不该碰界面）。
 */
export declare const EXTRAS_UNIT_CONFIRM: {
    readonly maxFiles: 200;
    readonly maxBytes: number;
};
/**
 * 单条 home 相对路径的字符上限判据（计划 §3o RT18-5）。
 *
 * 判据是**整条绝对路径**：`homeDir.length + 1 + rel.length > 259` —— Win32 的 MAX_PATH 是 260
 * （含结尾 NUL），超过它的路径在未启用长路径前缀的机器上写不出来，`paths.ts` 的 4096 段上限管不到
 * 这一层。这里只做**计划期**判定（写侧另有 `ENAMETOOLONG` 文案兜底，见计划 RT18-5）。
 */
export declare const EXTRAS_MAX_HOME_PATH_CHARS = 259;
/** 被预算剔除的原因码（机器码；界面/报告按码翻译） */
export type ExtrasSkipReason = 'too-long' | 'single-too-large' | 'total-too-large' | 'too-many-entries' | 'ratio-too-high'
/**
 * 凭据形态 / 私钥 / 证书（`isSensitiveFileName` + `isSensitiveHomeRel` 命中）。
 *
 * 与预算类原因的区别：这一类**连 stat 都不做**（不摸 mtime、不量体积），所以清单里的 `bytes`
 * 恒为 0 —— 0 在这里表示「没有量过」，不是「文件是空的」。判据来自 S11 的 EX-10：
 * `notes/id.pem` 这类**嵌套**私钥不会被顶层排除规则挡住，必须由本分区自己拦。
 */
 | 'sensitive';
/** `manifest.extrasSkipped` 的条目（`reason` 收窄成本分区的原因码） */
export interface ExtrasSkipped extends ManifestExtrasSkipped {
    reason: ExtrasSkipReason;
}
/**
 * 包内链接结构载体的**包内相对路径**：`meta/extras/symlinks.json`（见 `PACKAGE_META_PREFIX`）。
 *
 * 为什么不落在 `extras/<name>`（S3 实测撞名）：extras 的包内相对路径与 home 相对路径是 1:1 的，
 * 用户 home 里真有一个顶层 `symlinks.json` 时，载体与它就会撞成同名 zip 条目。`meta/` 不在任何
 * 分区前缀下，于是「载体」与「用户内容」按构造不可能同名，且载体仍进 checksums 受校验。
 */
export declare const EXTRAS_LINKS_REL = "symlinks.json";
/** 包内排除清单的包内相对路径（`meta/extras/excluded.json`） */
export declare const EXTRAS_EXCLUDED_REL = "excluded.json";
/**
 * 包内元数据的固定相对路径表（**按路径识别，不按 basename**）。
 *
 * 判据是「`meta/extras/<name>` 这**一条固定路径**」，而顶层用户文件 `symlinks.json` 是普通单元
 * —— 若按 basename 识别，用户那个文件会被当成载体悄悄吞掉（计划 §3b）。
 */
export declare const EXTRAS_META_PATHS: readonly string[];
/** 目录项（只关心三种；其余（设备/FIFO）按不可读处理） */
export interface ExtrasDirEntry {
    name: string;
    kind: 'file' | 'dir' | 'link';
}
/**
 * 遍历 IO 端口（计划 B1「ExtrasIoPort 冻结」）。
 *
 * 只读两件事：列目录、读链接目标。**写盘不在这里** —— 写走 `ctx.fs.writeFile(relPath)`（计划
 * RT18-3：自造绝对路径写端口会绕过 `src/index.ts` 的家目录围栏与原子写）。测试注入内存实现即可
 * 覆盖 junction / 断链 / 不可读三种分支，无需在磁盘上造真实 junction。
 */
export interface ExtrasIoPort {
    /** 列一个**绝对**目录；不存在 / 读不到即抛（由 walker 转成 unreadableDirs） */
    readdir(absPath: string): Promise<ExtrasDirEntry[]>;
    /** 读链接目标（绝对路径；失败即抛） */
    readlink(absPath: string): Promise<string>;
}
/** 生产实现：node:fs/promises（与 `utils/recursive-walk.ts` 同一条「绝对路径 + 真文件系统」路线） */
export declare const NODE_EXTRAS_IO: ExtrasIoPort;
/** 一条被跳过的链接（结构载体的一行） */
export interface ExtrasLink {
    /** home 相对路径（链接本身） */
    path: string;
    /** 链接目标（`readlink` 原样；读不到时为空串 + 记进 unreadableDirs） */
    target: string;
}
/** walker 产出 */
export interface ExtrasWalkResult {
    /** home 相对、`/` 分隔、已排序的普通文件路径 */
    paths: string[];
    /** 跳过的链接（带 target）：只进包内载体 `meta/extras/symlinks.json`，内容绝不复制 */
    links: ExtrasLink[];
    /** 运行时依赖目录（`node_modules`）—— 整棵跳过并在报告里可见 */
    skippedDepDirs: SkippedDepDir[];
    /** 读不到的目录（**读不到 ≠ 没有**：必须可见，绝不静默当空） */
    unreadableDirs: string[];
}
/**
 * 遍历 home，**遇到链接即停**。
 *
 * 与 `utils/recursive-walk.ts` 的三条差异（每一条都是本分区的语义要求）：
 *  1) 链接不跟随：`link` 只记 `{path, target}`，**不读它的内容**（RT18-2：`zz-junction-link`
 *     曾被复制成真实目录，然后先撞条目上限）；
 *  2) 顶层先按「未归属」筛一遍：其它分区的静态根（`sessions/`、`skills/`…）**整棵不进 walker**，
 *     于是 `followedLinks` 这类计数天然精确到本分区（旧实现是 home 全量遍历后的上界）；
 *  3) `node_modules` 仍在任意深度整棵跳过（可重建，不属于用户配置），但记进 `skippedDepDirs`。
 */
export declare function walkExtrasTree(homeDir: string, io?: ExtrasIoPort): Promise<ExtrasWalkResult>;
export declare class ExtrasAdapter extends FileCollectionAdapter {
    readonly id: 'extras';
    readonly displayName: string;
    readonly defaultIncluded: boolean;
    readonly portability: import("../schema/section-registry.ts").SectionPortability;
    /** home 根：extras 的成员本身就是 home 相对路径 */
    readonly baseDir = "";
    readonly supportsExternalEntries: boolean;
    /**
     * 遍历端口。生产用 node:fs（`NODE_EXTRAS_IO`），测试注入内存实现 —— 这条缝让
     * 「junction 不被跟随」「链接目标读不到」可以在不碰真实磁盘的前提下被断言。
     */
    /** 遍历端口（构造注入；缺省 = 生产实现 `NODE_EXTRAS_IO`） */
    private readonly io;
    /** 已被 pluginData 认领的 DSH home 顶层段（A 方案）：extras 不重复收录，但必须留痕 */
    private readonly claimedTopLevel;
    constructor(io?: ExtrasIoPort, options?: {
        claimedTopLevel?: readonly string[] | ((ctx: HostContext) => readonly string[]);
    });
    /**
     * 只枚举「未归属的顶层条目」下的文件：**先筛顶层、再造子树**。
     *
     * 覆写理由：基类缺省会对 `baseDir`（这里是 home 根）整目录递归，而 `utils/recursive-walk.ts`
     * **会跟随 junction / 符号链接** —— 对本分区是错的（§3o RT18-2）。这里换成本分区自带的
     * `lstat` 即停 walker：链接只进 `links`（→ `meta/extras/symlinks.json`），内容一个字节都不带走。
     * 于是 `followedLinks` 恒为 0 且**精确**（不再是从 home 全量遍历里借来的上界）。
     */
    protected listRelPaths(_ctx: HostContext): Promise<RecursiveListing>;
    /** homeDir 取值（`HostContext.homeDir` 是绝对路径；缺省回落到空串，让 walker 自然读不到） */
    private homeOf;
    /**
     * 导出：预算复核 + 包内元数据注入，其余（单元分组、includeItems、字节原样、哈希）与基类同口径。
     *
     * 为什么整段覆写而不是改基类：预算是**本分区独有**的（单文件 100 MiB / 累计 500 MiB / 条目 10k），
     * 基类的 2 GiB 单分区闸门（BUNDLE_MAX_BYTES）对既有分区仍在生效（一行不碰）；把两套阈值塞进基类会让
     * skills/sessions 的既有行为随之漂移。
     */
    export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>>;
    /** 只读预览的短 TTL 记忆（见 `preview()` 的注释）。键 = homeDir + includeItems 指纹。 */
    private previewMemo;
    /** 清空预览记忆（测试用；`export()` 也会自己清） */
    clearPreviewMemo(): void;
    /**
     * 只读预览：与 `export()` **共用同一个内核**（`collectExtras`），只换读取模式。
     *
     * 为什么要短 TTL 记忆（默认 3 s）：选择器每次打开都会对**每个分区**调一次 `preview()`，
     * 而本分区要遍历整个 home（本机 56,863 个文件）。并行化后一次约 1.7 s，但用户「关掉再打开」
     * 通常只隔一两秒，重复付同样的代价没有意义。三条边界：
     *  1) 只记忆 `preview()`，`export()` 永远现算并**主动清空**记忆（导出前必有刷新，不会拿旧体积下预算）；
     *  2) 键含 `includeItems` 指纹：勾选面变了就是另一份结果，不会把窄集合的结果复用给宽集合；
     *  3) TTL 极短且不带磁盘监视：预览本来就只用于「看看会带什么」，真实落盘以 `export()` 为准。
     */
    preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>>;
    /**
     * 收集内核：枚举 → 单元分组 → 预算复核（长路径 / 单文件 / 单元累计 / 条目数）→ 读内容。
     *
     * 顺序是刻意的：**先 stat、再读**。单文件上限 100 MiB 若在读完 2 GB 之后才判，内存已经付过账；
     * 这里先用 `statSize` 量体积，超限的条目根本不会被 `readFile`。
     */
    private collectExtras;
    /** 体积（`size` 模式走 stat；`content` 模式也先 stat，避免为大文件白白读盘） */
    private sizeOf;
    /**
     * 包内元数据条目（固定相对路径 `symlinks.json` / `excluded.json`）。
     *
     * **不进 `ExportSection.files`**：`files` 的名字就是用户文件的名字，若载体也落在 `extras/` 下，
     * 顶层用户文件 `symlinks.json` 就会与它撞成同名 zip 条目（计划 §3b「同名用户文件不被遮蔽」）。
     * 它们走 `metaFiles`，由 exporter 组装成 zip 根的 `meta/extras/<name>`，不产单元、也不进导入计划。
     */
    private metaEntries;
    /** 单元清单：给超大单元挂可判定标记（RT16-6）；元数据不在 `files` 里，天然不成单元 */
    listUnits(section: ExportSection<FilesSection>): ExportUnit[];
    /** 超大单元标记（> 200 文件 或 > 50 MiB）：S8/S9 据此决定是否弹确认，本层不弹窗 */
    private markConfirm;
    /**
     * 导入侧同一道围栏（S13），并按计划 §3p.1 做**三分法**：
     *
     *  1) **结构上不可写** → `kind:'Error'`（永不写，也不占「需你决定」的名额）：
     *     路径规则命中（越界 / 非法名 / 超长 / ADS / 保留名）、内部 control-plane 前缀、
     *     敏感文件（凭据 / 密钥：任何决议都不该让它们原样落盘）、
     *     大小写撞名（`Foo.json` 与 `foo.json` 在大小写不敏感的目标机上写同一个目标）。
     *  2) **可写但危险** → `kind:'Conflict'` + `severity:'error'` + **不带** `conflict` 决议
     *     （= 缺省不写，须逐项确认后才写）：启动关键文件（`BOOT_CRITICAL_RELS`）、
     *     `.env*` / `.npmrc` / 私钥 / 可执行脚本 / `plugins/<name>/package.json`（含 `scripts`）。
     *  3) **普通条目** → 沿用基类结论（`Create` / `Skip`（内容一致）/ `Conflict`（内容不同））。
     *
     * 包内元数据（`meta/extras/symlinks.json` / `excluded.json`）**根本不在 `FilesSection.files` 里**
     * （导出侧走 `metaFiles`），所以这里不需要按名字剔除 —— 也不能剔除：顶层用户文件 `symlinks.json`
     * 是普通单元，按 basename 过滤会把它一起吞掉（计划 §3b）。这里只做纵深防御：万一归档把
     * `meta/extras/<name>` 塞进 files（旧包 / crafted 归档），按**固定路径**识别并拒绝，而不是按 basename。
     */
    analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]>;
    /**
     * 写侧（计划 §3e / §3p.1 / RT18-5）。
     *
     * 硬约束：
     *  - 只经导入写盘的单一收口 `writeImportFile(ctx, …)` 落盘（它再委托宿主门面：同目录 tmp +
     *    fsync + rename，并在写入那一刻跑 home 围栏）；
     *    绝不自己拼绝对路径、绝不自己 rename/fsync —— 否则「原子写」与「home 围栏」就出现第二份实现；
     *  - 已存在目标**缺省不覆盖**（与 `skipExisting` 同口径）；`useImported` 才写；
     *  - 危险目标（`isDangerousTarget`）覆盖已存在文件时还要**逐项 `useImported`**：
     *    全局 `replace` / `Update` 一律不算许可（`needsConfirm` 文案回给界面）；
     *  - 幂等判据是 `contentHash`（重算包内字节，不信 `contentHash` 字段的自述），**不**用 size+mtimeMs
     *    （`FileEntry` 根本不带 mtime，atomic-write 也不还原 mtime —— 用它判等就是必然误判）；
     *  - errno 逐个归一（EACCES/EPERM/EBUSY/EROFS/ENOSPC/ENAMETOOLONG/EXDEV 各有文案），未知错误
     *    **绝不**当成功；门面错误形状不统一 ⇒ 同时看 `code` 与 message 文本。
     */
    applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult>;
}
/** 单元 id 的缺省实现（导出给测试与 S4 复用；与基类 `defaultUnitId` 同一函数） */
export declare function extrasUnitId(rel: string): string;
