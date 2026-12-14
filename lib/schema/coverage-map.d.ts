/**
 * 覆盖地图：**home 相对路径 → 分区归属**的单一事实源（2026-11-24 extras 计划 §3k.1 冻结）。
 *
 * 三件事只在这里定义，别处只消费：
 *  1) `COVERAGE_ROOTS` —— 每个分区在 home 里的根（`Record<SectionId, …>` ⇒ 新增分区不补一行即
 *     tsc 报错；这就是「每分区有映射」的编译期强制点）；
 *  2) `classifyPath()` —— 体检引擎（`src/core/coverage-audit.ts`）与缺口清单共用的归属判据：
 *     只回答「这条路径归谁 / 谁都不归 / 结构性跳过」，**不读字节、不判敏感**；
 *  3) `EXTRAS_EXCLUDED_TOP_LEVEL` / `EXTRAS_META_BASENAMES` —— extras 适配器「未归属顶层条目」
 *     的唯一排除表（由 `COVERAGE_ROOTS` 派生，新增分区自动生效）。
 *
 * 分层约束：本文件属 schema 层，**只允许** import type 与 schema 内零依赖模块（不得 import
 * `src/core/**`；`src/schema/coverage-map.test.ts` 有一条断言扫源码钉住它）。
 *
 * 为什么 `classifyPath()` 不判敏感（`skipCode: 'sensitive'` 由体检引擎自己产出）：
 * 冻结的验收要求 `.env` → `unknown` —— 敏感是**内容/策略**判定，归属是**结构**判定；
 * 两件事混在一张表里会让「谁都不归」与「归谁但内容不可外带」无法区分，缺口文案只能二选一。
 */
import type { SectionId } from './types.ts';
/** 覆盖分桶（冻结签名，见计划 §3k.1） */
export type CoverageBucket = 'covered' | 'skipped' | 'unknown' | 'dynamic';
/** 结构性跳过原因（冻结签名，见计划 §3k.1；取值只许增、不许改语义） */
export type SkipCode = 'sensitive' | 'too-large' | 'budget' | 'unreadable' | 'symlink' | 'nodeModules' | 'otherProfile' | 'cache' | 'log' | 'tmp' | 'dotGit' | 'envOverride' | 'sameContent';
/** 一条覆盖记录（冻结签名） */
export interface CoverageEntry {
    /** 相对 home 的 POSIX 路径 */
    relPath: string;
    bucket: CoverageBucket;
    /** 归属分区（`unknown` / `dynamic` 的 profile 内路径可以没有） */
    sectionId?: SectionId;
    skipCode?: SkipCode;
    sizeBytes?: number;
    mtimeMs?: number;
    /** 该路径只被本分区**部分**覆盖（如 `storages/` 里只有 workspace.json 归 workspaces） */
    coverage?: 'full' | 'partial';
    /** 只做了结构判定、没有读字节确认内容（体检从不读字节 ⇒ 恒 true） */
    contentUnverified?: boolean;
}
/**
 * 每个分区的 home 相对根。
 *
 * - `{ roots: [...] }`：静态可判的落点；目录根以 `/` 结尾（`storages/` 这类复合根直接用文件全路径）。
 * - `{ dynamic: '...' }`：落点不在 home 里或由宿主决定（凭据槽 / 系统主目录 / 插件自述白名单 /
 *   extras 的「未归属顶层」），结构扫描阶段无法静态归属。
 *
 * `Record<SectionId, …>` 是**故意**的：漏一个分区 = tsc 报错（计划 S1「每分区有映射」）。
 */
export declare const COVERAGE_ROOTS: Record<SectionId, {
    roots: string[];
    profileScoped?: boolean;
} | {
    dynamic: string;
}>;
/**
 * 非文件类分区的落点表：结构扫描拿不到「一个目录」，只能记它落在哪一载体上。
 *
 * 存在的理由：体检报告要能对每个分区回答「为什么这里没有可扫描的根」，而不是让读者以为漏扫。
 */
export declare const COVERAGE_LANDING: Record<SectionId, string>;
/**
 * 「被别的分区部分覆盖」的声明：分区自己的根之外，还有哪些分区**共享**同一片目录。
 *
 * 用途：缺口清单与体检报告要能说「这块不是我漏扫，是隔壁分区只带走了一部分」，
 * 而不是把 `storages/` 整片记成 extras 漏收或 workspaces 漏扫。
 * `Record<SectionId, …>` ⇒ 新增分区必须显式给一行（空数组也算表态）。
 */
