import type { TriggerSource } from '../coordinator/types.ts';
/** 扫描侧只认两档：手动 / 自动（触发来源的细分只影响文案，不影响放行面）。 */
export type ScanTriggerMode = 'manual' | 'auto';
/** 触发来源 → 扫描档位（**唯一**映射处；`manual` 之外一律自动档）。 */
export declare function scanTriggerOf(source: TriggerSource | null | undefined): ScanTriggerMode;
/** 当前异步上下文里的档位；没有上下文 = 手动（见文件头的理由）。 */
export declare function currentScanTrigger(): ScanTriggerMode;
/** 在给定档位下执行（同步回调；异步请用 `withScanTriggerAsync`）。 */
export declare function withScanTrigger<T>(mode: ScanTriggerMode, run: () => T): T;
/** 同上，异步版本（`runPending` 那条路径用这个）。 */
export declare function withScanTriggerAsync<T>(mode: ScanTriggerMode, run: () => Promise<T>): Promise<T>;
