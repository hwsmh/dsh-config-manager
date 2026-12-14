export type WriteRefusalCode = 'safe-mode' | 'stale-lock' | 'dsh-running' | 'nothing-to-do' | 'io-error';
/**
 * SAFE MODE 拒因码的**单点常量**：`src/cli/index.ts` 的源码守卫（P0-11-07）禁止
 * CLI 自带 `'safe-mode'` 字面量，判据必须复用本常量（否则改一处漏一处）。
 */
export declare const SAFE_MODE_REFUSAL_CODE: WriteRefusalCode;
export interface WriteGateRefusal {
    ok: false;
    code: WriteRefusalCode;
    /** 用户可读原因（页面直接展示） */
    reason: string;
    /**
     * 拒因的结构化明细（页面据此给出「怎么解除」的可操作指引，而不是只丢一句 reason）。
     *
     * 为什么要有：`dsh-running` 是最常被撞到的一道门，光给「请先关闭 DSH」用户会问
     * 「关哪个、怎么确认关掉了」。这里把**是谁在跑**（心跳台账里的 profile/pid/端口）
     * 如实带出来 —— 只读事实，不猜、不代关进程。
     */
    detail?: {
        kind: 'dsh-running' | 'stale-lock' | 'safe-mode';
        /** 正在运行的实例（心跳合并视图：本插件启动的 + 手动启动的） */
        instances?: Array<{
            name: string;
            pid: number;
            port: number | null;
        }>;
        /** 环境锁状态（kind = 'stale-lock'） */
        lock?: {
            state: string;
            locksDir: string;
        };
        /** SAFE MODE 标记文件（kind = 'safe-mode'） */
        markers?: string[];
        /** 与 CLI 逐字同源的等价命令（可复制去终端跑） */
        commands: string[];
    };
}
export type WriteGateOutcome = {
    ok: true;
} | WriteGateRefusal;
/**
 * SAFE MODE 三分判定的**唯一来源**（改前 `index.ts` 的 `checkSafeModeBlocked` 与 `actions.ts` 的
 * `checkSafeModeBlockedLocal` 各手写一份遍历，同一判据两份实现 = 修一处漏一处）。
 *
 * 为什么只回 `root`、不回拼好的 marker 字符串：三处消费方的文案**各不相同**（index 双语拒绝文案、
 * actions 重装结果、本文件的 `reason`），marker 路径必须由各自 `safeModeMarkerPath(root)` 现算 ——
 * 返回拼好的字符串会逼其中两处接受第三处的措辞（行为变化），也会让路径脱离 core 的单点派生
 * （CLI 的 P0-11-07 源码守卫正是钉这条）。
 */
export type SafeModeClassification = {
    state: 'no-roots';
} | {
    state: 'clear';
} | {
    state: 'blocked';
    root: string;
} | {
    state: 'unknown';
    root: string;
};
/**
 * 判定顺序（**惰性**，与改前三处手写 `for (const root of roots)` 循环同语义）：
 *  ① 空根 → `no-roots`（拒绝文案由调用方各自给，三处措辞不同）；
 *  ② **按根序一次只看一个根**：命中首个非 clear 立刻返回，`root` 即该根。
 *     `[unknownRoot, blockedRoot]` 因此判 `unknown`（标记路径不许从「读不出」跳到「被阻断」）。
 *     刻意**不**做「unknown 全局优先」：那会让 `[blockedRoot, unknownRoot]` 的结论从 blocked 翻成
 *     unknown，用户看到的标记路径换人；
 *  ③ 全部 clear → `clear`。
 *
 * **可证的惰性**（这条不是措辞，是被断言钉住的实现约束）：`readSafeMode` 是 `controlRoots.map(…)`，
 * 一次传多个根就等于在判定前先摸遍**全部**根。所以这里必须按根逐个调用 ——
 * **首个非 clear 之后不再触碰后续根**。否则改前的两条行为都会丢：
 *  - `[blockedRoot, <脏根>]` 改前返回拒绝文案、永不读后者；急性版本会 `path.join(undefined)` 抛 TypeError；
 *  - `[blockedRoot, <死不回应的 UNC 根>]` 改前毫秒级短路；急性版本要先等那个根超时才开口拒绝。
 * 可观测形态 = `write-gates.test.ts` 的「惰性」用例（`[blockedRoot, undefined]` 不抛且判 blocked）。
 * 注意 `[clearRoot, <脏根>]` 仍会抛 —— 改前也会摸到它，这是等价而非放宽。
 */
export declare function classifySafeMode(controlRoots: readonly string[]): SafeModeClassification;
/**
 * 从控制面候选根派生**环境锁目录**（`<root>/locks`）。
 *
 * 为什么由根派生而不是让每个调用点多传一个参数：`checkWriteGates` 的 `locksDir` 是**可选**的，
 * 「少传一个参数」就静默退化成「不查环境锁」。审计 P11-4 正是这么漏掉的：就地修复（repairSessionLogInline）
 * 不传 locksDir，残留/被持有的环境锁存在时照样改写 `.zstd` 会话字节。
 * 派生顺序与 `resolveControlRoots` 同源：第一个真实持有 `locks/environment.lock` 的候选根；
 * 都没有就退回首个候选的 `locks`（读不到即视为无锁，判据仍只由 readLockState 给）。
 */
export declare function locksDirFromControlRoots(controlRoots: readonly string[]): string | undefined;
/**
 * 写动作的前置门（与 CLI `sessions repair --fix` 同一判据）。
 *
 * `needsDshStopped`：**改写/搬动会话字节**的动作（会话布局归位 repairSessions、字节级就地修复
 * repairSessionLogInline）与**快照恢复**（runSnapshotRestore 会覆盖/删除 `$DSH_HOME` 下正在使用的文件）
 * 都要「DSH 已停」这一条；磁盘清理不需要（只碰可重建缓存）。
 */
export declare function checkWriteGates(controlRoots: readonly string[], options?: {
    needsDshStopped: boolean;
    locksDir?: string;
}): Promise<WriteGateOutcome>;
