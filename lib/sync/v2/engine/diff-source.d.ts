/**
 * 差异源实现（Sync 2.0 · Wave 8）：本机扫描 + 远端观测 + 基线 → 六类对象差异。
 *
 * 为什么需要新的一层：`sources.ts` 只会算「本地 hash 清单 vs 远端清单」，两份清单都得别人喂；
 * 一旦没有喂清单的人，`diff` 只能报 `capability-missing`。本文件把三份数据真正接起来：
 * `scan.ts` 扫本机、通道 observer 观测远端（`providers/observe.ts` 的三态）、`baseline-store.ts`
 * 读上次一致清单，然后把「怎么比」这件事钉死在一张表里。
 *
 * 分类表（功能队长定，逐行有测试；`unknown` 是六类里唯一表示「判不了」的桶，R-04）：
 *
 * | 远端现场 | 语义 |
 * |---|---|
 * | `status:'ok'` | 两侧都有且同 hash → `both`；仅本机 → `local-only`；仅远端 → `remote-only`；<br>两侧都有但不同 → 有基线且能定侧（本地未动）→ `both`（单侧改动可收敛），否则 `conflict` |
 * | `status:'corrupt'` + `objects` 有 | `objects` 照用：仅一侧有照常报；两侧都有且不同 → `conflict`（**不**降级 `unknown`、**不**判单侧变更） |
 * | `status:'missing'` + `objects` 空 | 真空远端：本机对象全部 `local-only`（合法的首次同步） |
 * | `status:'missing'` + `objects` 非空 | 清单丢了但对象在：全部 `unknown`，一条 `local-only` 都不产 |
 * | 本机 `unreadable` 非空 | 这些路径一律 `unknown`（即使远端也有：本机读不出就说不出它一致） |
 * | `status:'corrupt'` + `objects` 空 | 远端完全无法枚举 → 本机对象全部 `unknown`（「远端没有」在这里是猜） |
 *
 * 两条与本文件外的明确边界：
 * 1. **不做安全门**：骤降 / 加密清单的拒绝在端口侧 `evaluateRemoteSafety`（`observe` 之后、
 *    `preview` 之前）。这里只在被调用时按表算，重复实现会让两处判定漂移。
 * 2. **不自己读盘/发请求**：`scanLocal` / `observeRemote` / `baseline` 全部注入，
 *    因此本文件零 node 内置依赖，也不存在绕过写门的可能（R-12 的「单一写入者」）。
 */
import type { ManifestV2, ObjectEntry, ObjectPath } from '../contracts.ts';
import type { RemoteObservation } from '../providers/observe.ts';
import type { SyncV2DiffSource } from './port.ts';
import type { SyncV2DiffEntry } from '../view-types.ts';
import type { BaselineStore } from './baseline-store.ts';
import type { LocalScanResult } from './scan.ts';
/** 差异源注入面：三份数据 + 加密位 + 骤降阈值覆盖。 */
export interface SyncV2DiffSourceDeps {
    /** 本机扫描（`createLocalScanner(...).scan()` 的产物；分区面由调用方按 group 决定）。 */
    readonly scanLocal: (groupId: string | null) => Promise<LocalScanResult>;
    /** 远端观测（通道 observer；`ok` / `corrupt` / `missing` 三态）。 */
    readonly observeRemote: (groupId: string | null) => Promise<RemoteObservation>;
    /** 该 group 是否加密通道（安全门据此判断 `sections` 能否为空）。 */
    readonly encrypted: (groupId: string | null) => boolean;
    /** 上次一致的清单（只读这一面；写基线不属差异源）。 */
    readonly baseline: Pick<BaselineStore, 'read'>;
    /** 骤降阈值覆盖；缺省留给安全门的 0.3。 */
    readonly maxDropRatio?: number;
}
/** 分类的输入（纯数据，便于逐行钉测试）。 */
export interface SyncV2DiffInputs {
    readonly local: readonly ObjectEntry[];
    readonly unreadable: readonly ObjectPath[];
    readonly remote: RemoteObservation;
    readonly baseline: ManifestV2 | null;
}
/**
 * 六类差异的**唯一实现**（表见文件头）。
 *
 * 与 `sources.ts` 的 `classifyObjectFacts` 的分工：那一份回答「五类可执行差异」（合并/同步
 * 计划用，`new` 表示首次出现），本函数回答「六类视图差异」（界面要看 `local-only` /
 * `remote-only` / `unknown` 这些桶），所以不复用 —— 同一路径在两份口径下会得到不同的类名，
 * 复用一个函数就等于某一侧说谎。
 */
export declare function classifyRemoteDiff(input: SyncV2DiffInputs): SyncV2DiffEntry[];
export declare function createSyncV2DiffSource(deps: SyncV2DiffSourceDeps): SyncV2DiffSource;
