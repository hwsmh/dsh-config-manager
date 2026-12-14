/**
 * dsh-config-manager — host half.
 *
 * Mounts the backup / export / import engine (src/core Exporter + Importer
 * three-stage flow) behind the `/api/dsh-config-manager/*` route family that
 * the browser half (`./client`) calls, and wraps the real DSH host services
 * into the engine's `HostContext` facade (src/core/types.ts):
 *
 *   ctx.settings           -> SettingsFacade      (@deepseek-ai/dsh-settings)
 *   ctx.credentials        -> CredentialsFacade   (@deepseek-ai/dsh-credentials)
 *   ctx.plugins            -> PluginsFacade       (官方 dsh plugin CLI 通道 + profile 文件，
 *                                                  见 src/core/plugin-cli.ts)
 *   ctx.workspaceRegistry  -> WorkspaceFacade     (@deepseek-ai/dsh-workspace)
 *   ~/.dsh/cordis.patch.yml-> PatchFileFacade     (js-yaml; home 层 + profiles/<p>/ 层)
 *   ctx.skills             -> SkillStoreFacade    (@deepseek-ai/dsh-skill 注册表，技能备份用)
 *   $DSH_HOME files        -> FileSystemFacade    (node:fs, home-relative)
 *   resolveDshHome()       -> homeDir             (@deepseek-ai/dsh-home-paths)
 *
 * Security posture (mirrors the verified @linxin666/dsh-ssh@0.1.12 routes):
 *  - the trust fence is installed once in the kit (loopback/same-origin → 403, method
 *    allowlist → 405); it — not the DSH cookie — is the auth boundary: DEVELOPERS.md §认证边界;
 *  - uploads/exported ZIPs are staged under $DSH_HOME/dsh-config-manager/{tmp,exports}
 *    and every `path`/`zipPath` reference is confined to those roots;
 *  - the encryption password is in-memory only: used to derive the AES-256-GCM
 *    key for secrets.enc, never written to any file, manifest, or log;
 *  - the import execute endpoint refuses to run without `confirm: true`
 *    (core ImportNotConfirmedError safety valve).
 *
 * Optional services are read with ctx.get() at call time (never injected), so
 * the engine keeps working in profiles without the web-only workspace
 * service; hard dependencies are the core `settings`/`credentials` services
 * present in every profile. Plugin install/list no longer depend on the
 * web-only pluginMarketplace/pluginInventory services: both go through the
 * official `dsh plugin --profile <name>` CLI (pnpm forwarder) and read the
 * profile's package.json / node_modules directly.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { RouteEnvInferred } from './routes/context.ts';
export type { RouteEnvInferred };
import { type MsgFunc } from './core/messages.ts';
import { runDshPlugin } from './core/plugin-cli.ts';
import { type CredentialsFacade, type FileSystemFacade, type HostContext, type PatchFileFacade, type PluginInfo, type PluginsFacade, type SessionStoreFacade, type SettingsFacade, type SkillStoreFacade, type WorkspaceFacade } from './core/types.ts';
import { DshFileSystemFacade } from './adapters/host/fs-facade.ts';
import { DshSessionStoreFacade } from './adapters/host/session-store-facade.ts';
import { DshPatchFileFacade } from './adapters/host/patch-file-facade.ts';
import { type MutationLockPort } from './utils/env-lock.ts';
import { type ConfiguredSecretPatterns } from './security/secret-scanner.ts';
import { type Logger } from './utils/logger.ts';
export { ROUTE_TIMEOUT_MS, REVIEW_KINDS, SYNC_CREDENTIAL_REF, SYNC_ENCRYPT_PASSWORD_REF_PREFIX, SYNC_DECRYPT_PASSWORD_REF_PREFIX, SYNC_WEBDAV_CREDENTIAL_REF, SyncRouteError, buildAutosyncStatus, buildAutosyncStatusByChannel, buildFileDiffBody, buildRestoreBody, credentialRef, decryptErrorText, executeRestorePlan, extractSyncSections, extractSyncSessions, isAutosyncInterval, isControlledPath, isGitHubAuthMissing, isToolchainChangeItem, makeRestoreExecutor, parseMeForm, planToConfirmItems, safeCredentialRef, sessionHealthNextSteps, syncPasswordRef, tryDecryptCredentials, withTimeout, writeProfileError, writeRequestBodyToFile, writeSyncRouteError } from './routes/route-support.ts';
export type { AutosyncStatusResponse, BuildFileDiffBodyResult, BuildRestoreBodyResult, RestoreExecutor, SyncConfirmItem } from './routes/route-support.ts';
/** Stable cordis plugin name — must match the cordis.patch.yml row id. */
export declare const name = "config-manager";
/** Services required before the engine can mount (present in every profile). */
export declare const inject: string[];
/** Plugin version, kept in sync with package.json ("version"). */
export declare const PLUGIN_VERSION = "0.15.0";
/**
 * Star 引导弹窗指向的 GitHub 仓库（用户引导点 Star 的目标）。
 * 与 package.json 的 repository 字段保持一致；界面不可改（硬编码，参照
 * 「一键上传」目标仓库先例）。仅在 GET /star-prompt 响应中返回，供弹窗按钮跳转。
 */
