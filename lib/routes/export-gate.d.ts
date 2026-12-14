/**
 * 路由组：导出侧的 HTTP 脚手架（计划 §3g / §3k.2 + P0-D INV-CONCURRENCY-003）。
 *
 * 判定在 `src/core/export-import-lock.ts`（L1 进程内互斥）与 `src/utils/env-lock.ts`
 * （L2 跨进程 GLOBAL 互斥）；这里负责真导出的取锁顺序 **L2 → L1 → `runs.register`**、
 * 冲突映射（423 `mutation-locked` / 409 `export-import-busy`）、以及 **L1 → L2** 释放。
 *
 * 三条硬约束在这里钉死，改接线时不许动：
 *
 *  1. **L2 必须先于 L1（与 `POST /import/execute` 同序）**：否则启用等待超时时构成 L1↔L2 死锁；
 *     L1 忙碌或 `runs.register` 失败时必须**立即释放已拿到的 L2**，绝不泄漏环境锁。
 *  2. **SAFE MODE 下导出仍须成功（D2）**：取 L2 时**刻意省略 `isBlocked`**（导出不写配置）。
 *  3. **超时后不提前释放锁（Q16-A / RV-08）**：若后台 `exportDone` 仍在跑，必须等其落定
 *     （含硬上限兜底告警 + 补删晚落盘明文 ZIP）后再按 L1 → L2 释放，防并发写 `exports/`。
 */
import type { ServerResponse } from 'node:http';
import type { MsgFunc } from '../core/messages.ts';
import type { RunRegistry } from '../core/run-registry.ts';
import { type MutationLockPort } from '../utils/env-lock.ts';
/** Q16-A 硬上限兜底（5 分钟）：路由超时后继续持锁等后台落定，超过上限才告警放锁避免永久卡死。 */
export declare const DEFAULT_EXPORT_SETTLE_HARD_CAP_MS: number;
/** `openExportRun` 所需的最小宿主能力（不耦合完整 RoutesEnv）。 */
export interface ExportGateHost {
    mutationLock?: MutationLockPort;
    log: {
        warn(message: string): void;
    };
}
/** 导出 run 的门禁句柄：`runId` 给进度埋点，`release` 交 finally。 */
export interface ExportRunGate {
    runId: string;
    /**
     * 幂等释放（L1 → L2）：若后台 `pending` 仍在跑（如路由已超时），先等其落定
     * （受 `hardCapMs` 上限保护）并补删 `lateCleanupPath` 后再放锁。
     */
    release: (pending?: Promise<unknown>, lateCleanupPath?: string) => Promise<void>;
}
/**
 * 真导出（`POST /export`）的门禁：L2 GLOBAL 锁 → L1 进程内锁 → 登记 run。
 *
 * 返回 null = **已经写好 423/409**，调用方直接 `return`（不要自己再写一次响应）。
 */
export declare function openExportRun(res: ServerResponse, msg: MsgFunc, runs: RunRegistry, host?: ExportGateHost, options?: {
    hardCapMs?: number;
}): Promise<ExportRunGate | null>;
/**
 * 只读导出（`POST /export-preview`）的门禁：使用只读共享锁 ——
 * 导入 / 恢复持锁期一律 409（不排队），多个预览之间及预览与真导出之间允许共存，
 * **保持只读不进 GLOBAL 锁**。返回 null = 已写好 409。
 */
export declare function beginExportRead(res: ServerResponse, msg: MsgFunc): (() => void) | null;
