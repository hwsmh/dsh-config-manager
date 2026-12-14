/**
 * 用 v1 适配器面构造 `scanLocal`（WS-H）：把「本机有哪些文件、每个文件多少字节」交给 `scan.ts`，
 * 不另写 walker。
 *
 * 为什么必须走 `adapter.export(host, …)`：文件类分区的收集面（收窄规则、跳过项、sessions 布局）
 * 只有适配器知道；在引擎层复制一份 `readdir` 就等于第二套口径，hash 一旦与适配器不同，diff 会
 * 把「本机没变」算成变更。
 *
 * 依赖面（有意收窄，便于测试造桩）：只依赖 `host` 原样透传给 `adapter.export`（适配器自己决定
 * 用其中哪些字段）与 `adapters` 的 `id`/`export`。本函数不读凭据、不读 `sync-*.json`、不写盘。
 * `groupId` 在 v2 尚无注册表，按「单通道」语义忽略（`null` = 当前通道）；group→分区的映射等
 * 同步组落地后再补。
 */
import type { ConfigAdapter, ExportSection, HostContext } from '../../../core/types.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { LocalScanResult, LocalScanSectionSurface } from './scan.ts';
/**
 * pluginData 分区字节上限与超限错误（实现与取值理由见 `../plugin-data-limit.ts`）。
 * 这里只转出：v2 扫描与 v1 `section-export.ts` 必须用**同一条**判据。
 */
export { PLUGIN_DATA_SYNC_MAX_BYTES, PLUGIN_DATA_TOO_LARGE_CODE, PluginDataSectionTooLargeError, } from '../../plugin-data-limit.ts';
export interface SectionScanHost {
    /** 原样透传给 `adapter.export`；适配器只用到它自己的那几个字段。 */
    readonly host: HostContext;
    /** 缺省 `local-device`（diff 只用清单里的 objects，不比较设备身份）。 */
    readonly deviceId?: string;
    readonly now?: () => number;
}
/**
 * 本次扫描允许的分区面（活取）。
 *
 * 为什么是 provider 而不是值：组合根只构造一次，而用户会改勾选 —— 传值等于把用户改动冻结在
 * 启动那一刻（C6 同款竞态）。provider 在每次 scan 开头求值。
 */
export interface ScanScope {
    /** 允许进载荷的分区；缺省 = 传进来的全部适配器（改造前行为）。 */
    readonly sections?: readonly SectionId[];
    /** 分区级白名单（`pluginData:<relPath>` 区域清单）。 */
    readonly includeItems?: Partial<Record<SectionId, string[]>>;
    /** 被挡下的分区与原因码（只作报告用，扫描器不据此改行为）。 */
    readonly excluded?: readonly {
        readonly section: SectionId;
        readonly reason: string;
    }[];
}
export type ScanScopeProvider = () => ScanScope | Promise<ScanScope>;
export interface SectionScanOptions extends SectionScanHost {
    readonly adapters: readonly ConfigAdapter<unknown>[];
    /** 作用域 provider（缺省 = 全部适配器全量，逐字等于改造前）。 */
    readonly scope?: ScanScopeProvider;
    /**
     * 分区级白名单（当前只有 pluginData 会用到：`pluginData:<relPath>` 区域清单）。
     * 缺省 = 不传 `includeItems`（= 改造前的收集面逐字节不变）。
     */
    readonly includeItems?: Partial<Record<SectionId, string[]>>;
    /** pluginData 分区字节上限；缺省 {@link PLUGIN_DATA_SYNC_MAX_BYTES}（测试用来压低阈值）。 */
    readonly pluginDataMaxBytes?: number;
    /**
     * 本次同步通道是否加密（`SyncRunInput.encrypted` 原样透传，BUG-12）。
     *
     * 为什么必须透传：分区面交出的字节就是**落盘字节**，加密通道下它是密文；面上一律写死
     * `encrypted: false` 会让 `manifest.sections[id].encrypted` 说假话，撤销账本就按「这是明文」
     * 把解密后的明文字节写进 `v2/ledger/blobs/`（R-02 安全门因此恒不触发）。
     *
     * 缺省 `false` = 改造前行为（未加密通道）。
     */
    readonly encrypted?: boolean;
}
/**
 * v2 对象级同步的分区基准目录：
 * - 文件类分区：沿用 `FILE_BASES`（`resolveHomeBase`）；
 * - JSON 分区：返回 `''`，对象路径由 `SECTION_JSON_PATHS`（如 `config/settings.json`）给出；
 * - 无载体分区（`secrets`）：返回 `undefined`，扫描器照旧拒绝。
 */
