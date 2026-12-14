/**
 * 路由组：Sync 2.0 数据面（WS-G）。
 *
 * 覆盖 `docs/evidence/sync-v2-audit-ui.md` §3.3 列出的 7 个缺失端点（计划 §11.2 派活）：
 *
 * | # | 审计条目 | 路由 |
 * |---|---------|------|
 * | 1 | 进度/任务（列表 + 详情 + 取消/暂停/恢复） | `GET/POST /sync/v2/tasks` |
 * | 2 | Dashboard 五计数聚合 | `GET /sync/v2/dashboard` |
 * | 3 | `previewDiff`（§10 A7 五类） | `POST /sync/v2/diff` |
 * | 4 | 设备列表 | `GET /sync/v2/devices` |
 * | 5 | 历史恢复 + 恢复前安全副本凭证 | `POST /sync/v2/restore` |
 * | 6 | 冲突三方（ancestor/local/remote） | `POST /sync/v2/conflict` |
 * | 7 | `planUndo(txId)` | `POST /sync/v2/undo` |
 *
 * 第 8 条是 D3 接线时补的（不在上述 7 条审计条目里）：
 * `POST /sync/v2/run` —— 把「v2 任务入队」与「消费一轮」暴露成可显式触发的动作。
 * 补之前队列永远是空的（没有任何生产调用点），任务面板三动作（取消 / 暂停 / 恢复）点下去只能 404。
 * 它**不接管**同步主按钮：v1 仍是默认路径，这条只提供显式入口。
 *
 * 第 9 条同样不在审计的 7 条里：`GET /sync/v2/snapshot-objects` —— 按 `snapshotId` 列出一份
 * 历史快照里的对象（`path` → `hash`）。`POST /restore` 的入参就是 `(path, hash)`，而界面
 * 此前**没有任何**可恢复对象的清单 ⇒ 「挑对象逐个恢复」这层设计没有数据源。只读、无写门。
 *
 * 三条口径（决定了本文件长这样）：
 *
 * 1. **引擎未就绪就诚实说未就绪**。Sync 2.0 的 `TaskQueue` / 设备注册表 / 差异引擎 /
 *    撤销器此刻都不存在（`src/sync/v2/` 只有 contracts + model + core + providers + security），
 *    所以 7 条端点今天全部回 `{ available: false, reason: 'engine-not-implemented' }`。
 *    绝不退化成空数组 / 0 / 假百分比（见 `src/ui/sync-v2/availability.ts` 的类型设计）。
 * 2. **唯一接缝**是 `resolveSyncV2Engine(env)`：`RoutesEnv` 上目前没有 `syncV2Engine` 成员，
 *    因此它恒回 `undefined`。这不是桩函数 —— 它是「引擎来了以后从这里接」的那一处，
 *    刻意**不提供**默认实现，谁想造假数据就得先违反这个签名。
 * 3. **真读盘面**：状态类端点每次都真的 `stat` 计划 §6.4 冻结的两个文件
 *    （`<syncDir>/v2/tasks.json`、`tasks.journal.jsonl`），把「在不在、多大、何时写的」
 *    如实带出去。文件形状计划未冻结 → 不解析（解析就是替 WS-A 钉格式），但盘面事实是真的。
 *
 * 路由声明规则（AGENTS.md「架构与路由」）：同一 path 只许一条 exact 路由，多方法在
 * handler 内按 `req.method` 分发（真机 webserver 对重复 `(kind, path)` 直接抛错 ⇒ 插件启动失败）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WebRoute } from './kit.ts';
import type { SyncV2UnavailableReason } from '../ui/sync-v2/availability.ts';
import type { SyncV2EnginePort } from '../sync/v2/engine/port.ts';
/**
 * 本组用到的 env 成员：`syncDir` 与写门这一件。
 *
 * **刻意不 import `./context.ts`**：`context.ts` 从 `../index.ts` 取 `RouteEnvInferred`，
 * 而 `../index.ts` 又 import `./index.ts` 的 `buildRoutes`
 * ⇒ 组文件一旦 import context 就成了 `routes/index → 组文件 → context → index → routes/index`
 * 的环。存量环登记在 `.dependency-cruiser-known-violations.json`（只降不升），新环直接失败。
 * 结构类型化之后 `RoutesEnv` 照样赋值得进来，环却不存在。
 */
export interface SyncV2MutationGate {
    (operation: string, handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>, options?: {
        journaled?: boolean;
        deferredSnapshot?: boolean;
    }): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}
