/**
 * SyncV2EnginePort 的五个数据源适配（WS-A/C · Wave 4）。
 *
 * 为什么是一个「装配器」而不是一个扫描器：`port.ts:5-14` 已经把纪律写死 ——
 * 端口不扫描、不合并、不算差异；数据源是**注入**的，缺哪个就报 `capability-missing`。
 * 本文件因此只做三件事，一件事都不多做：
 *
 * 1. **装配**：把调用方注入的「能力读入器」拼成冻结接口要求的五个源对象
 *    （`SyncV2DiffSource` / `SyncV2DeviceSource` / `SyncV2ConflictSource` /
 *    `SyncV2VersionSource` / `SyncV2UndoSource`）；
 * 2. **判定**：只做那些必须只有一份实现的**纯分类**（文件级差异五分类、undo 台账 → 可执行
 *    `UndoPlan` 的投影）。这类判定若散在路由/UI 里就会长出第二份口径；
 * 3. **诚实**：读入器缺失 ⇒ **不产出该源**（端口据此报 `capability-missing`、端点回
 *    `state-unreadable`），绝不产出一个「可用但恒空」的对象；读入器给出不可判定的数据 ⇒
 *    抛带码的错误并**点名路径**，绝不把「不知道」并进「没差异」（R-04 同族）。
 *
 * 不新增任何写路径：本文件不 import 任何 fs / 通道模块，全部 IO 由读入器承担；
 * 唯一会被写动作穿过的 `versions.restore` 必须经注入的 `withMutationGate`（与路由同一道门），
 * 拿不到门就**不产出 versions 源**——宁可少一个能力，也不开一条没门的写路径。
 *
 * i18n：本文件所有字面量都是 ASCII 机器码/机器碎片；面向用户的文案由 `src/ui/sync-v2/`
 * 字典按码映射（口径见 `src/routes/sync-v2.ts` 的 detail 约定）。
 */
import type { ChangeRecord, ContentHash, DeviceId, ManifestV2, ObjectEntry, ObjectPath, UndoPlan } from '../contracts.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import type { SyncV2ConflictSide, SyncV2ConflictTriple, SyncV2Device, SyncV2DiffEntry, SyncV2RestoreResult } from '../view-types.ts';
import type { SyncV2ConflictSource, SyncV2DeviceSource, SyncV2DiffSource, SyncV2UndoSource, SyncV2VersionSource } from './port.ts';
/** 本层失败码（ASCII）。端口会把它翻成 `diff-source-failed` 等结构原因。 */
export type SyncV2SourceErrorCode = 'diff-undetermined' | 'diff-duplicate-path' | 'device-record-invalid' | 'conflict-record-invalid' | 'conflict-undetermined' | 'credential-missing' | 'provider-unavailable' | 'remote-observe-failed' | 'restore-write-failed' | 'restore-verify-failed' | 'current-hashes-undetermined' | 'object-bytes-undetermined' | 'object-bytes-unusable' | 'version-record-invalid' | 'version-precondition-failed' | 'version-restore-unavailable' | 'undo-ledger-invalid';
/** 适配层的显式失败：带码 + ASCII 细节，调用方不必解析 message。 */
export declare class SyncV2SourceError extends Error {
    readonly code: SyncV2SourceErrorCode;
    constructor(code: SyncV2SourceErrorCode, detail: string);
}
/** 上次双方一致的对象清单 + 本机当前对象清单（一次读入，避免两份观测不同步）。 */
export interface SyncV2BaselineFacts {
    /** 上次一致的清单；首次同步 / 从未建基线为 `null`（**不是**空清单）。 */
    readonly baseline: ManifestV2 | null;
    /** 本机当前对象（由适配器层扫描/导出，本文件不自己扫）。 */
    readonly local: readonly ObjectEntry[];
}
/** 远端观测三态 + 是否加密（`RemoteObservation` 由通道层给出，含 `corrupt`）。 */
export interface SyncV2RemoteFacts {
    readonly remote: RemoteObservation;
    readonly encrypted: boolean;
    /** 骤降阈值覆盖；缺省留给 `safety-gate` 的 0.3，本文件不另立一套。 */
    readonly maxDropRatio?: number;
}
/** 一台设备的原始记录：缺字段就是缺字段，不许在这里补默认值。 */
export interface SyncV2DeviceRecord {
    readonly deviceId: DeviceId;
    /** 空串 / 缺失 = 该设备没报名字（UI 用 `deviceId` 兜底并标 `nameMissing`）。 */
    readonly deviceName?: string | null;
    /** `null` / 缺失 = 不知道上次在线时间（**不是** epoch，也不是「刚见过」）。 */
    readonly lastSeenAt?: string | null;
}
/** 待裁决冲突的原始事实（`pendingMerge` 分区 + `reviewQueue` 条目合流的产物）。 */
export interface SyncV2ConflictFacts {
    readonly path: ObjectPath;
    readonly reason: SyncV2ConflictTriple['reason'];
    readonly ancestor: SyncV2ConflictSide;
    readonly local: SyncV2ConflictSide;
    readonly remote: SyncV2ConflictSide;
}
/**
 * 装配输入。
 *
 * 每个读入器都可缺省；缺省的后果是**对应的源整个不出现**（端口报 `capability-missing`），
 * 而不是出现一个恒空的源。这条是本文件最重要的一条契约，改它等于把「假就绪」放回来。
 */
