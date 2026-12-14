/**
 * Sync 2.0 只读端点的「读不出 / 读得慢」判定（SYNC-LOCK-05）。
 *
 * 为什么单独成模块：判据只能有一份，而且要能被单测直接喂假错误。留在 `src/routes/sync-v2.ts`
 * 里既导不出（那个文件是路由注册点，不该为测试开口子），也会让「按类型判超时」与
 * 「按 message 兜底」混在两处。
 *
 * 背景（真机）：外层 `PROVIDER_READ_TIMEOUT_MS` 与内层 `DEFAULT_SYNC_TIMEOUT_MS` 同为 120 s，
 * 外层打不赢内层；内层 abort 先冒出来时带的是 `AbortError` / `ERR_CANCELED`，旧的 message
 * 白名单认不出，于是被说成 `state-unreadable` —— 用户看到「读不出」而不是「太慢」，
 * 这两句话的处置方向完全相反（前者要查权限/盘面，后者只要再点一次）。
 */
import type { SyncV2UnavailableReason } from '../ui/sync-v2/availability.ts';
/**
 * 兼容兜底用的三条 timeout message —— `src/routes/sync-v2.ts` 的 `TIMEOUT_MESSAGES` 逐字副本。
 *
 * 它们是 message 判据时代留下的**兼容通道，不是判据**。接线后应把 `sync-v2.ts` 里那份
 * 作为第二参数传进来（保持单一真相），或在这条分支被证明无用时直接删掉。
 */
export declare const LEGACY_TIMEOUT_MESSAGES: readonly string[];
/**
 * 失败 → `SyncV2UnavailableReason`。**判定顺序写死**，改动即改变用户看到的处置：
 *
 * a) 沿 `cause` 链（最多 4 层）与 `AggregateError.errors`（一层成员）逐层找「超时形状」，
 *    命中即 `timeout`。**为什么要走链**：`port.ts` 的 `wrapSourceError` 把
 *    `SyncTransportError{kind:'timeout'}` 重写成 `SyncV2EngineError('diff-source-failed')`，
 *    只把原错误挂在 `cause` 上 —— 不看链，`/diff` 的 120 s 误报就永远修不掉。
 * b) `AbortError` / `ERR_CANCELED` 同样算超时。**依据**：这条只读取值路径上的 abort
 *    只由**内层预算**触发（`src/sync/transport.ts`、`git-transport.ts`、`git-provider.ts`
 *    三处同值 120 s）；用户点「取消」走 `/runs/cancel`，不经过本路径。
 * c) message 命中兼容文案（或含「超时」）→ 超时。**兼容兜底，不是判据**。
 * d) 其余一律 `state-unreadable`：ENOTDIR / EACCES / EPERM / EIO / manifest 解析失败 /
 *    远端 423（transport 归 `kind:'conflict'`，与本地的写入门无关）/ 非 Error 值。
 *
 * `legacyTimeoutMessages` 可注入，便于接线后把 `sync-v2.ts` 的那份传进来，避免两处常量漂移。
 */
export declare function classifyUnavailableReason(error: unknown, legacyTimeoutMessages?: readonly string[]): SyncV2UnavailableReason;
/**
 * 「读不出」的**机器可读**细节（SYNC-DATA-02 判据，A 案）。
 *
 * 判据顺序写死：
 *  1. **有 `code`** → 只认码。形状合法（errno 大写或 kebab 小写）原样返回；形状不合法
 *     （像路径 / 像整句）返回 `null` —— **不回退 message**：码本身就不干净时，message 只会更脏。
 *  2. **没有 `code`** → 才走 message 形状门（`safeMessageFragment`）。
 *
 * 为什么允许 message 兜底：既有契约要求 detail「说明原因」（`sync-v2.test.ts` 的
 * `sqlite: disk I/O error` 就是这种形状），而那种 message 完全不含路径。
 * 为什么门要按 token 判：`I/O` 里的斜杠是词内斜杠，按「含 `/` 就拒」会把真实样例全拦掉；
 * 路径的必现特征是 **token 边界**（空白前）或盘符/反斜杠，不是斜杠本身。
 */
export declare function describeUnreadableDetail(error: unknown): string | null;
/**
 * 远端差异读取（认 provider 的只读端点）的**外层**预算目标值。
 *
 * 为什么从 120 s 抬到 150 s：内层 `DEFAULT_SYNC_TIMEOUT_MS` 也是 120 s
 * （`src/sync/transport.ts`，git / webdav / git-provider 三处同值）。外层与内层同刻到点是竞态，
 * 谁先 reject 不确定；内层先到时冒出来的是 `AbortError` / `ERR_CANCELED`，外层据此只能说
 * 「我这边没超时」。把外层抬到高于内层，才能让「慢」这件事由**内层预算**先定性。
 *
 * 30 s 余量的依据（收尾实测）：内层 120 s abort 之后，git 通道要 kill 子进程再落盘，`< 10 s`；
 * webdav 只需中断 fetch 并收尾，`< 5 s`。30 s ≈ 3 倍最长收尾时间，留足竞态余量；
 * 总时长只比原值多 25%，仍是「卡死」的可判定上限。
 *
 * **禁止反过来收紧内层**：`webdav-transport.test.ts:882` 的 `>= 120_000` 断言原样保留 ——
 * 内层预算决定「单次传输最多等多久」，为外层好看而缩短会误杀正常的大包上传。
 */
export declare const PROVIDER_READ_TIMEOUT_TARGET_MS = 150000;
