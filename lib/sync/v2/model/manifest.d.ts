import type { ManifestV2, ObjectPath } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';
/** 墓碑三元组（与 `ManifestV2['tombstones']` 的元素同形，起别名便于签名可读）。 */
export type ManifestTombstone = ManifestV2['tombstones'][ObjectPath];
/** 墓碑表。 */
export type TombstoneMap = ManifestV2['tombstones'];
/**
 * 读取清单的墓碑水位（缺失 / 形状不合法 ⇒ 0）。
 *
 * 字段本身活在 `contracts.ts` 的 `ManifestV2.minTombstoneGeneration`（唯一出处），这里只读。
 *
 * 为什么「形状不合法也不抛」：这是消费侧读旧清单的路径，坏值不该让整轮同步炸掉；
 * 真正的拒绝发生在 `validateManifestV2`（新写入侧），读侧只把不可信值当「没淘汰过」。
 * 注意与远端守卫侧的口径区别：守卫侧要的是「未知」（`landed-baseline.ts` 的 `tombstoneFloorOf`
 * → `null`），本轮写回才用 0 —— 两者都合法，但**不能混用**（缺席当 0 会让守卫误判复活）。
 */
export declare function tombstoneWatermarkOf(manifest: ManifestV2 | null | undefined): number;
/** `corrupt` 的成因分类；进日志与 UI 诊断，不参与契约联合。 */
export type ManifestCorruptReason = 'empty' | 'encoding-invalid' | 'not-json' | 'not-object' | 'schema-mismatch' | 'version-unsupported' | 'field-invalid' | 'path-invalid' | 'generation-invalid' | 'generation-chain-broken' | 'unknown-section'
/**
 * 写侧拒绝：序列化产物超过 `SYNC_V2_MAX_OBJECT_BYTES`。
 *
 * 只可能出现在 `serializeManifestV2`/`writeManifestV2`：清单比单个对象还大，
 * 说明调用方塞进了不该进清单的东西（或对象上限被绕过），必须显式失败而不是写出去。
 */
 | 'object-too-large';
/**
 * 读取结果三态。
 *
 * `corrupt` 不是异常也不是空清单：调用方必须把它当「冲突」处理（计划 R-03），
 * 例如进 review 队列或中止本轮提交，绝不能当成「远端没有清单」而重建。
 */
export type ManifestReadResult = {
    kind: 'ok';
    manifest: ManifestV2;
} | {
    kind: 'missing';
} | {
    kind: 'corrupt';
    reason: ManifestCorruptReason;
    detail: string;
};
/** 写侧校验失败。`writeManifestV2` 在校验不通过时抛它，绝不写出半合法清单。 */
export declare class ManifestValidationError extends Error {
    readonly code: ManifestCorruptReason;
    readonly detail: string;
    constructor(code: ManifestCorruptReason, detail: string);
}
/**
 * 校验并使用一个对象路径。
 *
 * 契约要求路径**已经规范化**，所以这里不做「悄悄修好」：带前导 `/`、反斜杠、`.`/`..` 段、
 * 空段或尾部 `/` 的路径一律判非法——静默规范化会让「两个不同对象被当成同一个」。
 */
export declare function assertObjectPath(raw: unknown, where: string): ObjectPath;
/**
 * 读取 manifest v2。
 *
 * - `null` / `undefined`：调用方已确认「远端没有这个对象」⇒ `missing`。
 * - 字节：严格按 UTF-8 解码（非法序列判 `encoding-invalid`，不用替换字符蒙混过关）。
 * - 字符串：直接按文本解析。
 */
export declare function readManifestV2(source: Uint8Array | string | null | undefined): ManifestReadResult;
/**
 * 校验任意输入并返回**重建过**的 `ManifestV2`。
 *
 * 重建（而不是直接返回入参）有两个目的：丢掉未知字段，保证 `writeManifestV2` 的输出只由
 * 契约字段构成；让返回值与校验逻辑对同一份数据做同一遍判定。
 */
export declare function validateManifestV2(input: unknown): ManifestV2;
/**
 * 确定性序列化：对象键递归排序、2 空格缩进、结尾一个换行。
 *
 * 为什么不直接 `JSON.stringify(manifest, null, 2)`：`objects`/`tombstones` 的插入顺序随遍历来源
 * 变化，同一份清单会得到不同字节，进而让「内容寻址」和「本地有无改动」的比对全部失真。
 * 数组不排序（顺序是语义，例如 `capabilitiesUsed` 的声明顺序）。
 */
export declare function serializeManifestV2(manifest: ManifestV2): string;
/**
 * 序列化产物的大小上限判定。
 *
 * 单独导出是为了让测试能直接钉住「超限即拒」这条分支与 detail 的字节数格式，
 * 而不必在 CI 里真的造一份 64 MiB 的清单；`serializeManifestV2` 走的是同一个函数，
 * 不存在「测试测的是另一套逻辑」。
 */
export declare function assertSerializedSizeWithinLimit(text: string, limit?: number): void;
/**
 * 写 manifest v2：先按读侧同一套规则校验，再确定性序列化。
 * 校验失败抛 `ManifestValidationError`——不写半合法清单、不吞错误。
 */