export declare function resolveSyncV2ObjectBase(section: SectionId): string | null | undefined;
/**
 * 把 JSON 分区数据编成确定性 UTF-8 字节（2 空格缩进 + 尾换行，便于字段级与行级合并）。
 *
 * 这里同时是 **v2 身份字节**的唯一出口：导出载荷、执行器写前复核（`applyJsonSectionPayload`）、
 * 恢复 side 的 noop 判定（`host-restore`）都走它。三处必须同域，否则「本机当前 hash」与
 * 「远端对象 hash」永远不相等，落地判定就失效 —— 因此易变字段剥离必须落在这一层（BUG-16）。
 */
export declare function canonicalJsonBytes(value: unknown): Uint8Array;
/** 从一次 `adapter.export()` 提取该分区的全部 v2 对象（文件类 + JSON 类统一口径）。 */
export declare function extractSectionObjects(sectionId: SectionId, exported: ExportSection<unknown>): Map<string, Uint8Array>;
export interface SectionSurfaceOptions {
    readonly adapters: readonly ConfigAdapter<unknown>[];
    readonly host: HostContext;
    /** 活取作用域（提供 `includeItems` 白名单，与 `makeSectionScanLocal` 同口径）。 */
    readonly scope?: ScanScopeProvider;
    /** 同 {@link SectionScanOptions.includeItems}。 */
    readonly includeItems?: Partial<Record<SectionId, string[]>>;
    /** 同 {@link SectionScanOptions.pluginDataMaxBytes}。 */
    readonly pluginDataMaxBytes?: number;
    /** 同 {@link SectionScanOptions.encrypted}（执行器侧必须与扫描侧同域，否则两边对同一分区说法不一致）。 */
    readonly encrypted?: boolean;
}
/**
 * 分区 → 面（每次调用按需新建一次 export，绝不跨轮永久缓存）。
 *
 * 与 `makeSectionScanLocal` 的区别：那个是「一次拿全部分区的清单」，本函数是
 * 「按分区取面」，给执行器（`executor.ts`）用 —— 它一次只处理一个分区，
 * 没必要为写一个分区把整棵 home export 一遍。两者共用同一条适配器口径（`adapter.export`），
 * 不复制收窄规则：复制就会漂移，漂移的后果是「hash 按另一条路径算」。
 *
 * 为什么不能跨调用缓存：同一轮 `pull` 写盘后 `computeNextBaseline` 会立刻再调 `scan()`，
 * 且常驻进程里用户会改配置 —— 永久缓存会让基线写回旧字节、后续同步失明（P0-03）。
 * 单次 `scan()` 内部的 `listRelPaths` 与 `readBytes` 共用同一份 `files` Promise，保证同次扫描字节一致。
 */
export declare function makeSectionSurfaceOf(options: SectionSurfaceOptions): (section: SectionId) => LocalScanSectionSurface | undefined;
/**
 * 构造 `ScanLocal`：返回 `(groupId) => Promise<LocalScanResult>`。
 *
 * 每次调用都重新 export（同步前必须看到最新字节；缓存只能在单次 scan 内）。
 */
export declare function makeSectionScanLocal(options: SectionScanOptions): (groupId: string | null) => Promise<LocalScanResult>;