export interface SyncV2SourcesInput {
    /**
     * 差异源直接注入（Wave 8 起）：给了就以它为准，不再走本文件的 `readBaseline`/`observeRemote` 组合。
     *
     * 为什么不合并成一种写法：`diff-source.ts` 才是「本机扫描 + 远端观测 + 基线」的真正接线点
     * （它自己缓存同一 group 的观测、自己产 `unknown`）；本文件只保留一条更窄的旧通道，
     * 供只有两份清单的调用方使用。两条并存时**注入的那条赢**，绝不各算一半。
     */
    readonly diffSource?: SyncV2DiffSource;
    /** 差异源必需：基线 + 本机对象清单。 */
    readonly readBaseline?: () => Promise<SyncV2BaselineFacts>;
    /** 差异源必需：远端观测（三态）+ 是否加密。 */
    readonly observeRemote?: (groupId: string | null) => Promise<SyncV2RemoteFacts>;
    /** 设备源必需：设备记录（远端 manifest 的 device 记录 + 本机身份）。 */
    readonly readDeviceRecords?: () => Promise<readonly SyncV2DeviceRecord[]>;
    /** 设备源必需：活跃设备数（活跃窗口/心跳协议属于读入器，本文件不猜阈值）。 */
    readonly countActiveDevices?: () => Promise<number>;
    /**
     * 本机身份（`isCurrent` 的唯一依据）；缺省 = 没有一台能标成当前设备。
     *
     * 允许惰性取值（`() => string | undefined`）：装配点是**同步**函数，而身份存在
     * `sync-state.json` 里要异步读盘。给一个同步常量会在装配期拿不到值、把所有设备标成
     * 「不是本机」——那是伪造结论。取到值时返回 id，取不到（旧档案没生成过身份）返回 `undefined`。
     */
    readonly localDeviceId?: string | (() => string | undefined);
    /** 冲突源必需：按对象路径取待裁决事实；无该路径的未裁决冲突即返回 `null`。 */
    readonly readConflict?: (path: ObjectPath) => Promise<SyncV2ConflictFacts | null>;
    /** 版本源必需：`(path, hash)` 是否是本机可恢复的一版（只读）。 */
    readonly resolveVersion?: (path: ObjectPath, hash: ContentHash) => Promise<boolean>;
    /** 版本源必需：恢复某一版（**写路径**，必须经 `withMutationGate`）。 */
    readonly restoreVersion?: (path: ObjectPath, hash: ContentHash) => Promise<SyncV2RestoreResult>;
    /** 版本源/撤销源写路径的门；与路由 `withMutationGate` 同一道。 */
    readonly withMutationGate?: <T>(operation: string, run: () => Promise<T>) => Promise<T>;
    /** 撤销源必需：该 tx 触及的变更记录（`ChangeRecord` 账本）。 */
    readonly readChangeRecords?: (txId: string) => Promise<readonly ChangeRecord[]>;
    /** 撤销源必需：当前各对象 hash（缺 = 该对象不存在）。 */
    readonly readCurrentHashes?: () => Promise<Readonly<Record<ObjectPath, ContentHash>>>;
    /** 撤销源必需：读某版内容字节（`UndoPlan.restores[].bytes` 的可执行面）。 */
    readonly readObjectBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
}
/** 装配产物：每个键存在与否就是「这个能力到底有没有」。 */
export interface SyncV2SourceBundle {
    readonly diff?: SyncV2DiffSource;
    readonly devices?: SyncV2DeviceSource;
    readonly conflicts?: SyncV2ConflictSource;
    readonly versions?: SyncV2VersionSourceWithPrecondition;
    readonly undo?: SyncV2UndoSource;
}
/**
 * 一条对象的分类依据。三个 hash 都为 `undefined` 表示「这一侧没有该对象」——
 * 与「读不到」不是同一件事：读不到在进入本函数之前就必须已经被判成 undetermined。
 */
export interface SyncV2ObjectFacts {
    readonly path: ObjectPath;
    readonly localHash?: ContentHash;
    readonly remoteHash?: ContentHash;
    readonly baselineHash?: ContentHash;
}
/**
 * 五分类的**唯一实现**（计划 §10 A7 只给了名字，语义在这里定死并接受测试钉住）。
 *
 * | 本机 | 远端 | 判定 |
 * |---|---|---|
 * | 有=同 | 有=同 | 基线无 → `new`（这一版是新增且已一致）；基线有 → `both` |
 * | 有≠ | 有≠ | 一方等于基线（单侧改动，可收敛）→ `both`；否则 → `conflict` |
 * | 有 | 无 | 基线无 → `new`（本机新增）；等于基线 → `local-only`（远端删了）；否则 `conflict`（删改相撞） |
 * | 无 | 有 | 对称：`new` / `remote-only` / `conflict` |
 * | 无 | 无 | 两侧都没有 → **不出条目**（基线有也意味着双方都删了，没有可执行差异）|
 *
 * 为什么 `both` 敢包含「不同」：五类里没有「单侧改动」这一格，而把它算进 `conflict`
 * 会让仪表盘的冲突数虚高（每个远端更新都变成冲突）。`both` = 「两侧都持有、且不是真冲突」，
 * 真正的双方改写才是 `conflict`。
 */
