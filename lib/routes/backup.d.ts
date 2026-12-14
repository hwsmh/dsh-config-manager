/**
 * 路由组：定时全量备份与导出产物管理（backup-schedule / run / backup-files / delete）。
 *
 * W1（host-entry#F-02/#F-03）：路由只在这里声明一次 —— endpoint({ path, methods }, handler) 的
 * path/methods 就是唯一声明处；围栏、方法判定与顶层异常处理由 src/routes/kit.ts 在注册点统一提供。
 */
import type { WebRoute } from './kit.ts';
import type { RoutesEnv } from './context.ts';
import type { DiskUsageReport } from '../core/disk-usage.ts';
import type { SwrCache } from '../utils/cache/scan-cache.ts';
/**
 * 磁盘体检缓存的新鲜期。
 *
 * 10 s 的含义：同一屏上「点开环境页 → 点刷新 → 清理完自动刷新」这一串操作只走一次真实扫描；
 * 超过 10 s 后**读路径仍然立即返回旧值**，只是同时排一轮后台续扫（见 `core/scan-cache.ts`）。
 * 数字准确性由「过期续扫 + 写操作后 seed」保证，不靠让用户等。
 */
export declare const DISK_USAGE_CACHE_TTL_MS = 10000;
/** 取本 env 的体检缓存（首次访问时建） */
export declare function diskUsageCacheOf(env: RoutesEnv): SwrCache<DiskUsageReport>;
/** 作废全部磁盘体检缓存（测试用；写操作走 `seed()` 而不是清空） */
export declare function clearDiskUsageCache(): void;
export declare function backupRoutes(env: RoutesEnv): WebRoute[];
