/**
 * v2 引擎五源里**本机能取到真数据**的那一部分读入器（只被 `assemble.ts` 使用）。
 *
 * 为什么需要这一层：端口（`port.ts`）与五源装配（`sources.ts`）都只认「读入器」，不认磁盘。
 * 而「哪些数据现在真能读到」是本次接线必须当场回答的问题（R-04：未知不得装成「没有」）。
 * 结论写在下面每个函数的注释里，一句话：**磁盘上确实存在的才接，取不到的留给 `capability-missing`**。
 *
 * 只读：本文件只 `readdir`/`readFile`/`loadSyncState`，不写任何文件、不碰 HOME、不发起网络请求。
 * 写路径（`versions.restore`）需要 home 根与 mutation gate，装配点拿不到 ⇒ 按 F9 由
 * `sources.ts` 如实报 `version-restore-unavailable`，而不是在这里造一个假恢复器。
 */
import type { ContentHash, ObjectPath } from '../contracts.ts';
import type { SyncV2ConflictFacts, SyncV2DeviceRecord } from './sources.ts';
/**
 * 「活跃设备」的时间窗口：**v1 没有这个口径，v2 首定**（计划 §6.4 只要求给出活跃数，
 * 没说多久算活跃）。取 7 天 = 一周内上线过就算活跃；改这一处即可整体调整，口径变更
 * 由功能队长 ratify 后写进计划，别在调用点各写一个。
 */
export declare const SYNC_V2_DEVICE_ACTIVE_WINDOW_MS: number;
/** 本机快照目录名（与 `src/index.ts` 传给 v1 的 `localSnapshotsDir` 同源）。 */
export declare const SYNC_V2_LOCAL_SNAPSHOTS_DIR = "snapshots";
export interface SyncV2LocalReaders {
    /** 设备记录：历史快照 manifest 里出现过的设备 + 本机身份。 */
    readonly readDeviceRecords: () => Promise<SyncV2DeviceRecord[]>;
    /** 活跃设备数：窗口内上线过的设备（本机恒算活跃 —— 它此刻就在跑）。 */
    readonly countActiveDevices: () => Promise<number>;
    /** 本机 deviceId（`isCurrent` 的唯一依据）；身份还没生成时返回 `undefined`。 */
    readonly currentDeviceId: () => string | undefined;
    /** `(path, hash)` 是否在本机某份可读快照里存在（只读判定，不写任何东西）。 */
    readonly resolveVersion: (path: ObjectPath, hash: ContentHash) => Promise<boolean>;
    /**
     * 本机各对象的当前 hash（**以最近一份可读快照为准**）。
     *
     * 语义边界写在实现注释里：快照之后发生的本机改动它看不到，因此**只能**用于
     * 「预览 / 计划 / 差异」，不得当作写前条件（写前条件需要实时扫描，由宿主注入）。
     * 没有任何可读快照、或快照加密/条目 hash 不可判定时抛 `current-hashes-undetermined`，
     * 绝不返回 `{}` 冒充「本机没有对象」。
     */
    readonly readCurrentHashes: () => Promise<Readonly<Record<ObjectPath, ContentHash>>>;
    /**
     * 某条路径的未裁决冲突事实。
     *
     * 三态：`null` = 确知该路径没有未裁决冲突；抛 `conflict-undetermined` = 该路径所属分区
     * 有 pendingMerge 记录、但 v1 只记到分区级（没有对象级三侧 hash），**不能**编一个空三方；
     * 其余读取错误直接上抛。
     */
    readonly readConflict: (path: ObjectPath) => Promise<SyncV2ConflictFacts | null>;
    /**
     * 从本机快照里按 `(path, hash)` 取对象字节（撤销/恢复的可执行面）。
     *
     * `null` = 所有可读快照里都没有这一版；抛 `object-bytes-undetermined` = 有快照读不出、
     * 无法下结论；抛 `object-bytes-unusable` = 快照里有这条记录但字节对不上声明的 hash
     * （加密落盘或损坏），绝不把密文/坏字节当原文交出去。
     */
    readonly readObjectBytes: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
}
export interface SyncV2LocalReadersOptions {
    /** v1/v2 共用的同步根（`syncDir`）。 */
    readonly syncDir: string;
    /** 时钟（测试注入；缺省 `Date.now`）。 */
    readonly now?: () => number;
    /** 快照根覆盖（测试用；缺省 `<syncDir>/snapshots`）。 */
    readonly snapshotsDir?: string;
}
/**
 * 本机读入器。
 *
 * 设备：`snapshots/*\/manifest.json` 的 `deviceId/deviceName/createdAt` + `sync-state.json` 的本机身份。
 * ——这是「这台机器见过的设备」，**不是全场设备名单**：远端其他机器的快照只有被这台拉下来过才会出现。
 * 这一点在报告里如实写明；等远端对象观测（WS-D/E）落地后换成远端记录。
 *
 * 版本：`readSnapshotFacts` 派生的逐文件 `contentHash` 与 `defaultHomeBaseOf` 拼出的对象路径比对。
 * 只回答「本机有没有这一版」；能不能写回去不在这里判断（写门在 sources.ts）。
 */
export declare function createSyncV2LocalReaders(options: SyncV2LocalReadersOptions): SyncV2LocalReaders;