export declare const STAR_PROMPT_REPO_URL = "https://github.com/xiajiajun516/dsh-config-manager";
/**
 * 内置 GitHub OAuth App 的 client_id（「使用 GitHub 登录」device flow 缺省值）。
 * Client ID 是公开标识（GitHub 官方明确非机密）：内置后所有安装者开箱即用，
 * 无需各自注册/配置 OAuth App；token 仍按用户私有（各自授权、各自存 credentials）。
 * 插件配置的 githubClientId 优先于本默认值（换自有 App 时覆盖）。
 */
export declare const DEFAULT_GITHUB_CLIENT_ID = "Ov23liq4i7n8UsylGRfb";
/** Plugin config (composition entry); the loader applies it as-is. */
export interface Config {
    /** Master switch; defaults to true. */
    enabled?: boolean;
    /** Data root override; defaults to $DSH_HOME/dsh-config-manager. */
    dataDir?: string;
    /** 管理的 profile 名（插件依赖读写/安装目标）；缺省取启动参数 --profile，再缺省 'web'。 */
    profile?: string;
    /**
     * GitHub OAuth App 的 client_id（「使用 GitHub 登录」device flow）。
     * 缺省使用内置 DEFAULT_GITHUB_CLIENT_ID（公开标识，开箱即用）；
     * 显式配置可覆盖（换自有 OAuth App 时）。
     */
    githubClientId?: string;
    /**
     * GitHub OAuth App 的 client_secret（confidential app 必需；public app 可省略）。
     * 只存在于宿主进程：device flow 轮询时由宿主直接发送给 GitHub，绝不回传浏览器/日志。
     */
    githubClientSecret?: string;
    /**
     * pluginFiles 分区：额外白名单文件（相对 ~/.dsh 根的单文件名或子路径）。
     * 与默认白名单（dsh-ssh.json、pet.json）合并；用于精确指定要随导出携带的插件配置文件。
     */
    pluginFiles?: string[];
    /**
     * pluginFiles 分区：约定的插件配置目录（相对 ~/.dsh 根，如 'plugin-config'）。
     * 导出时递归收集该目录下所有文件（按相对 ~/.dsh 根的路径写回），实现「往目录放文件即自动随备份携带」。
     */
    pluginFilesDir?: string;
    /**
     * F2 个人隐私规则（对齐 dsh-packer config.personalPatterns）：个人化敏感字段名 /
     * 引用字段 / 值形状模式，由部署者注入（个人昵称、本机用户名等），不进开源代码。
     * 未配置时扫描器行为与默认完全一致。
     */
    personalPatterns?: ConfiguredSecretPatterns;
}
/**
 * 本文件保留的 7 条路由的路径（被源码级守卫按文件窗口钉住，见下方 routesList 注释）。
 *
 * 其余 86 条路由的路径**声明在各自的组文件里**（src/routes/*.ts 的 endpoint({ path, methods })）——
 * 新增一条 API 只需那一条声明，不再有「常量表 + 路由对象」两处要同步。
 */
