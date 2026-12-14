/**
 * `SectionExecutor` 的生产实现（D 类 MVP，WS-E）。
 *
 * 职责：把「一个分区 × 一个 provider」执行成一组**带条件**的对象写入。
 * 它只做四步，每步都复用既有实现，不另起第二套运行时：
 * 1. 本机清单：`createLocalScanner`（`scan.ts`，分区面由 v1 适配器给）；
 * 2. 远端现状：provider 的三态 `listDetailed`（`providers/listing.ts`），
 *    `corrupt` 一律抛错，绝不折成「空远端」（R-03）；
 * 3. 每个对象的条件断言：`ExpectedCurrent` **只取自远端真相** ——
 *    `ref.hash`（通道自带摘要）或「把远端字节读回来自己算」；
 *    绝不拿本机 before hash 当条件（那只证明本机没变，防不住远端被别人改）；
 *    远端既没摘要又读不回来 ⇒ `conflict`，禁止降级成无条件写；
 * 4. 写入：`writeGuarded`（`providers/write-guard.ts`）—— CAS 走 CAS，无 CAS 走
 *    「写前核对 + 写后复核」，并把降级如实标在返回值里（这里不吞掉 notice）。
 *
 * 失败粒度是**分区**，但失败用**返回值**表达（`status:'failed'` + `error` + `landedObjects`），
 * 不抛错：`sync-group` 按返回值记账（`54c54e54` / DD-03）。抛错会让已落地对象失去基线推进
 * 资格 —— 半写失败时整轮落地记录被当成「什么都没发生」。本轮不做删除语义与对象库/账本，
 * 也不做 mirror 特化。
 */
import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { ContentHash, DeviceId, ManifestV2, ObjectEntry, ObjectPath, SyncProvider } from '../contracts.ts';
import type { StoredConflictRecord } from '../state/conflict-store.ts';
import type { SectionExecutor } from '../coordinator/sync-group.ts';
import type { ObjectListOutcome } from '../providers/listing.ts';
import type { ScanScopeProvider } from './section-scan.ts';
/** 三态列表的结构面：六个 provider 都实现了它（契约之外的增量，不改冻结接口）。 */
export interface DetailedLister {
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
}
/**
 * 已提交远端清单的墓碑事实（BUG-04 执行侧）。
 *
 * 为什么执行器要这份东西：**远端「缺失」不等于「远端删了」**。远端对象可能因为
 * 观测窗口、GC、别人清空目录而消失；只有「已提交清单里有一条墓碑」才是删除意图的证明。
 * 没有墓碑就删本机文件 = 用一次观测事故换用户数据丢失（PROBE-10 的反向断言）。
 *
 * 形状由 `runtime.ts` 从**执行前捕获的远端清单**填（`observed.tombstones` 与
 * `tombstoneFloorOf(observed)`），执行器只消费、不自己推。
 */
export interface RemoteTombstoneFacts {
    /** 已提交远端清单的墓碑表：`path → 墓碑代次`。 */
    readonly tombstones: Readonly<Record<ObjectPath, {
        readonly generation: number;
    }>>;
    /** 墓碑保留水位；`null` = 水位未知（老清单），按「可能被截断」保守处理，绝不当成 0。 */
    readonly minTombstoneGeneration: number | null;
}
/** 单个对象是否允许跟随远端删除（`allowed=false` 时 `reason` 进冲突文案与日志）。 */
export type RemoteDeletionVerdict = {
    readonly allowed: true;
    readonly tombstoneGeneration: number;
} | {
    readonly allowed: false;
    readonly reason: 'tombstone-facts-missing' | 'tombstone-truncated' | 'tombstone-missing';
};
/**
 * 删除守卫：墓碑表 + 水位 + 祖先代次三件事全过才允许（BUG-04）。
 *
 * - `facts === undefined`：调用方没给事实 ⇒ 不能证明「远端真的删了」⇒ 拒绝；
 * - `minTombstoneGeneration !== null && baseline.generation < floor`：墓碑历史被截断，
 *   「没有这条墓碑」既可解释为「从未删过」也可解释为「墓碑被淘汰了」⇒ 拒绝，禁止静默复活；
 * - 没有该路径的墓碑 ⇒ 拒绝。
 *
 * 「本机未改」由调用方在进入本函数前用「本机哈希 === 基线哈希」判过（改了就是 delete-vs-modify）。
 */
