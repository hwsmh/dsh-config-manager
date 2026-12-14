import type { PluginDataDeclaredWarning, PluginDataDroppedArea, PluginDataSource } from './plugin-data-registry.ts';
import type { HostContext } from './types.ts';
/** 单次扫描最多读取多少个已安装插件的 manifest（防御性上限：profile 依赖数量异常时不无限读） */
export declare const MAX_DECLARED_PACKAGES = 300;
/**
 * 解析声明时用的 profile 目录名。
 *
 * 与 DSH 的 profile 解析同口径：空 / undefined = \`web\`（与改造前的私有实现一致）。
 */
export declare function declaredProfileName(profile: string | undefined): string;
/**
 * 读 profile 相对路径的最小端口：GUI 传 `ctx.fs.readFile`，离线 CLI 传 `node:fs/promises`。
 *
 * 为什么抽出这一层：CLI 的硬约束是**绝不 import DSH 门面**，但「哪些插件声明了哪些数据目录」
 * 这件事只能有一份实现（同一事实一处实现）。把读取收窄成一个函数，两边共用同一套扫描逻辑，
 * 就不用为了离线再抄一份区域表（抄一份必然与注册表漂移）。
 */
export type DeclaredReadPort = (relPath: string) => Promise<Uint8Array>;
/** 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。 */
/**
 * 读本 profile 的 `dependencies` 键（C 的包白名单）。
 *
 * 与 `scanDeclaredDataSources` 同一份读取口径：只读本 profile 装的 manifest、读不到就是空；
 * 上限与声明扫描同一个 `maxPackages`（异常 manifest 不放大读取成本）。
 */
export declare function readProfileDependencies(ctx: HostContext, maxPackages?: number): Promise<string[]>;
/** 读本 profile 的 `dependencies` 键并返回是否超限截断（AUD-15：绝不静默截断）。 */
export declare function readProfileDependenciesDetailed(ctx: HostContext, maxPackages?: number): Promise<{
    readonly deps: string[];
    readonly truncated: number;
}>;
/** 端口版：`readProfileDependenciesDetailed` 的唯一实现（GUI 与离线 CLI 共用）。 */
export declare function readProfileDependenciesVia(read: DeclaredReadPort, profile: string | undefined, maxPackages?: number): Promise<{
    readonly deps: string[];
    readonly truncated: number;
}>;
/** 一条被忽略的区域声明：包名 + 声明的原始 path + 机器原因码 */
export interface DeclaredDrop {
    readonly packageName: string;
    readonly path: string;
    readonly reason: PluginDataDroppedArea['reason'];
}
/** 一条「写了但不生效」的单项：包名 + 所在区域 relPath + 字段 + 原值 */
export interface DeclaredPatternWarning {
    readonly packageName: string;
    readonly path: string;
    readonly field: PluginDataDeclaredWarning['field'];
    readonly value: string;
}
/** 扫描结果：可用来源 + 被忽略的逐区域明细 + 不生效的单项（调用方负责把它们变成告警文案） */
export interface DeclaredScanResult {
    readonly sources: PluginDataSource[];
    readonly dropped: DeclaredDrop[];
    /** 区域仍然有效、只是其中某个 `include` / `exclude` / `env` 项不生效 */
    readonly warnings: DeclaredPatternWarning[];
    /** 解析阶段超过上限被截断的告警条数（绝不静默截断） */
    readonly warningsOverflow: number;
    /** P2-11：因单包/全局区域上限而被截断的声明区域数 */
    readonly areasTruncated: number;
    /** P1-6：逐包截断明细（按 packageName 字典序确定性产出） */
    readonly truncatedPackages: readonly {
        readonly packageName: string;
        readonly truncated: number;
    }[];
    /** AUD-15：因超过 MAX_DECLARED_PACKAGES 上限而未扫描的依赖包数量 */
    readonly packagesTruncated: number;
}
/**
 * 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。
 *
 * **逐区域**：某条区域写坏了只丢那一条，同一声明的其它区域照常返回，坏的那条进 dropped
 * 让调用方点名（旧实现走 parseDeclaredDataDirs，一条坏声明作废整个插件的数据 —— 审计 A4）。
 */
export declare function scanDeclaredDataSources(ctx: HostContext, maxPackages?: number): Promise<DeclaredScanResult>;
/** 端口版：`scanDeclaredDataSources` 的唯一实现（GUI 与离线 CLI 共用同一套扫描语义）。 */
export declare function scanDeclaredDataSourcesVia(read: DeclaredReadPort, profile: string | undefined, maxPackages?: number): Promise<DeclaredScanResult>;
