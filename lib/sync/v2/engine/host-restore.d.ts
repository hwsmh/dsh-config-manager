import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { ContentHash, ObjectPath } from '../contracts.ts';
import type { SyncV2RestoreResult } from '../view-types.ts';
import type { HostCredentialPort } from './host-diff.ts';
/** 只依赖 `host.fs` 的这四个方法（home-relative）；其余字段不碰。 */
export interface HostRestoreFs {
    readFile(relPath: string): Promise<Uint8Array>;
    writeFile(relPath: string, data: Uint8Array): Promise<void>;
    remove(relPath: string): Promise<void>;
    exists(relPath: string): Promise<boolean>;
}
export interface HostRestoreOptions {
    readonly fs: HostRestoreFs;
    /**
     * BUG-17：按对象路径取「该对象所属分区自己的门面」。
     *
     * `pluginData` / `pluginAssets` 的根是**系统 home**（`sectionFileRoot() === 'osHome'`），
     * 其余分区是 `$DSH_HOME`。只拿一个 `fs` 去恢复，会把 osHome 分区的对象写进 `$DSH_HOME`
     * ——看起来成功、实际写错位置（审计 BUG-17 的形态）。根选择只走 `core/backup.ts` 的
     * `sectionFileRoot` / `fsForSection`：调用方知道分区，就按分区注入这里。
     *
     * 缺省 = 旧行为（一律用 `fs`），保持既有调用方不变；**新增调用方必须注入**。
     */
    readonly fsForPath?: (path: ObjectPath) => HostRestoreFs;
    /** `$DSH_HOME` 绝对路径（`makeRestoreExecutor` 的 `absPath` 与 profile 目录推导用）。 */
    readonly homeDir: string;
    readonly profile: string;
    /** 同步根：优先从 `<syncDir>/snapshots/*` 与 ledger 对象库取字节；事务目录落 `<syncDir>/v2/restore-tx/`。 */
    readonly syncDir: string;
    readonly now?: () => number;
    /** 可选：注入后支持 JSON 分区对象（如 `settings.json`）结构化恢复。 */
    readonly adapters?: readonly ConfigAdapter<unknown>[];
    /** 可选：配合 `adapters` 执行 JSON 分区导出与写回。 */
    readonly host?: HostContext;
    /** 可选：注入后支持远端 `provider.read` 作为本机快照与 ledger 之后的第二字节来源。 */
    readonly credentials?: HostCredentialPort;
    readonly gitWorkdir?: string;
    /** 测试/自定义注入：远端对象字节读取器（优先级高于基于 credentials 的默认远端读源）。 */
    readonly readRemoteObjectBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
}
export interface HostRestore {
    restoreVersion(path: ObjectPath, hash: ContentHash): Promise<SyncV2RestoreResult>;
    /** 精确撤销删除：校验本机当前字节精确匹配 `expectedHash`，留存安全副本后删除。 */
    removeLocalObject(path: ObjectPath, expectedHash: ContentHash): Promise<void>;
    /**
     * 直通门：锁已由路由层持有（见文件头）。保留这个成员是为了满足
     * `SyncV2SourcesInput.withMutationGate` 的注入要求，**不会**再 acquire。
     */
    withMutationGate: <T>(operation: string, run: () => Promise<T>) => Promise<T>;
}
/**
 * 构造 host 恢复执行器。依赖收窄到 `fs` 四个方法 + 三个路径字段，不 import
 * `ConfigManagerHostContext`；`makeRestoreExecutor` 需要的其余宿主字段在 fileRestore 分支
 * 不会被执行到（只走 exists/savePreRestore/writeHome）。
 */
export declare function makeHostRestoreVersion(options: HostRestoreOptions): HostRestore;
/** 测试用：把一段字节写成某个 home-relative 路径（仅便利函数，不参与生产）。 */
export declare function writeHomeFileForTest(homeDir: string, relPath: string, bytes: Uint8Array): Promise<void>;
/** 测试用：读回 home-relative 文件（不存在返回 null）。 */
export declare function readHomeFileForTest(homeDir: string, relPath: string): Promise<Uint8Array | null>;
/** 测试用：mkdtemp 包装（保持 node:os 依赖只在本文件）。 */
export declare function makeTempDirForTest(prefix: string): Promise<string>;