export declare const API: {
    readonly status: '/api/dsh-config-manager/status';
    readonly export: '/api/dsh-config-manager/export';
    readonly exportPreview: '/api/dsh-config-manager/export-preview';
    readonly analyze: '/api/dsh-config-manager/analyze';
    readonly plan: '/api/dsh-config-manager/plan';
    readonly crash: '/api/dsh-config-manager/crash';
    readonly rescue: '/api/dsh-config-manager/rescue';
};
/**
 * 定位「本机 DSH」的候选 `@deepseek-ai/dsh/package.json`（只读，**顺序就是真伪顺序**）。
 *
 *  ① `profileContext.installAnchor` —— 拉起本宿主的那份 `@deepseek-ai/dsh/package.json`。
 *     Desktop 从 `app.asar` 内加载运行时（0.2.0-rc.2），**磁盘上其它任何位置都没有它**；
 *  ② 当前档案自己的依赖树 `<home>/profiles/<profile>/node_modules/...`；
 *  ③ `<home>/profiles/node_modules/...`（pnpm hoisted 树）与 <home>/profiles/web/...。
 *
 * 为什么不能用 ③ 打头（原实现的 bug）：那棵树是 web 档案装出来的 **hoisted 副本**，
 * 真机上它是 0.1.5-rc.1，而 Desktop 实际跑的是 0.2.0-rc.2 —— 「关于」页与导出 manifest
 * 的 DSH 版本因此整个报错版本号。会话格式版本（`resolveSessionFormatVersion`）共用同一份候选。
 */
export declare function dshPackageJsonCandidates(home: string, profile?: string, installAnchor?: string | null): string[];
/** 当前真正在跑的 DSH 版本（只读；候选顺序见 `dshPackageJsonCandidates`）。 */
export declare function resolveDshVersion(home: string, profile?: string, installAnchor?: string | null): string;
/** 包名 → patch 行 id slug（仿 marketplace ensureRow）：去 @、非法字符→-、连续-合并、去首尾-。 */
export declare function slugOf(name: string): string;
/** 某 patch 行（raw）是否激活了指定包名（兼容单行与 insert 块成员）。 */
export declare function patchRowActivates(raw: unknown, name: string): boolean;
/**
 * 非 bundle 插件安装成功后，幂等补 profile cordis.patch.yml 激活行
 * （{id: pm-<slug>, name: <pkg>}，仿 marketplace ensureRow）。bundle 包不写行
 * （CLI 的 reconcile 已维护 dsh.profile.bundles）。
 *
 * 第 4 参 `profile`（issue #71）：patch 的层身份是**相对 homeDir 的路径**，
 * 目标层 = `profiles/<profile>/cordis.patch.yml`。省略时按缺省档案名（web）—— 兼容旧调用方。
 */
export declare function ensureActivationRow(patchFile: PatchFileFacade, pkgDir: string, pkg: string, profile?: string): Promise<void>;
/**
 * Plugins facade：官方 dsh plugin CLI 通道（任何 profile 可用）+ profile 文件
 * 实时清单 + 非 bundle 插件激活行幂等补写。不再依赖 web 专用
 * pluginMarketplace / pluginInventory 服务。
 *
 * 导出 + runner 可注入：M5 单测用 mock runner 验证「无 marketplace 时 install
 * 走 CLI 通道」的行为契约，不触发真实子进程；生产路径默认参数不变。
 */
