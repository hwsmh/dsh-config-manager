import type { SectionId } from '../schema/types.ts';
/**
 * 默认离线备份分区（顺序 = 归档内写入顺序，保证产物可复现）。
 * 均属 GUI 侧 portable + 默认包含语义，且不含整文件秘密。
 */
export declare const DEFAULT_BACKUP_SECTIONS: readonly SectionId[];
/**
 * 需**显式选中**才收集的分区（deviceSpecific：文件内容不受控，可能含明文凭据）。
 * 与 GUI 侧 `pluginFiles.defaultIncluded = false` 严格对齐。
 */
export declare const OPT_IN_BACKUP_SECTIONS: readonly SectionId[];
/** 全部可离线收集的分区（默认 ∪ 显式选中） */
export declare const OFFLINE_BACKUP_SECTIONS: readonly SectionId[];
/**
 * 离线 CLI **明确不收集**的分区（第三方插件数据 / 附加文件）。
 *
 * 为什么不做：它的收集目标不是静态路径，而是「本机内置来源注册表 + 已安装插件自述声明」推导出来的
 * 区域（见 `core/plugin-data-registry.ts`），还要尊重环境变量覆盖判定 —— 这套判定住在 adapter 里
 * （走 HostContext 门面），而 CLI 的硬约束是**绝不 import DSH 门面**（peer 缺失也要能跑）。
 * 在这里手抄一份区域表会立刻与注册表漂移（正是本文件开头反复说的那类缺陷），所以选择**显式不适用**：
 * 用户显式 `--sections pluginData` 时给一条可执行的提示（改用 GUI 导出/导入），而不是静默不收。
 *
 * `extras` 同理：它的收集面是「哪些 home 顶层条目未被其它分区归属」，该判定要跑完所有文件类
 * 分区的收集面（含 DSH 门面读值），离线侧无从得知 ⇒ 同样显式不适用。
 */
export declare const OFFLINE_EXCLUDED_SECTIONS: readonly SectionId[];
/**
 * 离线**无法**收集的分区（需要 DSH Service 门面读值/权威脱敏）。仅用于报告与参数校验，
 * 绝不写进归档：这些分区的权威形态是 GUI 导出（经 DSH `describe({redactSecrets:true})`
 * 逐字段脱敏 + 可选加密），离线启发式脱敏做不到同等强度。
 */
export declare const OFFLINE_UNAVAILABLE_SECTIONS: readonly SectionId[];
/**
 * 凭据类文件名黑名单（**整文件即秘密**，绝不进备份）。与 `security/vault.ts` 的
 * `DEFAULT_SENSITIVE_RELS` 同语义（此处独立声明，避免 CLI 传递依赖 `security/vault.ts`
 * 而拉入 FileSystemFacade 面）。
 */
export declare const SENSITIVE_FILE_BASENAMES: readonly string[];
/** 文件名是否为凭据类（大小写不敏感；按 basename 判定，防子目录绕过） */
export declare function isSensitiveFileName(relPath: string): boolean;
/**
 * `pluginFiles` 分区（GUI 与离线 CLI 共用）统一敏感路径判据（Q17-A / RV-07）：
 * 同时覆盖文件名黑名单/私钥扩展名（`isSensitiveFileName`）与凭据/token/vault 形态（`isSensitiveHomeRel`）。
 * 两侧收集与 symlink 目标复核共用此唯一判据，防止白名单、约定目录或链接绕过。
 */
export declare function isSensitivePluginFile(relPath: string): boolean;
/**
 * `self` 分区**离线（CLI）导出**实际会打进包的文件（home 相对路径，带 `dsh-config-manager/` 前缀）。
 *
 * 为什么单独具名导出：它是「导出侧白名单」在 CLI 路径上的唯一事实源，必须能被守卫测试直接读到
 * （`tests/core/collection-drift-guard.test.ts` 拿它与 GUI 侧的 `SELF_CONFIG_FILES` 做集合比对）。
 * 内联在 `SECTION_SPECS` 里会让守卫只能读字符串字面量，等于没有守卫。
 *
 * **不含** `sync/sync-config.json` 与 `sync/sync-autosync.json`（SEC-01）：同步目标与自动同步开关是
 * 「目标机自己的决定」，跨机搬运等于让包决定把本机配置推到哪里。注意这与
 * `src/adapters/self.ts` 的 `SELF_IMPORT_BLOCKED_RELS` 是**两张故意分开的表**——那张管「包里有也
 * 不落地」（导入侧），这张管「根本不带走」（导出侧）；一边将来因别的理由变宽，不该连带解除另一边。
 */