export declare function classifyObjectFacts(facts: SyncV2ObjectFacts): SyncV2DiffEntry['class'] | null;
/**
 * 三方对象事实 → 差异条目（按 path 升序，path 唯一 —— UI 侧对重复 path 直接抛）。
 *
 * 未知（R-04）：`local` / `remote` / `baseline` 中任何一侧无法给出「有或没有 + hash」时，
 * 该路径必须被**点名**抛错，绝不当成 `both` 或干脆不出现。冻结契约里没有 `unknown` 这一格，
 * 所以「单列」只能落在错误明细里 —— 这是契约能表达的诚实上限。
 */
export declare function computeDiffEntries(input: {
    readonly local: readonly ObjectEntry[];
    readonly remote: readonly ObjectEntry[];
    readonly baseline: readonly ObjectEntry[] | null;
}): SyncV2DiffEntry[];
/** 撤销一条路径时的判定。 */
export type UndoPathDecision = {
    readonly kind: 'restore';
    readonly path: ObjectPath;
    readonly expectedCurrentHash: ContentHash;
    readonly targetHash: ContentHash;
}
/** 重建一个被该 tx 删除的对象：契约里用 `expectedCurrentHash: null`（if-none-exists）表达。 */
 | {
    readonly kind: 'recreate';
    readonly path: ObjectPath;
    readonly targetHash: ContentHash;
} | {
    readonly kind: 'delete';
    readonly path: ObjectPath;
    readonly expectedCurrentHash: ContentHash;
} | {
    readonly kind: 'skip';
    readonly path: ObjectPath;
    readonly reason: 'moved-on' | 'missing' | 'not-recreatable';
};
/**
 * 单路径撤销判定（纯函数，无 IO）。
 *
 * 硬规则（契约 `UndoPlan` 注释）：当前 hash 必须仍等于该 tx 的 `afterHash`，否则不撤销。
 * 删除型事务（只有 `beforeHash`）走 `recreate`：写前条件写作 `expectedCurrentHash: null`，
 * 即「要求该路径当前不存在」—— 该位置已经又长出别的内容时不覆盖，进 `moved-on`（F2）。
 */
export declare function decideUndoPath(path: ObjectPath, facts: {
    readonly before?: ContentHash;
    readonly after?: ContentHash;
}, currentHash: ContentHash | undefined): UndoPathDecision;
/**
 * 账本 + 当前 hash + 内容读入器 → `UndoPlan`。
 *
 * `restores[].bytes` 缺失 = 内容已不在本地（例如被 GC），该路径进 `skipped`：
 * 给一个没有字节的 restore 是假的可执行面，界面上的「撤销」会变成静默失败。
 * 原因按语义分开：普通回滚缺字节 = `missing`（目标内容不在本地）；重建缺字节 = `not-recreatable`
 * （这一版本身没了，撤不了 —— 不是「文件丢了」）。
 */
export declare function buildUndoPlan(input: {
    readonly txId: string;
    readonly records: readonly ChangeRecord[];
    readonly currentHashes: Readonly<Record<ObjectPath, ContentHash>>;
    readonly readObjectBytes: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
}): Promise<UndoPlan | null>;
/** 原始设备记录 → 视图设备（保留「不知道」：名字空就是空，时间 null 就是 null）。 */
export declare function projectDeviceRecords(records: readonly SyncV2DeviceRecord[], localDeviceId: string | undefined): SyncV2Device[];
/**
 * 装配五个源。
 *
 * 每个源的产出条件写在 build* 函数的守卫里：读入器不齐 ⇒ 返回 `undefined` ⇒ 端口
 * `requireSource` 抛 `capability-missing`。这正是「缺源如实报缺」，不是「假装可用」。
 */
export declare function createSyncV2Sources(input: SyncV2SourcesInput): SyncV2SourceBundle;
/**
 * 版本源 + 撤销写前条件（F1）。
 *
 * 端口 `SyncV2VersionSource.restore(path, hash)` 是冻结的两参签名；第三参是**可选扩展**，
 * 因此本类型仍可赋给端口（多一个可选参数不影响可赋值性），而撤销执行器能带着条件调用。
 */
export type SyncV2VersionSourceWithPrecondition = Omit<SyncV2VersionSource, 'restore'> & {
    restore(path: ObjectPath, hash: ContentHash, expected?: {
        readonly current: ContentHash | null;
    }): Promise<SyncV2RestoreResult>;
};
