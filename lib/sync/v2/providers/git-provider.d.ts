import type { ContentHash, IntegrityVerdict, ProviderCapability, ProviderKind, ProviderProbeResult, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { GitAuthor, GitExecFn } from '../../git/git-transport.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
/**
 * git 网络子命令的低速上限参数。
 *
 * 与 v1 `src/sync/git/git-transport.ts` 里的同名常量**口径一致**（那边是模块私有、未导出，
 * 这里按同值重声明：模块私有不构成「v1 提供了该能力」，只能照抄口径，不能猜）。
 */
export declare const GIT_LOW_SPEED_ARGS: readonly string[];
/** 缺省提交作者（与 v1 保持一致的历史写法）。 */
export declare const GIT_DEFAULT_AUTHOR: GitAuthor;
/** 缺省对象根目录（工作副本内相对路径）。 */
export declare const GIT_DEFAULT_OBJECTS_ROOT = "objects";
/** v2 独立分支默认名：与 v1 默认分支物理隔离，避免老版本 `adopt` 白名单拒收 `objects/`。 */
export declare const GIT_V2_DEFAULT_BRANCH = "dsh-sync-v2";
/** 构造选项。 */
export interface GitProviderOptions {
    /** v1 工作副本根（由 `GitTransport` 管理，本 provider 只读写其中 objectsRoot） */
    workdir: string;
    /** 对象根目录（工作副本内相对路径），缺省 objects */
    objectsRoot?: string;
    /** 远端名，缺省 origin；显式传 '' 表示只本地提交不推送 */
    remote?: string;
    /** 分支名；缺省用工作副本当前分支 */
    branch?: string;
    /**
     * 是否在 `connect()` 时确保工作副本签出到 `branch`（不存在则建孤立分支 `--orphan`）。
     * 仅应在独立工作副本 / worktree 上开启，切勿在 v1 正在使用的共享工作副本上直接切走 HEAD。
     */
    isolatedBranch?: boolean;
    author?: GitAuthor;
    /** git 执行器（测试注入用），缺省 v1 `defaultGitExec` */
    exec?: GitExecFn;
    /** 单条 git 命令上限（毫秒），缺省 120_000 */
    timeoutMs?: number;
    signal?: AbortSignal;
    commitMessage?: string;
    id?: string;
}
/** git provider。 */
export declare class GitProvider implements SyncProvider, DetailedListing {
    readonly id: string;
    readonly kind: ProviderKind;
    readonly capabilities: ReadonlySet<ProviderCapability>;
    private readonly workdir;
    private readonly objectsRoot;
    private readonly remote;
    private readonly configuredBranch;
    private readonly isolatedBranch;
    private readonly author;
    private readonly exec;
    private readonly timeoutMs;
    private readonly commitMessage;
    private branch;
    private lastFetchAtMs;
    private signal;
    constructor(options: GitProviderOptions);
    /** 冻结方法无 signal 参数：取消通道挂在实例上。 */
    setSignal(signal: AbortSignal | undefined): void;
    /**
     * 所有工作副本操作都过这把锁（`connect` / `observe` / `preview` / 上传读取全走这里）。
     *
     * **等锁超时必须转成可重试形状**（SYNC-BUSY-02）：裸抛 `WorkdirLockError` 会让
     * `coordinator/errors.ts` 的 `classifyError` 把它归成 `permanent` —— `/run` 连一次重试机会
     * 都没有，`/diff` 也会折成 `state-unreadable`（「读不出」而不是「等一会儿」）。
     *
     * 映射到既有档位而不新造 kind：
     *  - `kind: 'timeout'` —— `classifyError` 对 `timeout` 直接判 `transient`（可重试）：
     *    等锁超时本来就是「过一会儿再试就好」的时间问题，不是配置错误；
     *  - `code: 'workdir-busy'` 原样保留 —— 客户端 `isWorkdirBusyError` 与 `/diff` 的 detail 靠它识别；
     *  - message 里也写明 `workdir-busy`，因为 `/diff` 折错误时可能只保留 message。
     *
     * 不改 `WorkdirLockError` 本身、不改 provider 的其它错误分类：非锁错误原样抛。
     */
    private withLock;
    /** 建立会话：确认工作副本是 git 仓库并解析分支；若存在远端则按需补齐 sparse cone 并快进同步。 */
    connect(): Promise<void>;
    /** 自检：仓库可读 + 远端是否配置。 */
    test(): Promise<ProviderProbeResult>;
    /**
     * 三态列表。
     *
     * - 对象根目录不存在 → `missing`（该工作副本从未同步过对象）；
     * - 对象根存在、前缀子目录不存在 → `ok([])`（这是**确知为空**，不是缺失）；
     * - 读目录报 ENOENT 以外的错 → `corrupt`（读不出 ≠ 空）。
     */
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    /** 冻结契约入口。 */
    list(prefix: string): Promise<RemoteObjectRef[]>;
    /** 读对象（走工作副本文件，不走 `cat-file`：v1 GitExecFn 的 stdout 是 string，二进制不安全）。 */
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
    /**
     * 写对象：落盘 → `git add` → `commit` → `push`。
     *
     * `opts` 按 §6.2 处理：本通道没声明 `conditional-write`，条件语义**不由 provider 承诺**，
     * 由 write-guard 的降级路径（写前核对 + 写后版本复核）承担，故这里不读 `opts`。
     */
    write(key: string, body: Uint8Array, opts?: {
        ifMatch?: string;
        ifNoneMatch?: string;
    }): Promise<RemoteObjectRef>;
    /** 删对象：删除 → 暂存删除 → 提交 → 推送。 */
    remove(key: string, opts?: {
        ifMatch?: string;
    }): Promise<void>;
    /** 版本：该路径最后一次提交的 sha（真正的对象级版本）；HEAD 里没有该路径则无版本。 */
    getVersion(key: string): Promise<string | undefined>;
    /** 端到端复核（R-02）。 */
    checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
    /** 逻辑 key → 绝对路径（并防越界）。 */
    private absOf;
    /** 暂存 + 提交；「没有改动」按成功处理（内容相同＝已经是目标状态）。 */
    private stageAndCommit;
    /** 推送（关闭远端时跳过）。 */
    /** 确保工作副本签出到目标隔离分支（不存在则跟踪远端或创建孤立分支，不携带 v1 分支根目录）。 */
    private ensureIsolatedBranch;
    private push;
    /** BUG-26：push 失败后回滚未推送的本地提交，恢复工作副本到 push 前状态。 */
    private rollbackUnpushedCommit;
    /** 执行 git（网络子命令自动加低速上限）；非 0 退出抛出分类后的错误。 */
    private git;
    /** 执行 git 并容忍失败（用于探测类命令）。 */
    private tryGit;
    /** git 非 0 退出 → 分类错误。 */
    private gitFailure;
    /** 文件系统失败 → 分类错误。 */
    private fsFailure;
    /** 取消检查。 */
    private throwIfAborted;
}
