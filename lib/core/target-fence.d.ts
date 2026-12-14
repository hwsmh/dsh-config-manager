import type { ExecutedItem, HostContext, ImportPlan } from './types.ts';
import type { MsgFunc } from './msg-types.ts';
/**
 * 本模块需要的计划项字段（结构子集）。刻意不 import `PlanItem`：
 * 只读改写这几个字段，契约越窄越不容易与计划项其它语义纠缠。
 */
export interface FenceableItem {
    adapter: string;
    kind: string;
    severity?: string;
    detail?: string;
    description?: string;
    target?: {
        ref?: string;
    } | undefined;
}
/**
 * 把命中「目标越界 / 目标不可读 / 目标本身是链接」的文件类分区计划项升级为 Error。
 *
 * 为什么要它：文件类分区按 `target.ref` 原样落盘，而目标侧的字符串前缀检查挡不住
 * home 内目录是 junction、或目标文件本身是 symlink 的写穿（D4）。计划期判一次，用户在执行前就能
 * 看到「哪一条为什么不导」，而不是写到一半才发现。
 *
 * @param ctx 宿主上下文（只用到路径基准与档案名，不碰门面/凭据）
 * @param items 计划项（就地改写命中的那几条）
 * @param text 消息翻译器（引擎语言在取文案那一刻解析）
 * @returns 被阻断项的目标（root-relative 路径，按计划项顺序；供调用方诊断/日志）
 */
export declare function applyTargetFence(ctx: HostContext, items: FenceableItem[], text: MsgFunc): string[];
/**
 * 恢复前目标路径冲突检测（P0-4）：同一导入计划内若有多条写入项解析到同一个物理目标路径
 * （例如旧包或畸形包中 `pluginData` 与 `pluginAssets` 含同一文件），在计划期全部标成 `Error`
 * 以防后写静默覆盖先写。
 */
export declare function applyDuplicateTargetBlocks(ctx: HostContext, items: FenceableItem[], text: MsgFunc): string[];
/**
 * Q15 的第二半（用户可见结论）：本次导入有项没写成时，必须能读出「N 项失败、M 项已写入」。
 *
 * 为什么不能只给一个总数：用户若以为整包都没写，会去手工回滚，反而把已经写好的 M 项弄坏。
 * **只在正常返回路径调用** —— 失败整体回滚 / 终止并回滚两条路径会整笔撤销，那时说「其余已写入」是假话。
 * 计数只认 `plan.items`：`finalize` / `finalizeImport` 的伪结果项不在计划里，天然不会被算成「已写入」。
 *
 * @returns 没有失败项时 null（此时不该多一句话）
 */
export declare function planWriteOutcomeLine(plan: ImportPlan, executed: readonly ExecutedItem[], text: MsgFunc): string | null;
