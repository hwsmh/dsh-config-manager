/**
 * 导入执行期与 extras 相关的三件「策略 + 事后清单」，从 `analyzer.ts` 搬出来的纯辅助层
 * （计划 §3p / §3e / §3q；抽出动机 = analyzer 的体量棘轮，见 `tests/file-size-ratchet.test.ts`）。
 *
 * 分层：本模块属 core，**不 import `adapters/*`**（core 不依赖 adapters 的既有分层）。
 * 判定顺序与语义逐字沿用搬出前的实现，只换位置。
 */
import type { Manifest } from '../schema/types.ts';
import type { SkipCode } from '../schema/coverage-map.ts';
import type { ExecutedItem, ImportPlan, PlanItem } from './types.ts';
import type { MsgFunc } from './messages.ts';
/**
 * 包内 extras 链接载体（计划 §3q：载体一律在 `meta/extras/` 下）。
 *
 * 三处事实同源、但**不能互相 import**（core 不得依赖 adapters）：`src/adapters/extras.ts` 的
 * `EXTRAS_META_PATHS` 给出裸名，`exporter` 按 `PACKAGE_META_PREFIX + sectionId + '/'` 组装，
 * 这里读的是组装后的成品路径。
 */
export declare const EXTRAS_SYMLINKS_REL = "meta/extras/symlinks.json";
/** extras 计划项里「真的会落盘」的那些（`planItemWritesTarget` 是唯一判据，别在这里另立一套）。 */
export declare function extrasWritePlanned(items: readonly PlanItem[]): boolean;
/** 一次导入的 extras 写入门禁快照：`willWrite` 决定体检缓存失效，`rescueRefuses` 决定是否拒写。 */
export interface ExtrasWriteGate {
    /** 有计划项会真的写 extras（失败 / 回滚路径同样算 —— 盘面已经被写过一遍）。 */
    willWrite: boolean;
    /** 救援激活期一律拒写：那时 DSH 只从救援目录启动，写了既不生效、又把用户主目录改脏。 */
    rescueRefuses: boolean;
}
/**
 * 算门禁。救援态只在「确实有 extras 会写」时才读一次磁盘（10k 计划不为一个布尔值付 10k 次 stat）；
 * profile 缺省与宿主同款（`'web'`），不新建状态、不新增「救援写白名单」。
 */
export declare function extrasWriteGate(items: readonly PlanItem[], host: {
    homeDir: string;
    profile?: string | undefined;
}): ExtrasWriteGate;
/**
 * 救援模式下 extras 写入的「拒写」结果（计划 §3p extras 写入门禁）。
 *
 * 语义边界：这次写**根本没发生**。
 *  - 不记 'ok'：那会谎称已应用（用户重启后发现文件不在）。
 *  - 不记 'failed'：`hardFailed` 会置 anyFailed，而 rollbackOnError 缺省 true ⇒ 一次「按策略拒写」
 *    会把整笔导入回滚掉，等于用安全策略制造数据损失（与 kind==='Error' 预判阻断的既有口径同源）。
 * 因此 status='warning'：用户逐条可见、进 warnings、不触发回滚、不中断后续条目。
 */
export declare function refusalOutcome(msg: MsgFunc, item: PlanItem): {
    executed: ExecutedItem;
    needsRestart: boolean;
    warning?: string;
};
/** 缺口清单需要的包内事实（`archive` 只用到 `has` / `readEntry` 两个方法，故按结构类型收）。 */
export interface ExtrasGapInput {
    plan: ImportPlan;
    manifest: Manifest;
    archive: {
        has(name: string): boolean;
        readEntry(name: string): Uint8Array;
    };
    msg: MsgFunc;
    log: {
        warn(message: string, meta?: unknown): void;
    };
}
/**
 * 缺口清单（计划 D5 / §3p）：把「导入完成后还必须由人做什么」算出来，渲染成告警行追加到 warnings。
 *
 * 为什么挂在 warnings 而不新增 ImportResult 字段：`ImportResult` 是跨端契约（客户端渲染 +
 * journal + 契约文档）——加字段要同步 types.ts / 客户端 / `docs/contracts/`，都超出 S4 的
 * 作用域；而 warnings 本来就是「用户可见、非致命、不改变 ok」的既有通道，语义正好。
 * 判定本身是纯函数（`import-gaps.ts`：不读盘、不 spawn、不 fetch），这里只喂入包内事实。
 *
 * 收窄条件：包内既没有 extras 计划项、也没有 manifest.extrasSkipped 时返回空数组
 * ⇒ 非 extras 的导入逐字节不变（既有测试与既有报告形状零影响）。
 */
export declare function extrasGapLines(input: ExtrasGapInput): string[];
/** 供测试与文档引用的 `skipCode` 收窄（缺口清单里敏感/同内容项的机器码只有一个来源）。 */
export type ExtrasGapSkipCode = Extract<SkipCode, 'sensitive' | 'sameContent'>;