export declare function evaluateRemoteDeletion(input: {
    readonly facts: RemoteTombstoneFacts | undefined;
    readonly path: ObjectPath;
    readonly baselineGeneration: number;
}): RemoteDeletionVerdict;
/** 一次本机分区快照：清单（hash 口径来自 `scan.ts`）+ 按对象路径取同一份字节。 */
export interface LocalSectionSnapshot {
    readonly manifest: ManifestV2;
    read(path: ObjectPath): Promise<Uint8Array>;
}
/** 本机侧端口：生产用 `makeAdapterSectionSource`，测试可直接构造。 */
export interface LocalSectionSource {
    scan(section: SectionId): Promise<LocalSectionSnapshot>;
    /**
     * 条件写入本机对象（pull / bidirectional 使用）。
     * `expectedHash`: 写前本机预期摘要（`null` = 预期不存在）；不符时必须抛 conflict 拒写。
     */
    writeObject?(section: SectionId, path: ObjectPath, body: Uint8Array, expectedHash: ContentHash | null): Promise<void>;
    /**
     * 条件删除本机对象（跟随远端删除时使用）。
     * `expectedHash`: 删前本机预期摘要；不符时必须抛 conflict 拒删。
     */
    removeObject?(section: SectionId, path: ObjectPath, expectedHash: ContentHash): Promise<void>;
}
/** 本机对象变更事件（供运行时按「先写 blob → 后 append → 最后 .done」写入撤销账本）。 */
export interface LocalObjectChangeEvent {
    readonly path: ObjectPath;
    readonly beforeBytes?: Uint8Array;
    readonly beforeHash?: ContentHash;
    readonly afterHash?: ContentHash;
    readonly source: 'remote' | 'merge' | 'delete';
    readonly encrypted: boolean;
}
export interface SectionExecutorOptions {
    readonly providers: readonly SyncProvider[];
    readonly local: LocalSectionSource;
    /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
    readonly objectsPrefix?: string;
    /**
     * 已提交远端清单的墓碑事实（BUG-04）：缺省 = 无事实 ⇒ 一律不跟随远端删除（报冲突、零删除）。
     * 由 `runtime.ts` 用「执行前捕获的远端清单」填，执行器只消费。
     */
    readonly remoteTombstones?: RemoteTombstoneFacts;
    /** 读取当前同步组的基线清单（用于三方合并判定单侧改动 / 删除 / 冲突）。 */
    readonly getBaseline?: (groupId: string) => Promise<ManifestV2 | null>;
    /** 可选：按 (path, hash) 读取祖先对象字节（双方均改时供 `mergeObject` 做内容级三方合并）。 */
    readonly readBaseBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
    /** 可选（BUG-15）：对象双端收敛后持久化共同祖先字节进 `v2/base-blobs/`。 */
    readonly onBaseBlob?: (hash: ContentHash, bytes: Uint8Array) => Promise<void>;
    /** 本机写/删发生前后的变更记录回调（写撤销账本用）。 */
    readonly onLocalChange?: (event: LocalObjectChangeEvent) => Promise<void>;
    /** 检测到对象级冲突时的持久化回调（供 `POST /sync/v2/conflict` 消费）。 */
    readonly onConflict?: (record: StoredConflictRecord) => Promise<void>;
    /** 对象收敛成功时清除旧冲突的回调。 */
    readonly onPathConverged?: (path: ObjectPath) => Promise<void>;
    /** 逐对象进度回调。`done` 含**跳过 in-sync 的对象**（否则进度到不了 100%），
     * `line` 用 `ui/import-log.ts` 的格式（`✓ path` / `– path` / `✗ path — code`），
     * 让前端零改动复用 `ImportLogPanel`。
     */
    readonly onProgress?: (event: SectionProgressEvent) => void;
    /** BUG-21：降级/告警出口（如 `writeGuarded` 无条件写降级时的 `notice`），绝不静默丢弃。 */
    readonly onNotice?: (notice: string) => void;
}
/** 一次对象级进度事件（只带可直出的元数据，不带内容）。 */
export interface SectionProgressEvent {
    readonly sectionId: SectionId;
    readonly done: number;
    readonly total: number;
    readonly line?: string;
}
/** 判定一个对象路径是否归属指定分区（恒排除远端清单 `manifest.json` 自身）。 */
export declare function pathBelongsToSection(path: ObjectPath, section: SectionId): boolean;
/**
 * 对象的**显式分区归属**（R1 冻结面：BUG-06 的消费面）。
 *
 * 今天归属只能由 `pathBelongsToSection` 从路径前缀反推，而 `pluginData` / `pluginFiles` /
 * `pluginAssets` / `extras` 四个分区的对象根是同一条 `''`，于是互相串台：只推 `extras`
 * 会把远端的 `pluginData` 对象纳入本分区，再按「本机没有 = 本机删了」把它们删掉。
 *
 * 归属的**持久化**由队列在 `ObjectEntry` 上落 `sectionId`（`model/manifest.ts`）；
 * 执行层只读这一份，读不到就返回 `null`，由调用方退回路径判定 —— 绝不靠猜。
 *
 * TODO(BUG-06)：`sectionId` 正式落到 `contracts.ts` 的 `ObjectEntry` 之后，删除本过渡类型
 * 与 `sectionIdOfEntry`，调用方直接读 `entry.sectionId`。
 */