export interface SyncV2RouteEnv {
    readonly syncDir: string;
    readonly withMutationGate: SyncV2MutationGate;
    /**
     * 历史快照根（v1 `localSnapshotsDir`）。**可选**：缺省按 `<syncDir>/snapshots` 推导
     * （与 `SYNC_V2_LOCAL_SNAPSHOTS_DIR` 同源）。生产 env 上一定有它 —— 与 v1 `POST /restore`
     * 读的是同一个目录，两处不能各推一份。
     */
    readonly snapshotsDir?: string;
}
/**
 * 端口类型定义在 engine 侧（`src/sync/v2/engine/port.ts`）：那里实现它（`SyncV2Engine` 就 extends 它）。
 * 若定义留在本文件，engine 必须反向 import 路由，立刻成环
 * （`routes/sync-v2.ts → engine/snapshot-objects.ts → … → engine/port.ts → routes/sync-v2.ts`）。
 * 依赖方向固定为 route → engine；这里只 import 并 re-export，调用方（`routes/context.ts` 等）无需改。
 */
export type { SyncV2EnginePort };
/**
 * 从 env 解出数据面端口。**本构建恒为 `undefined`**：`RoutesEnv` 上没有 `syncV2Engine`，
 * v2 引擎模块也还不存在。
 *
 * 为什么做成可选成员而不是直接 `undefined`：接线那天只需要 env 上多一个成员，本文件
 * 一行不改；而「缺方法 / 形状不符」一律当未接线（不回退到半个端口 —— 半个端口的读数
 * 比没有读数更容易被当成真的）。
 */
export declare function resolveSyncV2Engine(env: SyncV2RouteEnv): SyncV2EnginePort | undefined;
/** 一轮消费的报告形状：字段口径归 runner，这里只镜像路由要原样带出去的几项。 */
export interface SyncV2RunReportView {
    readonly claimed: number;
    readonly succeeded: number;
    readonly failed: number;
    readonly retried: number;
    readonly stopped: 'idle' | 'limit' | 'aborted';
    readonly remoteMissing?: boolean;
    readonly notices?: readonly string[];
}
/**
 * `POST /sync/v2/run` 的宿主端口（`env.syncV2Run`，生产实现是 `createSyncV2RunHost`）。
 *
 * 为什么又是**结构类型**而不是 import 引擎模块：`engine/port.ts` 为了取本文件的
 * `SyncV2EnginePort` 已经 import 了这里，反向 import 立刻成环
 * （`assemble.ts` 文件头记着这条：`route-support → engine/port → routes/sync-v2 → route-support`）。
 */
export interface SyncV2RunHostPort {
    /**
     * 排任务。`trigger` 必须显式给：缺省落 `timer`（= 自动档）会把用户手动点的那一次
     * 当成无人值守同步，手动专属分区（sessions / workspaces / pluginData）就被剥掉了。
     */
    enqueue(intent: {
        readonly sections: readonly string[];
        readonly trigger?: 'manual' | 'timer';
        readonly direction?: 'pull' | 'push' | 'bidirectional';
    }): Promise<readonly {
        readonly id: string;
    }[]>;
    runOnce(options?: {
        readonly maxTasks?: number;
    }): Promise<{
        readonly kind: 'ran';
        readonly report: SyncV2RunReportView;
    } | {
        readonly kind: 'busy';
    }>;
    /** 中止当前正在执行的轮次（无阻塞，P1-11）。 */
    abort?(): void;
}
/**
 * 从 env 解出运行入口；缺成员一律当未接线。
 *
 * 不回退成「有 enqueue 就先接 enqueue」：只入队不消费的半个入口会让任务面板永远停在
 * 「排队中」，用户以为在同步 —— 半个入口比没有入口更容易被当成真的。
 */
export declare function resolveSyncV2RunHost(env: SyncV2RouteEnv): SyncV2RunHostPort | undefined;
/**
 * 探测失败 → 原因码。
 *
 * 超时单独成档（可重试，界面提示「稍后再试」），其余（ENOTDIR / EACCES / EIO）都是
 * 「读不出」—— 一条都不会退化成「没有状态文件」。
 */
export declare function reasonFromError(error: unknown): SyncV2UnavailableReason;
export declare function syncV2Routes(env: SyncV2RouteEnv): WebRoute[];
/**
 * 本组的路由声明（给 `src/routes/index.ts` 的 `buildRoutes` 用）。
 *
 * 接线已于 WS-G 收尾完成：`src/routes/index.ts` 里 `import { syncV2Routes }` 并
 * `...syncV2Routes(env),`（紧跟 `...syncRoutes(env),` 之后）。可达性由
 * `src/routes/sync-v2-wiring.test.ts` 逐条断言，不靠注释。
 *
 * 仍待队长裁决：`tests/route/route-fence.test.ts` 与 `tests/route/route-parity.test.ts`
 * 的硬编码计数（84 / 77）不在本组写作用域，加这 7 条后它们会报 91 / 84。
 */
export declare const SYNC_V2_ROUTE_PATHS: readonly string[];
