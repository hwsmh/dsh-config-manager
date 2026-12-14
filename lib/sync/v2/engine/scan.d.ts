import type { DeviceId, ManifestV2, ObjectPath } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';
/** 扫描器错误码（ASCII，供上层映射人话）。 */
export type LocalScanErrorCode = 'section-unsupported' | 'home-base-unknown' | 'listing-failed' | 'object-path-invalid' | 'duplicate-object-path' | 'manifest-invalid';
export declare class LocalScanError extends Error {
    readonly code: LocalScanErrorCode;
    constructor(code: LocalScanErrorCode, detail: string);
}
/**
 * 一个分区的「表面」：列相对路径 + 读某条相对路径的字节。
 *
 * 实现方必须是 v1 适配器那条面（复用 `listRelPaths()` 的收窄规则），不是另写一套 `readdir`：
 * 收窄规则一旦复制就会漂移，而漂移的后果是「按另一条路径算 hash」，等于把本机内容描述错。
 */
export interface LocalScanSectionSurface {
    readonly section: SectionId;
    /** 该分区落盘字节是否已加密（sessions/attachments → blob）。true 时 `readBytes` 给密文。 */
    readonly encrypted: boolean;
    /** 相对路径清单（POSIX 分隔符，相对 home 基准目录）。 */
    listRelPaths(): Promise<readonly string[]>;
    /** 读一条相对路径的落盘字节；不存在时抛 `code === 'ENOENT'` 的错误。 */
    readBytes(relativePath: string): Promise<Uint8Array>;
}
export interface LocalScanDeps {
    /** v2 清单必填字段：这三个身份不来自本机内容，只能由装配点给。 */
    readonly groupId: string;
    readonly providerId: string;
    readonly generation?: number;
    readonly parentGeneration?: number | null;
    /** 分区 → 面。返回 `undefined` = 该分区在 v2 里没有对象形态（JSON 分区）。 */
    readonly surfaceOf: (section: SectionId) => LocalScanSectionSurface | undefined;
    /**
     * 分区 → home 相对基准目录（三态，缺省 `resolveHomeBase`）。
     * 缺省实现直接读 `src/core/backup.ts` 的 `FILE_BASES`（单一事实源），本模块不复制那张表。
     */
    readonly homeBaseOf?: (section: SectionId) => string | null | undefined;
    /** 时间源（测试注入固定值；缺省取当前时刻的 ISO-8601）。 */
    readonly now?: () => string;
}
export interface LocalScanOptions {
    readonly deviceId: DeviceId;
    readonly sections: readonly SectionId[];
}
export interface LocalScanResult {
    readonly manifest: ManifestV2;
    /** 清单里写得到、却读不出明文的路径（存在但读不出）；不参与「零对象」判定，但必须外露。 */
    readonly unreadable: readonly ObjectPath[];
    /** 只给日志 / UI，不参与任何判定。 */
    readonly stats: {
        readonly objects: number;
        readonly bytes: number;
    };
}
export interface LocalScanner {
    scan(options: LocalScanOptions): Promise<LocalScanResult>;
}
/**
 * 造一个扫描器。`scan()` 每次独立执行、不缓存任何东西：清单要描述「此刻的本机树」，
 * 缓存会让两次扫描之间的差异被吞掉（diff 的依据就是它）。
 */
export declare function createLocalScanner(deps: LocalScanDeps): LocalScanner;