export declare const SELF_OFFLINE_FILES: readonly string[];
/**
 * `pluginFiles` 分区**离线（CLI）导出**固定白名单文件（home 相对路径）。
 * 具名导出供 `tests/core/collection-drift-guard.test.ts` 与 GUI `DEFAULT_PLUGIN_FILE_WHITELIST` 对齐。
 * `dsh-ssh.json` 已移入 `isSensitivePluginFile` 黑名单，不进包。
 */
export declare const PLUGIN_FILES_OFFLINE_FILES: readonly string[];
/** 归档内一个条目（name 为 ZIP 内 posix 相对路径） */
export interface BackupEntry {
    name: string;
    data: Uint8Array;
}
/** 单个分区的收集结果（报告用，无内容） */
export interface SectionCollection {
    sectionId: SectionId;
    label: string;
    /** 实际进归档的条目数 */
    entryCount: number;
    /** 因凭据黑名单 / 保留命名空间 / 非常规文件而排除的数量 */
    excludedCount: number;
    /** 该分区附带的显式风险提示（选中的话输出层必须打印） */
    risk?: string;
}
/** 收集结果（尚未写盘） */
export interface BackupCollection {
    entries: BackupEntry[];
    sections: SectionCollection[];
    warnings: string[];
    /** 实际有内容、需要在 manifest.sections 置 true 的分区 */
    included: SectionId[];
    /** 选中但无内容（未写入）的分区 id */
    empty: SectionId[];
    /** 内容级凭据脱敏或排除是否命中（W8：真值推导 manifest.security.containsSecrets） */
    secretsHandled: boolean;
}
/** `--sections` 取值校验：返回选中分区或可读错误（未知 id 一律拒绝并列出合法值） */
export declare function parseSectionsArg(raw: string): {
    ok: true;
    sections: SectionId[];
} | {
    ok: false;
    error: string;
};
/** 离线备份收集的可选超时与中断控制参数（P2-7 / F4-11 · F4-12） */
export interface CollectBackupOptions {
    readonly signal?: AbortSignal;
    readonly ioTimeoutMs?: number;
    /** 断点续扫游标：跳过小于等于该 home 相对路径的条目 */
    readonly resumeAfterRel?: string;
    /** profile 名：`pluginData` 的区域表取本 profile 实际安装的插件声明（缺省 `web`） */
    readonly profile?: string;
    /** 区域级白名单（键形 `pluginData:<relPath>`）；缺省 = 该 profile 全部声明区域 */
    readonly includeItems?: readonly string[];
    /** OS 主目录（`pluginData` 的 `osHome` 根；缺省 `os.homedir()`，测试可注入） */
    readonly osHomeDir?: string;
}
/**
 * 收集一次离线备份的全部条目（纯收集，**不写盘**）。
 * `homeDir` 必须为绝对路径；`only` 为空 = 只收集默认分区（显式选中的 opt-in 分区才收集）。
 * 返回的 `entry.name` 一律为已过 `isPathSafe` 的 ZIP 内 posix 相对路径。
 */
export declare function collectBackupEntries(homeDir: string, only?: readonly SectionId[], options?: CollectBackupOptions): Promise<BackupCollection>;
/**
 * 把收集结果归纳成 manifest.sections 布尔表（未收集的分区一律 false，绝不虚报）。
 *
 * t30：分区全集由注册表 `SECTION_IDS` 派生，**不再手抄 15 项清单** —— 新增分区无需改本文件，
 * 也不可能因为漏抄某一行而让该分区在 manifest 里凭空消失（缺键 = 按 false 处理 = 恢复侧认为
 * 「备份不含该分区」）。
 */
export declare function buildSectionFlags(included: readonly SectionId[]): Record<SectionId, boolean>;