export declare const PARTIALLY_COVERED_BY: Record<SectionId, SectionId[]>;
/**
 * 归属判定（冻结签名）。
 *
 * 判定顺序（顺序即语义，别改）：结构性跳过 → 别的 profile → 其它 profile 的 profile 内路径（dynamic）
 * → 注册表静态根（按 `SECTION_IDS` 顺序取第一个命中）→ `unknown`。
 *
 * `unknown` = 「没有任何分区声明这片路径」：可能是用户自己的文件（extras 会带走它）、也可能是
 * 某个分区**动态**收集面的一角；区分交给 extras 适配器与缺口清单，本函数不下结论。
 */
export declare function classifyPath(relPath: string, opts: {
    otherProfiles: string[];
}): {
    bucket: CoverageBucket;
    sectionId?: SectionId;
    skipCode?: SkipCode;
};
/** 某个分区是否有静态可扫描的根（体检引擎据此决定「走目录」还是「走宿主」） */
export declare function hasStaticRoots(sectionId: SectionId): boolean;
/**
 * extras 包的元数据文件名（**不是**单元，永远不进 `FilesSection.files`）。
 *
 * 载体是包内 `extras/<basename>`（见计划 D5：链接信息在包内文件，不进 manifest）。
 * 只有这一份清单：适配器、缺口清单、导入端都从这里取。
 */
export declare const EXTRAS_META_BASENAMES: readonly string[];
/**
 * extras **绝不带走**的 home 顶层条目。
 *
 * 两个来源合并：
 *  1) 其它分区静态根的第一段（`settings.yaml` / `sessions` / `storages` …）+ `profiles`
 *     —— 由 `COVERAGE_ROOTS` 派生，新增分区自动生效，不会漏一行；
 *  2) 结构性噪声目录（`node_modules` / `.git` / `cache` / `logs` / `tmp`）—— 不是用户数据。
 *
 * 注意 `storages/` 也在列表里：extras 只收「整条」未归属顶层条目，`storages/` 里已有
 * `workspace.json` 归 workspaces，按计划 D3 不把半归属目录拆给 extras（partial 记录见
 * `PARTIALLY_COVERED_BY`）。
 */
/**
 * 已被 pluginData 内置来源认领的 DSH home 顶层段（A 方案）。
 *
 * **刻意不进** EXTRAS_EXCLUDED_TOP_LEVEL：extras 要先「看见」这些条目才能报
 * adapter.extrasYielded（让位必须可见），由 adapter 的 claimedTopLevel 过滤完成。
 *
 * 与 src/core/plugin-data-registry.ts 的 claimedDshHomeTopLevels() 必须一致 ——
 * 本文件属 schema 层、不得 import core，故此处是声明式副本，一致性由
 * src/schema/coverage-map.test.ts 的对照用例钉住（不一致即红）。
 */
export declare const CLAIMED_DSH_HOME_TOP_LEVELS: readonly string[];
export declare const EXTRAS_EXCLUDED_TOP_LEVEL: readonly string[];
/**
 * 包内元数据目录（zip 根级，`meta/<sectionId>/<name>`）。
 *
 * 为什么不是 `extras/<name>`（RT20 收口后的修正，S3 回报暴露的真实冲突）：extras 的
 * 包内相对路径与 home 相对路径是 1:1 的，于是「载体」`extras/symlinks.json` 与用户 home
 * 里真的存在一个顶层 `symlinks.json` 会撞成同名 zip 条目 —— 谁覆盖谁取决于读侧去重顺序，
 * 且两个方向都错。放到 zip 根的 `meta/` 下（不是任何分区的 filePrefix），用户内容永远
 * 不会与载体同名，同时它仍在 `integrity/checksums.json` 里被逐条校验。
 *
 * 因此：`EXTRAS_META_BASENAMES` 只用于**识别包内载体**，**不**参与「顶层条目是否可收」
 * 的判定（用户的 `symlinks.json` 是普通单元，照常带走）。
 */
export declare const PACKAGE_META_PREFIX: 'meta/';
/** 判断某个 home 相对路径的**顶层条目**是否允许作为 extras 单元（大小写按调用方决定：Windows 先折叠） */
export declare function isExtrasEligibleTopLevel(topSegment: string): boolean;
