/**
 * 路由组：远程同步（状态 / 配置 / UI 偏好 / 推送 / 拉取 / GitHub device flow / 历史 / 一键同步 / 自动同步 / 分区选择 / 回滚）。
 *
 * W1（host-entry#F-02/#F-03）：路由只在这里声明一次 —— endpoint({ path, methods }, handler) 的
 * path/methods 就是唯一声明处；围栏、方法判定与顶层异常处理由 src/routes/kit.ts 在注册点统一提供。
 */
import type { WebRoute } from './kit.ts';
import type { RoutesEnv } from './context.ts';
/**
 * 档案名的来源（SYNC-SCOPE-01）。
 *
 * `'default'` 与其它三者语义完全不同：前三级是「有人告诉我们档案名」，`'default'` 是
 * 「谁都没说，兜底成 web」。只有后者会让不同档案静默落到同一个 `.../sync` 作用域。
 */
export type ProfileNameSource = 'config' | 'profileContext' | 'env' | 'default';
/**
 * 从 `SyncScope` 上读出来源。
 *
 * 来源由宿主入口在构造 scope 时附加（`SyncScope` 的接口定义在只读文件，不为它改形状）。
 * 读不到 / 值不合法 ⇒ `null`：**宁可不说，也不猜** —— 猜错会让界面误报「宿主没提供档案名」。
 */
export declare function profileSourceOf(scope: unknown): ProfileNameSource | null;
export declare function syncRoutes(env: RoutesEnv): WebRoute[];
