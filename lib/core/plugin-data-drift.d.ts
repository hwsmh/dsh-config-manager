/**
 * 插件自述数据目录的**漂移记账**（`dsh.dataDirs` 从「一次性声明」变成「可核对的历史」）。
 *
 * 为什么需要它：插件升级后声明的目录可能改名 / 删除 / 新增。旧目录里的数据仍然躺在用户
 * 主目录下，却不再被任何来源认领 —— 既不会进备份，也不会出现在任何清单里。没有历史可比时，
 * 「这次声明的集合」和「上次声明的集合」无从对照，用户只能等到换机恢复才发现少了一块。
 *
 * 本模块只做纯函数（不 import node 内置模块）：
 *  ① 台账形状（版本 + 每来源一份区域记录 + 记录时间）；
 *  ② 两份记录之间的差异（新增 / 消失 / 改名）；
 *  ③ **四分类**（`P1-9`）：`reidentified` / `rekeyed` / `reclassified` / `unclaimed`，
 *     把「数据还在不在」与「身份还认不认得出」分开表达（旧三分类作为它的投影保留）；
 *  ④ 台账的解析与写入（形状不认识 = 空台账，绝不把坏数据当历史）。
 *
 * 三条不变量：
 *  - 台账只记**声明本身**（id / 路径 / 分类 / 是否随包走），绝不记任何文件内容；
 *  - 差异按「稳定 id 优先、路径兜底」配对：同名同路径才算同一个区域，不猜相似路径；
 *  - 台账写坏 / 读不出 → 当作没有历史（只丢「上次声明」这一层提示，不丢区域、不阻塞收集）。
 */
import type { PluginDataArea, PluginDataBackup, PluginDataRole, PluginDataRoot } from './plugin-data-registry.ts';
/** 台账里一条区域记录（只保留判定漂移必需的字段） */
export interface DeclaredAreaRecord {
    readonly areaId?: string;
    readonly root?: PluginDataRoot;
    readonly relPath: string;
    readonly kind: PluginDataRole;
    readonly backup: PluginDataBackup;
}
/** 一个来源的历史声明（key = `profile|packageName`，跨档案不串味） */
export interface DeclaredPackageRecord {
    /** 最近一次见到这份声明的时间（ISO 8601） */
    readonly at: string;
    readonly areas: readonly DeclaredAreaRecord[];
}
export interface DeclarationLedger {
    readonly version: 1;
    readonly packages: Readonly<Record<string, DeclaredPackageRecord>>;
}
export interface DeclarationDrift {
    readonly added: readonly DeclaredAreaRecord[];
    readonly removed: readonly DeclaredAreaRecord[];
    readonly moved: readonly {
        readonly from: DeclaredAreaRecord;
        readonly to: DeclaredAreaRecord;
    }[];
}
/** 台账上限：与声明扫描上限对齐（MAX_DECLARED_PACKAGES=300 / MAX_DECLARED_AREAS_PER_PACKAGE=100） */
export declare const LEDGER_MAX_PACKAGES = 300;
export declare const LEDGER_MAX_AREAS = 100;
export declare const EMPTY_LEDGER: DeclarationLedger;
export declare const EMPTY_DRIFT: DeclarationDrift;
/** 区域 → 台账记录（纯投影，字段一一对应，不做任何猜测） */
export declare function recordOf(area: PluginDataArea): DeclaredAreaRecord;
/** 台账 key：同一包在不同档案里可以有不同的声明，必须分开记 */
export declare function ledgerKey(profile: string, packageName: string): string;
/**
 * 两份声明集合的差异（**旧三分类**，逐字保留给既有消费方）。
 *
 * 配对规则（先 id 后路径，绝不按相似度猜）：
 *  - 双方都带 `areaId`：同 id = 同一个区域；路径变了记 `moved`，没变 = 未变化；
 *  - 至少一方没 id：按 `relPath` 精确配对，配不上的进 added / removed。
 *
 * 实现已委托 `classifyDrift`（四分类是同一套配对的上位视图），这里只做**投影**：
 *  `reidentified → moved`、`unclaimed → removed`、`added → added`、
 *  `rekeyed → added + removed`（旧口径就是把「同路径换身份」拆成消失 + 新增）、
 *  `reclassified → 不报`（旧口径对同 id 同路径不报漂移）。
 * 这样「新分类与旧三分类共存」不是两套判据，而是同一份判定的两个视图。
 */