export interface SectionTaggedObjectEntry extends ObjectEntry {
    /** 对象所属分区。缺省 = 老清单没落该字段（此时必须退回路径判定）。 */
    readonly sectionId?: SectionId;
}
/** 读对象的显式分区归属；没有就是 `null`（不是空串，也不猜）。 */
export declare function sectionIdOfEntry(entry: ObjectEntry | SectionTaggedObjectEntry): SectionId | null;
/**
 * 造一个 SectionExecutor（支持 push / pull / bidirectional）。
 *
 * 返回值只报「成功/跳过」：失败用抛错表达，让 `sync-group` 统一记账（它才是基线与部分成功的裁决者）。
 */
export declare function createSectionExecutor(options: SectionExecutorOptions): SectionExecutor;
export interface AdapterSectionSourceOptions {
    readonly adapters: readonly ConfigAdapter<unknown>[];
    readonly host: HostContext;
    /** 活取扫描作用域（与 dashboard/diff 共用 `includeItems` 白名单）。 */
    readonly scope?: ScanScopeProvider;
    /** 缺省 `local-device`（清单里的设备身份，不参与内容判定）。 */
    readonly deviceId?: DeviceId;
    readonly now?: () => number;
    /**
     * 通道加密态（BUG-12）：必须与 `SyncRunInput.encrypted` 同源。
     * 缺省 `false` 会让 `manifest.sections[id].encrypted` 说假话，撤销账本按「明文分区」记账。
     */
    readonly encrypted?: boolean;
}
export declare function applyJsonSectionPayload(adapter: ConfigAdapter<unknown>, host: HostContext, section: SectionId, body: Uint8Array, expectedHash: ContentHash | null): Promise<void>;
/** 本机落盘目标的拒绝码（与 `atomic-write` 的 `SYMLINK_REJECTED`、`IMPORT_PATH_ESCAPE` 同族不同源）。 */
export declare const LOCAL_TARGET_REJECTED_CODE: 'LOCAL_TARGET_REJECTED';
export declare function makeAdapterSectionSource(options: AdapterSectionSourceOptions): LocalSectionSource;
