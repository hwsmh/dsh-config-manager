import { type ServiceGetter } from '../../core/host-service.ts';
import { type MsgFunc } from '../../core/messages.ts';
import type { SessionMoveResult, SessionParentRelation, SessionRewriteResult, SessionStoreFacade } from '../../core/types.ts';
import { type Logger } from '../../utils/logger.ts';
export declare class DshSessionStoreFacade implements SessionStoreFacade {
    private readonly ctx;
    /** DSH 缺省会话根（配置改过时只影响快路径命中率，慢路径仍正确） */
    private readonly root;
    /**
     * 插件数据根（`<DSH_HOME>/dsh-config-manager`）—— **只**用于归位失败的诊断落盘。
     * 权威状态仍在 DSH（工作区注册表 / 会话存储），这里绝不旁路写任何 DSH 数据。
     */
    private readonly dataDir;
    /**
     * 父子关系的短 TTL 缓存（见 `PARENT_RELATIONS_CACHE_TTL_MS`；同 key 并发合并成一次列举）。
     * F-1 后**只缓存成功结果**：列举失败/形状识别失败会让 `parentRelations()` 抛错，
     * 而 ttl-cache 的语义是「失败不缓存」→ 下一次调用立刻重试（行为见 utils/ttl-cache.ts）。
     */
    private readonly parentRelationsCache;
    /**
     * 宿主日志（F-1）：会话存储的形状异常/列举异常必须**响亮**（绝不退化成空结果），
     * 缺省不注入时用一个只输出 warn/error 的本地记录器（测试构造三参即可，行为不变）。
     */
    private readonly log;
    /** 文案翻译器（F-1 的形状异常诊断走字典，禁止硬编码用户可见字符串） */
    private readonly msgFunc;
    /**
     * 目录规范化（t10）：工作区归位第 ③ 档的**回落**比较用。
     *
     * 缺省 = `node:fs/promises` 的 `realpath`（与 DSH 的 `realpathNormalize` 同一套系统调用）；
     * 可注入是为了让「大小写/短名/分隔符不同」这条判定能被**确定性**单测覆盖（不依赖真实盘符/短名）。
     */
    private readonly realpath;
    constructor(ctx: ServiceGetter, homeDir: string, msg?: MsgFunc, log?: Logger, realpath?: (path: string) => Promise<string>);
    /**
     * 回退到稳定边界的**子会话**（S3：工作区 + 会话回滚）。
     *
     * 走 **DSH 自己的 fork 路径**：`ctx.get('sessionController').fork({ sessionId, atSeq })`
     * （宿主 `SessionController.fork` → `SessionCommandController.fork`；惰取服务，**绝不**属性访问
     * `ctx.sessionController` —— 未声明 inject 时属性访问会抛错并致宿主启动崩溃）。
     *
     * 为什么**必须**走它、而不能直接调底层 `SessionStore.fork`（真机 2026-10-12 定案）：
     *  · 官方路径用 `ctx.agents.create(...)` 建子会话 ⇒ 子会话有 agent、**会落盘**、id 是 uuid；
     *    它**会尝试**挂回工作区，但只按「成员/血缘」两档解析（见 `attachChildToParentWorkspace` 的
     *    事实锁定）——解析不到就**不归位**；
     *  · 底层 `SessionStore.fork` 只在内存 store 里造一条会话记录（id 还是进程内计数 `session-1`），
     *    没有 agent、没有持久化 ⇒ 用户回退后想继续对话时，宿主 `resolve → resume →
     *    sessionQuery.observeSession` 在磁盘上找不到它，界面直接报
     *    `resume failed for session "session-1": SessionPersistenceNotFoundError`（用户截图 2026-10-12）。
     *
     * 契约：**任何异常与任何形状不符都收成 `{ error }`**，调用方必须如实结构化降级
     * （`fork-failed` 等），绝不静默假装成功。
     *
     * **唯一的例外（t16）：官方 fork 的 attach 失败不算 fork 失败。** 那时 `SessionCommandController.fork`
     * 已经建好子会话（uuid + 落盘），只是 `workspace.attachSession` 抛了错 —— 它把整件事报成
     * `session/workspace-attach-failed`（细节带 childId）。旧实现把它整体收成 `{ error }` ⇒ 引擎报
     * fork-failed ⇒ 用户看到「回退失败」，而磁盘上却多出一条「未分组」的子会话。现在：
     * 从错误里**按 DSH 客户端同款字段**取回 childId（见 workspaceAttachFailureChildId），
     * 取到 ⇒ 不再报失败，改由 attachChildToParentWorkspace 兜底归位；取不到 ⇒ 保持现状报失败。
     *
     * 工作区归位：官方能解析到工作区时它已经写过（本方法只复核）；解析不到（官方缺同目录档）才由
     * attachChildToParentWorkspace 兜底写。**归位失败一定带具体理由**：日志留痕 + warning 串
     * 形如 `workspace-attach-failed:<reason>`（core 落成 `rollback.guidance.sessionNotAttached` 如实上屏）。
     */
    forkSession(sessionId: string, boundarySeq: number): Promise<{
        childSessionId: string;
        warning?: string;
    } | {
        error: string;
    }>;
    /**
     * 把 fork 出来的子会话挂回**原会话所属工作区**（只读匹配 + 官方写 + 复核）。
     *
     * 三档判定，每一档都只相信 DSH 自己的成员语义（真正的成员判据是
     * “子会话 header 的 canonical cwd === 工作区 path”，`attachSession` 落盘前会再复核一次）：
     *  ① **直接命中**：某工作区的 `sessionIds` 含原会话 —— 与 DSH `forkWorkspace` 第一档同口径；
     *  ② **血缘**：原会话是子代理会话时，它的**祖先**才在某个工作区里 —— DSH `forkWorkspace`
     *     对 `origin === 'subagent'` 正是沿 `parentSession` 链上溯（有环保护 + 深度上限）；
     *  ③ **同目录**：子会话 header 的 cwd 与某工作区的 `path` 指向**同一个目录** —— 这正是 DSH 的成员判据本身。
     *     目录同一性**由 DSH 判定**：优先 `workspaceRegistry.resolveByPath(cwd)`（异步、按注册表同一套
     *     realpath 规范化、目录不存在直接在 realpath 阶段拒绝）；拿不到该方法才回落「双端 realpath +
     *     win32 大小写折叠」。**绝不**用未归一化的裸字符串比较 —— 真机 2026-10-12 的根因正是它：
     *     工作区 path 经 `realpathNormalize`、会话头 cwd 是原样字符串，Windows 上大小写 / 短名 / 分隔符任一
     *     不同即判不相等 ⇒ 三档全落空 ⇒ 子会话永久停在「未分组」，且失败被吞成布尔、一直不可见。
     *
     * **官方 fork 是否已自带归位（要求 D 的事实锁定，依据 DSH 源码）**：
     *  · `dsh-api-session-controller/lib/index.js` 的 `SessionCommandController.fork` 会先调
     *    `forkWorkspace(source.header)`（L802）再 `workspace.attachSession(childId)`（L829-836），
     *    attach 失败时抛 `session/workspace-attach-failed`（错误细节带 childId）；
     *  · 但 `forkWorkspace`（L1036-1045）**只有两档**：`sessionIds` 直接命中、`origin==='subagent'` 时沿
     *    祖先上溯 —— **没有同目录档**；两档都落空就返回 undefined ⇒ 官方**不归位**（本机现场：
     *    父会话不属于那 8 个工作区中的任何一个，于是每次回退都留下「未分组」的子会话）。
     *  结论：官方能解析到工作区时**它已经写了**，本兜底只补最后一道复核（`already-attached`）；
     *  官方解析不到（缺同目录档）才由本兜底的 ③ 档写 —— **不重复写、也不两处都写**。
     *
     * 任一档写失败（工作区目录已不存在 / cwd 对不上 / 形状不符）**只换下一档继续找**；三档都拿不到才返回带
     * **具体理由**的失败（调用方经 warning 通道如实上屏 + 日志留痕）—— **绝不猜、也绝不假装已归位**。
     */
    private attachChildToParentWorkspace;
    /**
     * 读一次注册表列举：形状不符（没有 list / 返回非数组）与抛错**分开**报，绝不吞成一个 false。
     */
    private registryRecordsOf;
    /** 列举里第一个 `sessionIds` 含该会话的工作区记录（形状不符一律跳过，绝不猜）。 */
    private workspaceRecordWithMember;
    /**
     * 对一条工作区记录调官方 `attachSession(childId)`，并返回**具体理由**（绝不静默返回 false）。
     *
     * `attach` 必须 `.call(record, ...)` 保留 receiver（实体方法内部用 `this.host` / `this.record`）。
     * 两种失败**分开**：记录上根本没有 `attachSession`（形状不符，未发起任何写）vs 真的抛错（写被拒）。
     */
    private attachChildTo;
    /**
     * ③ 档：cwd 指向的**已注册工作区**记录（目录同一性由 DSH 判定，绝不裸字符串比较）。
     *
     * 优先 DSH 自己的 `resolveByPath(cwd)`：
     *  · 它按注册表同一套 realpath 规范化（Windows 大小写 / 短名 / 分隔符差异都能对上）；
     *  · **目录不存在时它在 realpath 阶段拒绝** —— 那正是「目录不存在」的判定，如实转成 `directory-missing`；
     *  · 目录存在但不属于任何工作区 → 返回 undefined（`no-workspace-for-cwd`）；
     *  · 返回的工作区实体自带 `attachSession`，直接用它（就是 DSH 判定的那一个目录，不需要再按字符串回查）。
     * 拿不到该方法（老宿主 / 形状不符）才回落 {@link resolveWorkspaceByCwdFallback}。
     */
    private resolveWorkspaceByCwd;
    /**
     * ③ 档回落（`resolveByPath` 不可用）：**双端** realpath + win32 大小写折叠比较。
     *
     * 两侧都必须 realpath 过才比：cwd 侧失败 = 目录不存在（`directory-missing`）；工作区侧失败 =
     * 该工作区目录已不在（**跳过它**，不猜「像同一个」）。
     */
    private resolveWorkspaceByCwdFallback;
    /**
     * 归位后的**复核**（要求 C）：`list()` 里该工作区的 `sessionIds` 是否真的包含子会话。
     *
     * 为什么必须复核：`sessionIds` 由 DSH 按 `sessionPath(id) === record.path` 过滤（dsh-workspace
     * 实体 getter），是「这个会话到底归没归位」的**最终判据**；attach 返回成功只代表那次写调用没抛错。
     * 复核不通过一律按失败处理并给出理由 —— **不许报成功**。
     */
    private verifyChildAttached;
    /**
     * 从**活的**会话存储沿 `parentSession` 上溯祖先 id（不含起点；有环保护与深度上限）。
     *
     * 读不到会话 / 读不到 header / 形状不符一律停在这一层返回已收集的祖先 —— 这是只读探测，
     * 宁少不猜（DSH 官方用 `sessionQuery.traceSession`；这里只依赖 `sessions.get(id).header`）。
     */
    private ancestorSessionIds;
    /**
     * 会话 cwd 的**多源**读取（活会话 → 宿主会话存储列举）。
     *
     * 为什么不能只读活会话（真机 2026-10-17 根因之一）：旧实现只看 `ctx.get('sessions').get(id)`，
     * 拿不到就整体放弃归位 ⇒ fork 出来的子会话停在侧栏「未分组」。而 DSH 自己的读法有**磁盘回落**
     * （`dsh-workspace` 的 `readSessionHeader`：活会话 → `sessionPersistence.list()` 的 header 缓存），
     * 本方法与该回落同源，绝不猜路径、绝不拿父会话目录以外的任何东西凑数。
     *
     * 失败时返回**具体细节**（哪个来源、为什么），由调用方拼进诊断；绝不静默成 undefined。
     */
    private sessionCwdOf;
    /**
     * 归位失败的**诊断落盘**（一行 JSON，追加写）。
     *
     * 为什么需要：桌面版 DSH 的宿主 stdout 不落盘 ⇒ 用户界面上只有「未挂回原工作区」这句，
     * 具体理由（registry 拿不到 / attach 被拒 / cwd 读不到 / 复核不过）谁都看不到，
     * 「为什么会进未分组」于是长期不可排查。这里只记 id、理由码与路径来源，**不含任何凭据**。
     * 落盘失败绝不升级成回退失败（诊断是旁路，不是回退的一部分）。
     */
    private recordAttachDiagnostic;
    /**
     * 活会话 header（`ctx.get('sessions').get(id).header`）。
     *
     * 形状不符（服务未挂载 / 会话不活）返回 undefined —— 与 DSH 的 `readSessionHeader` 第一优先
     * 同源（它也是先看活会话，再看落盘列举）；这里不做落盘回落，避免把「文件系统上的旧 header」
     * 当成「这次 fork 的孩子」。
     */
    private liveSessionHeader;
    /**
     * 按**相对会话根**的目录搬迁会话目录（issue #45 ④ 导入期归位）。
     *
     * 与 `moveSession` 同一套安全约束，区别只在「怎么找到目录」：这条**不依赖会话存储的解析接口** ——
     * 刚导入完、位置还与 header 不一致时，存储的 list/解析会抛错（DSH 的 corrupt session log），
     * 只有按路径搬这一条路可用。
     */
    relocateDir(sessionDirRel: string, targetProjectKey: string): Promise<SessionMoveResult>;
    /**
     * 按**路径**改写一个会话目录下全部 generation 的首帧 cwd（导入期跨机映射用，issue #45）。
     *
     * 与 rewriteCwd 的区别：这条不依赖会话存储的解析接口（导入刚写完时那里可能是坏的），只认路径。
     * 安全序列与在线改写完全一致（utils/session-log.ts 的 rewriteSessionLogDir）：只换第 1 帧、
     * 尾部逐字节流式拷贝、发布前自检、失败回滚其它 generation。
     */
    rewriteLogDir(sessionDirRel: string, newCwd: string): Promise<SessionRewriteResult>;
    /** 相对会话根的目录 → 绝对目录（越界 / 含 .. / 空一律 undefined，绝不拼出会话根之外的路径）。 */
    private sessionDirFromRel;
    /**
     * 只读：从会话日志**字节**里取出首帧 header 的 cwd（issue #45 ④ 导入期校验用）。
     * 解不出来（非 zstd / 首帧不完整 / 非单行 JSON / 无 cwd）→ undefined：调用方按「无法判定」处理，绝不猜。
     */
    readLogCwd(bytes: Uint8Array): string | undefined;
    /** 搬迁实现（绝对目录；目标段白名单 + 不覆盖 + 锁文件 + 搬后自检失败回滚）。 */
    private relocateDirAbsolute;
    /**
     * 让工作区注册表重新索引某个会话的 header（改写后**必须**调用）。
     *
     * 为什么需要：注册表在启动时就把所有已存储会话的 header 缓存进内存，`attachSession`
     * 走的正是这份缓存 —— 改写磁盘后若不刷新，校验用的仍是旧 cwd（在目标机不解析）而必然失败。
     *
     * 实现依赖 DSH `WorkspaceRegistry` 的 `indexHeader`（d.ts 标为 private，运行时可调用）：
     * 这是本功能对 DSH 内部唯一的越界点，**刻意只用一个方法、且永不整体重建索引**
     * （整体重建 replaceHeaderIndex 会清空 sessionPaths，可能连带隐藏本进程的活跃会话）。
     * 不可用/失败 → 返回 false，由调用方如实标注「需重启 DSH 后再执行一次归位」。
     */
    reindexSessionHeader(sessionId: string): Promise<boolean>;
    /**
     * 列举宿主会话存储并**把两种元素形状归一**（F-1 唯一入口）。
     *
     * 返回 `ok:false` 的两种情形必须被调用方**响亮处理**（记日志 + 抛错/明确失败返回）：
     *  - `unavailable`：服务或 `list()` 不可用（抛错 / 返回非数组）；
     *  - `shape-unknown`：有元素、但**一个都解析不出 id**（宿主形状既不是 handle 也不是 legacy）。
     * 这两种**绝不**降级成「本机没有会话 / 没有父子关系」的空结果 —— 那正是 F-1 的真机事故。
     * 元素**部分**认不出时保留已认出的并记一条警告（部分可用比全丢好，但必须可见）。
     */
    private listSessionElements;
    /**
     * 本机会话的父子关系（子会话 id → 父会话 id）。
     *
     * 实现走 DSH 会话存储的列举（与 `session/list` 同一数据源）：只取 header 的 `parentSession`，
     * 不解析任何日志字节 —— 让「导出父对话时连带子代理会话」不为此读一遍整棵会话树。
     * 字段名以磁盘 header 为准（`parentSession`，两种写法都认；DSH 的 RPC 投影才改名为 `parentSessionId`）。
     * 元素形状按 **API 形状探测**归一（handle 的 `element.header` 与 legacy 的平铺字段都认，F-1）。
     *
     * 失败语义（F-1，**不得放宽**）：
     *  - 服务**未接线** → 空 Map（确定性事实：宿主没有会话存储，不是读失败）；
     *  - 列举失败 / 元素形状一个都认不出 → **抛错**（带明确原因）。绝不返回空 Map ——
     *    空 Map 会进 5 s TTL 缓存，且让「本机一条父子关系都没有」与「读不出来」无法区分，
     *    「导出子代理会话连带父对话」就会再次静默失效。调用方各自有回退路径（见 `loadParentRelations`）。
     */
    parentRelations(): Promise<Map<string, SessionParentRelation>>;
    /** 真正列举一次 DSH 会话存储（语义见 `parentRelations()`；本方法不做缓存） */
    private loadParentRelations;
    private exists;
}