export declare function diffDeclarations(previous: readonly DeclaredAreaRecord[] | undefined, next: readonly DeclaredAreaRecord[]): DeclarationDrift;
/**
 * 漂移的四种类别（`P1-9`）。
 *
 * 为什么要分这么细：旧三分类把两件完全不同的事压在同一格里 ——
 *  - `removed`：声明没了。可能是「插件卸载了，数据还躺在盘上」，也可能是「作者删了这块」，
 *    报告只能说「不再声明」，用户读起来像「数据没了」；
 *  - `added` + `removed` 成对出现：可能是「换了身份但同一路径」（数据没动），也可能是真的删旧建新。
 *
 * 四分类把「数据还在不在」与「身份还认不认得出」分开表达：
 *  - `reidentified`：身份认出来了（同一 `areaId`），只是路径搬了家；
 *  - `rekeyed`：物理位置没动，身份换了（作者改 `id` / 派生 id 因改名而变）；
 *  - `reclassified`：身份与路径都没动，只是归类变了（`config`↔`cache`、`take`↔`skip`）；
 *  - `unclaimed`：上一轮有、这一轮没有任何声明认领它 —— **数据仍在盘上**，这是卸载可见性的来源。
 *
 * `added` 不是漂移类别而是一侧空配：新声明，盘上有没有数据本轮无法判定。
 */
export type DriftCategory = 'reidentified' | 'rekeyed' | 'reclassified' | 'unclaimed' | 'added';
export interface DriftEntry {
    readonly category: DriftCategory;
    /** 上一轮的记录（`added` 没有） */
    readonly from?: DeclaredAreaRecord;
    /** 这一轮的记录（`unclaimed` 没有） */
    readonly to?: DeclaredAreaRecord;
    /**
     * 这块数据是否**本来就在盘上**（由「上一轮已有该区域」推出）。
     *
     * 只对带 `from` 的类别为 true：声明消失 / 换身份 / 换归类都不代表文件被删。
     * `added` 恒 false —— 新声明本轮无法判定数据是否存在，不许拿它当「有新数据」。
     */
    readonly stillOnDisk: boolean;
}
export interface DriftClassification {
    readonly entries: readonly DriftEntry[];
    /** 按类别计数（报告用它聚合，避免同类刷屏） */
    readonly counts: Readonly<Record<DriftCategory, number>>;
    /** 无人认领的区域（= 声明没了但数据仍在），按上一轮顺序 */
    readonly unclaimed: readonly DeclaredAreaRecord[];
}
/**
 * 四分类判定（`P1-9`）。
 *
 * 身份口径**复用 P1-1**：台账里的 `areaId` 就是 `identityOf(...).areaId`（`recordOf` 原样投影，
 * 含派生的那段）。同一包内命名空间相同，所以「同 `areaId`」等价于「同 `DataIdentity.key`」——
 * 这里不再自己派生第二套身份判据。
 *
 * 配对顺序（与旧三分类逐字一致，只是多了一级「同路径不同身份」）：
 *  ① 同 `areaId` ⇒ 身份认出来了：路径变了 = `reidentified`；路径没变但归类变了 = `reclassified`；
 *  ② 无 id 的记录按 `relPath` 精确配对（旧口径）；
 *  ③ 带 id 但 id 对不上、`relPath` 却相同 ⇒ `rekeyed`（同一块数据换了身份）；
 *  ④ 都不中 ⇒ `added`；上一轮没被认领的 ⇒ `unclaimed`。
 *
 * 没有历史（`undefined` / 空）不算漂移 —— 第一次看到某来源时不该报「新增 N 项」。
 */
export declare function classifyDrift(previous: readonly DeclaredAreaRecord[] | undefined, next: readonly DeclaredAreaRecord[]): DriftClassification;
export declare function isEmptyDrift(drift: DeclarationDrift): boolean;
/** 漂移里的路径清单（给告警文案用；超出上限折叠为「等 N 条」） */
export declare function driftPaths(drift: DeclarationDrift, limit: number): string[];
/** 解析台账：形状不认识 = 空台账（只丢历史提示，绝不阻塞收集） */
export declare function parseLedger(raw: unknown): DeclarationLedger;
/** 写入一个来源的最新声明（不可变更新；超出上限时按 `at` 淘汰最旧来源，绝不淘汰本次写入键） */
export declare function withPackage(ledger: DeclarationLedger, key: string, areas: readonly DeclaredAreaRecord[], at: string): DeclarationLedger;
