import type { MsgFunc } from '../core/msg-types.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
export interface SessionSidePick {
    /** 最终落地的哪一侧（另一侧的内容被丢弃） */
    kept: 'remote' | 'local';
    /** 有内容被丢弃的会话单元数 */
    units: number;
    /** 被丢弃的事件条数（含首帧；解不出的日志计 0，绝不猜） */
    discardedEvents: number;
    /** 首个有丢弃的单元（报告里指名用；无丢弃时为空串） */
    sample: string;
}
/**
 * 算出「整侧落地」丢掉了另一侧的多少内容。
 *
 * `kept` 必须与真正落地的决策一致（`useRemote` → 'remote'，`keepLocal` → 'local'）：
 * 报错侧等于报错损失，比不报更坏。
 *
 * 只统计**双侧都有该文件**且内容不同的日志。只在丢弃侧存在的日志不计：那是删除传播
 * （`useRemote` 跟着远端删掉本机文件），不是「整侧取」造成的覆盖，混在一起会让报告把
 * 删除说成覆盖。
 */
export declare function summarizeSessionSidePick(kept: 'remote' | 'local', local: FilesSection | undefined, remote: FilesSection | undefined): SessionSidePick;
/**
 * 从真正落地的计划项里读出「会话分区取了哪一侧」；没取侧（跳过 / 待裁决 / 三方合并成功）
 * 返回 null。用落地结果反推而不是在决策循环里记变量：两者一旦不同步，报告就会指错侧。
 */
export declare function sessionSideOf(applied: readonly {
    id: SectionId;
    decision: string;
}[]): 'remote' | 'local' | null;
/**
 * 整侧落地的损失告警：没有丢弃就返回 null（不制造噪声），有丢弃就把条数与单元名说出来。
 * 取不到两侧载荷（例如 lastMergeInputs 已失效）时不猜 —— 报不了就不报，绝不编数字。
 */
export declare function sessionSidePickNote(kept: 'remote' | 'local' | null, local: SectionData | undefined, remote: SectionData | undefined, msg: MsgFunc): string | null;