export declare class DshPluginsFacade implements PluginsFacade {
    private readonly homeDir;
    private readonly profile;
    private readonly patchFile;
    private readonly msg;
    private readonly runner;
    constructor(homeDir: string, profile: string, patchFile: PatchFileFacade, runner?: typeof runDshPlugin, msg?: MsgFunc);
    listInstalled(): Promise<PluginInfo[]>;
    install(pkg: string, target?: string, signal?: AbortSignal): Promise<{
        needsRestart: boolean;
        installedVersion?: string | null;
    }>;
    /** 卸载插件（issue #132）：走官方 CLI `dsh plugin remove`，不自己改 package.json、也不补对账。 */
    uninstall(pkg: string, signal?: AbortSignal): Promise<{
        needsRestart: boolean;
    }>;
}
export { normalizeListedSession, sessionPersistenceShapeOf, workspaceAttachFailureChildId, workspaceAttachWarningOf } from './core/host-session-shapes.ts';
/** 会话存储门面已下沉到 ./adapters/host/session-store-facade.ts（体量棘轮）；此处再导出保兼容。 */
export { DshSessionStoreFacade };
/** Patch 文件门面已下沉到 ./adapters/host/patch-file-facade.ts（体量棘轮）；此处再导出保兼容。 */
export { DshPatchFileFacade };
/** File facade over $DSH_HOME, confined to the home root. */
/** `FileSystemFacade` 宿主实现已下沉到 ./adapters/host/fs-facade.ts（体量棘轮）；此处再导出保兼容。 */
export { DshFileSystemFacade };
/** The engine's HostContext over real DSH services. */
export declare class ConfigManagerHostContext implements HostContext {
    readonly platform: string;
    readonly arch: string;
    readonly homeDir: string;
    readonly dshVersion: string;
    readonly profile: string;
    /** profile 目录绝对路径（profiles/<name>；宿主解析，避免拼接布局猜错） */
    readonly profileDir: string;
    readonly log: Logger;
    readonly msg: MsgFunc;
    /** 应用语言（**调用期解析**：resolveAppLanguage 的活源；导出历史报告 locale 用） */
    get language(): 'zh' | 'en';
    readonly settings: SettingsFacade;
    readonly credentials: CredentialsFacade;
    readonly plugins: PluginsFacade;
    readonly workspace: WorkspaceFacade;
    readonly patchFile: PatchFileFacade;
    readonly fs: FileSystemFacade;
    /** 系统 home（第三方插件数据分区 pluginData / pluginAssets 的根；见 HostContext 的说明） */
    readonly osHomeDir: string;
    /** 以系统 home 为根的文件门面（同样越界即抛；只有上面两个分区能用） */
    readonly homeFs: FileSystemFacade;
    private readonly absoluteFsCache;
    /** 为 `allowOutsideHome: true` 解析出的绝对目录构造受限文件门面（禁区返回 undefined）。 */
    absoluteFsOf(absRootDir: string): FileSystemFacade | undefined;
    /** 会话存储端口（issue #45 会话归位；对 ctx.sessionPersistence 的薄适配） */
    readonly sessions: SessionStoreFacade;
    /**
     * 技能服务端口（issue #71；对 ctx.skills 的薄适配）。
     *
     * 为什么需要：真机上 89 个 SKILL.md 全在 `profiles/<p>/node_modules` 里（技能 provider 由
     * 插件注册），`$DSH_HOME/skills` 根本不存在 —— 只扫目录的分区必然是空的。
     *
     * 可选：宿主没有 skills 服务时（旧外壳）缺省 undefined，skills 分区退回纯目录扫描。
     */
    readonly skills: SkillStoreFacade | undefined;
    /**
     * 本机 DSH 支持的**会话日志格式版本**（`SESSION_FORMAT_VERSION`；解析不到 = undefined）。
     *
     * 用于导入/同步的「这条对话目标机读不读得了」体检：DSH 对读不出的格式是**静默跳过**的
     * （不报错、不出现在工作区列表里）。解析不到时**不猜** —— 体检整体跳过，绝谎报兼容。
     */
    readonly sessionFormatVersion: number | undefined;
    /** Phase 2 跨进程环境锁端口（宿主注入；测试 mock 不注入 → 无锁环境） */
    mutationLock?: MutationLockPort;
    /** Phase 3 SAFE MODE：注入同步谓词（读内存标志，供 withMutationLock isBlocked 用；env-lock 不识 policy） */
    safeModeIsBlocked?: () => boolean;
    /** Phase 3 恢复/事务（JournalStore + reconcile + SAFE MODE + runJournaled）。apply() 注入。 */
    phase3Recovery?: import('./core/phase3-host.ts').Phase3Recovery;
    /**
     * 本机自请求能力（F-2：官方 session.export 通道的探测与代理）。
     *
     * 只有「让 DSH 自己的 /api/session.export 说一遍它自己的状态」这一种用法 ——
     * 绝不拿它去访问外部网络（插件对外的网络调用有各自的既有通道）。
     */
    fetch?: (input: string, init: RequestInit) => Promise<Response>;
    /** 本实例 web 监听端口（webServer 就绪前为 undefined → 探测不发请求、如实降级）。 */
    webPort?: number;
    constructor(ctx: Context, homeDir: string, profile: string);
}
export { mergePersistedWebDavUsername, parseSyncBody, webdavBaseUrl } from './routes/route-support.ts';
export type { ParseSyncBodyDeps } from './routes/route-support.ts';
/** /status 的插件诊断位（issue #28）。仅回非敏感元信息：目录、profile 名、计数。 */
export interface PluginDiagnostics {
    homeDir: string;
    profile: string;
    /** profile 目录的 package.json 是否可读（不可读 → 清单必然为空） */
    profileManifestReadable: boolean;
    /** 插件清单来源 = package.json 的 dependencies 里非 in-box 的包 */
    installedPluginCount: number;
    installedPluginNames: string[];
    /** dsh.profile.bundles 声明（非空即「替换默认插件栈」） */
    bundles: string[];
}
/**
 * Mount the config-manager engine: host context, adapters, and the
 * /api/dsh-config-manager routes (when a webServer is present).
 * @param ctx - host plugin context carrying settings/credentials/webServer.
 * @param config - resolved plugin config.
 */
export declare function apply(ctx: Context, config?: Config): void;