export declare function writeManifestV2(manifest: ManifestV2): Uint8Array;
/**
 * v1 清单可核对的事实。
 *
 * v1 的 `SnapshotDirManifest` 只有 `{ id, createdAt, manifest: ManifestSummary, sectionHashes }`，
 * `ManifestSummary` 只有 `{ schemaVersion, dshVersion, platform, sectionIds, containsSecrets, ... }`：
 * **没有逐对象 hash、没有 generation、没有墓碑**。所以从 v1 清单出发能做的是「确认这是谁的清单、
 * 它声称带哪些分区」，v2 的对象清单必须由扫描阶段重新产出——本文件不伪造 `objects`/`sections.hash`。
 */
export interface LegacyManifestV1Facts {
    /** 事实来源：整个快照目录清单，还是裸的 summary。 */
    shape: 'snapshot-dir-manifest' | 'manifest-summary';
    schemaVersion: number;
    createdAt: string | null;
    deviceId: string | null;
    deviceName: string | null;
    dshVersion: string;
    platform: string;
    sectionIds: SectionId[];
    containsSecrets: boolean;
    /** 迁移必须重新扫描才能得到 v2 的 objects；这里固定写清，避免调用方以为能直接转换。 */
    requiresRescan: true;
}
export type LegacyManifestReadResult = {
    kind: 'ok';
    facts: LegacyManifestV1Facts;
} | {
    kind: 'missing';
} | {
    kind: 'corrupt';
    reason: ManifestCorruptReason;
    detail: string;
};
/**
 * 读 v1 清单（只读）。
 *
 * 接受两种形状：快照目录清单（带 `manifest` 子对象）与裸 summary。
 * 只挑出可核对字段；**不产出 `ManifestV2`**，也不存在写回 v1 的入口。
 */
export declare function readLegacyManifestV1(source: Uint8Array | string | null | undefined): LegacyManifestReadResult;
/** 三方合并墓碑时发现的冲突。 */
export interface TombstoneConflict {
    path: ObjectPath;
    /** 唯一成因：远端仍认为已删，而本地把这条墓碑撤了（或反之）——即「复活」。 */
    reason: 'resurrected';
    base: ManifestTombstone;
    local?: ManifestTombstone;
    remote?: ManifestTombstone;
}
/**
 * 两方墓碑合并（并集）。增量合并的最小单位：任何一次同步只带来"新删除了什么"，
 * 直接与本地墓碑表求并集即可，不依赖「最新的那一份快照是否携带了全量墓碑」。
 */
export declare function mergeTombstones2Way(left: TombstoneMap, right: TombstoneMap): TombstoneMap;
/**
 * 三方墓碑合并。
 *
 * 规则：
 * - 三方都没有 ⇒ 无条目。
 * - 某一方「删掉了 base 里有的墓碑」⇒ 该方在复活这个路径。若另一方仍保留墓碑，
 *   记 `resurrected` 冲突并把墓碑留在结果里（**不**悄悄复活、也**不**悄悄继续删）。
 * - **例外（BUG-04 水位）**：若「缺失」那一方的清单水位 `≥ base.generation`，
 *   说明它是按上限主动淘汰的（见 `enforceTombstoneLimit`），不是复活 ⇒ 不报冲突，
 *   直接采用另一方的墓碑。没有这条，容量淘汰会被永久误报成用户级冲突。
 * - 其余情况按两方并集 + `pickTombstone` 收敛。
 */
export declare function mergeTombstonesThreeWay(base: TombstoneMap, local: TombstoneMap, remote: TombstoneMap, options?: {
    readonly localFloor?: number;
    readonly remoteFloor?: number;
}): {
    merged: TombstoneMap;
    conflicts: TombstoneConflict[];
};
/** 墓碑软上限（计划 R-13 的 5000 条；超出必须能分代淘汰，而不是无限增长）。 */
export declare const TOMBSTONE_SOFT_LIMIT = 5000;
/** 上限溢出结果。 */
export interface TombstoneLimitResult {
    kept: TombstoneMap;
    /** 被淘汰的路径，按淘汰顺序（最旧在前）。 */
    dropped: ObjectPath[];
    /** 是否发生过溢出。调用方据此决定要不要做一次全量校准/压缩。 */
    overflow: boolean;
    /**
     * 淘汰后的墓碑水位（BUG-04）：调用方必须把它写回清单的 `minTombstoneGeneration`。
     *
     * 为什么由这个函数算而不是调用方自己算：只有这里知道「到底丢了哪几条」，
     * 让调用方按 kept 反推等于把淘汰策略复制一遍，两份口径迟早漂。
     */
    minTombstoneGeneration: number;
}
/**
 * 上限溢出策略：按 `at`（跨设备唯一可比的时序线索）+ path 排序，淘汰最旧的，保留最新 `limit` 条。
 *
 * 为什么不用 `generation` 排序：`generation` 是**各设备自己的清单代次**，两台设备之间不可比
 * （设备 A 的第 3 代可能晚于设备 B 的第 300 代）。用 `generation` 淘汰会把"最近删的"提前丢掉。
 * `generation` 只在同一路径的冲突裁决里使用（见 `pickTombstone`）与水位累计里使用。
 *
 * 水位口径：`minTombstoneGeneration = max(previousFloor, 被淘汰墓碑的最大 generation)`。
 * 取「已淘汰的最大值」而不是「保留项的最小值 − 1」：后者会把本端**从未见过**的中间代数
 * 也一并赦免，那等于对真复活失明。
 */
export declare function enforceTombstoneLimit(tombstones: TombstoneMap, limit?: number, previousFloor?: number): TombstoneLimitResult;
