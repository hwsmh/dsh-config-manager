/**
 * 会话逐条比对（P3）—— **纯函数，零 I/O**。
 *
 * 为什么需要它：导入是把包内会话**覆盖**到本机（备份恢复口径，不是增量追加 —— 见 K1：
 * 双机日常同步走远程同步通道）。于是「本机这条对话在导出之后又聊了 40 轮」这件事，
 * 用户在导入前必须看得见：导入会以包为准，那 40 轮会被覆盖掉。此前插件只能告诉用户
 * 「这个文件 Conflict」（文件级 SHA 不同），无法说清**差在哪、会丢多少**。
 *
 * 判据只有「事件序列前缀」这一条（不猜时间、不猜 tokens）：
 *  - identical：逐条一致（只差 bookkeeping 事件也算一致）；
 *  - packAhead：本机是包的前缀 → 包里多出 N 条（导入后多 N 条）；
 *  - localAhead：包是本机的前缀 → 本机多出 N 条（**导入会覆盖掉这 N 条**）；
 *  - diverged：前缀之后两边都有内容 → 分叉（导入按包为准）。
 *
 * 反序列化口径：事件行按 JSON 规范化后比对（键排序 + `cwd` 归一为 `<cwd>`）。为什么必须
 * 归一 cwd：包内首帧 cwd 是**导出机**的路径，导入时会按映射改写（只改首帧，C1），
 * 不归一会让任何跨机恢复都被判成 diverged —— 那是误报，不是差异。
 */
import type { SessionCompareRow, SessionVerdict } from './types.ts';
/** 一行事件 → 比对用的规范形态；空行返回空串（调用方过滤）。 */
export declare function canonicalEventLine(line: string): string;
/** 文本（解码后的日志）→ 规范事件行。空行与非对象行照样保留原文，绝不静默丢条。 */
export declare function canonicalEventLines(text: string): string[];
/** 两条事件序列的比对结论（不含 unit 信息；聚合见 {@link aggregateSessionRows}）。 */
export interface EventStreamDiff {
    verdict: 'identical' | 'packAhead' | 'localAhead' | 'diverged';
    /** 包内事件条数 */
    packEvents: number;
    /** 本机事件条数 */
    localEvents: number;
    /** 包比本机多出的事件条数（prefix 之后） */
    packAheadBy: number;
    /** 本机比包多出的事件条数（prefix 之后）—— diverged 时 = 会被覆盖掉的条数 */
    localAheadBy: number;
    /** 首个不一致位置（0 起）；无差异时缺省 */
    divergedAt?: number;
}
export declare function compareEventStreams(pack: readonly string[], local: readonly string[]): EventStreamDiff;
/**
 * 与 {@link compareEventStreams} **逐字段等价**的流式版本（2026-11，P1）。
 *
 * 为什么需要：旧实现要求两条事件序列都已物化成数组（单条目 2 GiB 的日志 ≈ 7 GiB 行数组）。
 * 这里用两个迭代器做单遍双指针：公共前缀逐条比，之后把各自剩余部分**只数数**（顺便判定
 * 是否全是 bookkeeping），因此内存只与披露的差异条数无关、与总行数无关。
 *
 * 等价性由 `session-stream.test.ts` 的固定用例与 200 组随机序列钉住（含 bookkeeping 后缀、
 * 两侧都多、空输入、分歧位置）。
 */
export declare function compareEventStreamsStreaming(pack: Iterable<string>, local: Iterable<string>): EventStreamDiff;
/**
 * 同一会话单元可能有多份日志（不同 generation）。按文件相对路径逐一比，再取**最严重**的那条：
 * 用户关心的是「这一条导入会不会丢东西」，任一份分叉就必须说成会丢。
 */
export declare function aggregateSessionRows(unitId: string, diffs: readonly EventStreamDiff[], title?: string): SessionCompareRow;
/** 汇总计数（UI/报告只看这几个数字，逐条明细在 rows 里）。 */
export declare function countSessionVerdicts(rows: readonly SessionCompareRow[]): Record<SessionVerdict, number>;
/**
 * 「导入会覆盖掉本机会话内容」的条数与事件总数（确认页必须把它说出来的那句数字）。
 *
 * 口径：localAhead + diverged 两类 —— 它们的共同点就是**本机有包内没有的内容**。
 */
export declare function overwriteExposure(rows: readonly SessionCompareRow[]): {
    units: number;
    events: number;
};
/**
 * 与 {@link compareEventStreamsStreaming} **逐字段等价**的异步版本（2026-11，P3）。
 *
 * 为什么需要：会话日志现在可以直接从**磁盘**流式解码（导入侧旁路文件、本机同名日志），
 * 迭代器是异步的。判定逻辑与同步版完全一致 —— 公共前缀逐条比，其余只数数并判定 bookkeeping。
 */
export declare function compareEventStreamsStreamingAsync(pack: AsyncIterable<string>, local: AsyncIterable<string>): Promise<EventStreamDiff>;
