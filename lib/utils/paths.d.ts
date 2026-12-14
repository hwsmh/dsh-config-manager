export interface PathMapping {
    oldPrefix: string;
    newPrefix: string;
    appliesTo: ('workspaces' | 'mcp' | 'pluginConfig' | 'skills')[];
}
/** 路径归一化选项（缺省保持历史字节级语义） */
export interface NormalizePathOptions {
    /**
     * 按 Unicode NFC 归一化字符组合（macOS APFS NFD vs Linux/Windows NFC）。
     * 只用于单元归并键与导入幂等比较，绝不写进包内 `relativePath` 载荷。
     */
    nfc?: boolean;
}
/** 归一化内部表示：统一 `/` 分隔、去尾部斜杠（空串保持）；可选 Unicode NFC */
export declare function normalizePath(p: string, options?: NormalizePathOptions): string;
/** 路径身份归一键（Unicode NFC + 分隔符归一 + 折叠 `.`/`..` 段；绝不用于载荷落盘） */
export declare function normalizePathIdentity(p: string): string;
/** 转当前平台原生路径 */
export declare function toNativePath(p: string, platform?: string): string;
/** 跨平台绝对路径识别（POSIX `/x` 与 Windows `C:\x`、UNC `\\server\share`） */
export declare function isAbsolutePath(p: string): boolean;
/** ZIP 条目名安全检查（Zip Slip / 绝对路径 / 盘符 / NUL，规范 §19.1-2）。
 * 规则与 node:path 解耦：纯分段校验，跨平台无歧义。
 *
 * `strict` 缺省关闭 ⇒ 语义与历史版本**逐字节相同**（既有分区/导入路径不受影响）。
 * 只有新分区 `extras` 传 `{ strict: true }` —— 它的载荷是「任意 home 文件」，要按**目标机
 * 文件系统**（当前实现口径 = Windows）判定可写性：`con.txt`、`x.`、`x `、`a:b`、`PROGRA~1`
 * 在 Linux 上合法，落到 Windows 会被静默重命名或直接写失败。规则表与判据见
 * `tests/conformance/paths-tightening.test.ts`。
 */
export declare function isPathSafe(entryName: string, options?: ArchivePathSafeOptions): boolean;
/** `isPathSafe` 的选项。`strict` 缺省 false（历史语义）。 */
export interface ArchivePathSafeOptions {
    /** 目标机可写性口径（Windows 保留名/尾点尾空格/ADS/8.3/超长）。仅 `extras` 使用。 */
    strict?: boolean;
}
/** 严格规则命中项（稳定枚举；顺序 = 检查顺序，同一规则只报一次）。 */
export type PathRuleViolation = 'empty' | 'nul' | 'control-char' | 'absolute' | 'drive' | 'unc' | 'too-long' | 'empty-segment' | 'dot-segment' | 'parent-segment' | 'ads' | 'trailing-dot' | 'trailing-space' | 'reserved-name' | 'short-name';
/**
 * 逐条吐出「落到 Windows 不可写」的规则命中项（空数组 = 合法）。
 *
 * 纯字符串、纯函数、无 IO：调用方拿到的是**可复现的判据**，不是「猜这台机器能不能写」。
 * 与 `isPathSafe(..., { strict: true })` 同一份规则（后者只是它的布尔投影）。
 */
export declare function pathRuleViolations(entryName: string): PathRuleViolation[];
/** 越界判定选项。 */
export interface PathInsideOptions {
    /**
     * 比较前折叠大小写（Windows 文件系统大小写不敏感）。缺省按当前平台。
     * 显式传 false 的场景：拿另一台机器的路径做形状判定（跨平台导入）。
     */
    foldCase?: boolean;
}
export declare function isPathInside(child: string, parent: string, options?: PathInsideOptions): boolean;
/** 候选目录是否位于父目录之内（含等于父目录）—— `isPathInside` 的读法友好别名。 */
export declare function isSameOrChild(p: string, parent: string): boolean;
/**
 * 归一化并折叠 `.` / `..` 路径段（Reviewer B P0 修复）。
 * 宿主 fs 经 `resolve(join(homeDir, rel))` 会折叠 `..`，因此「看似不在保留命名空间、实际经 `..` 落到保留区」
 * 的路径（如 `dsh-config-manager/../dsh-config-manager/snapshots/...`）必须在此折叠后再判，否则 F23 被绕过。
 * 纯字符串、跨平台（只用 `/`）语义与 node:path normalize 一致；`..` 超根时按根截断（不越到 home 外）。
 */
export declare function normalizePathCollapsed(p: string, options?: NormalizePathOptions): string;
/** 判断相对 homeDir 的路径是否落在内部 control-plane namespace（F23 投毒防护）。
 *  大小写不敏感（Windows 文件系统大小写不敏感，防 `DSh-Config-Manager/...` 绕过）；
 *  先折叠 `..`/`.` 段（宿主 fs 会折叠，此处必须同样折叠以免被路径穿越绕过）。 */
export declare function isReservedInternalRel(relPath: string): boolean;
/**
 * 凭据文件（home 相对路径）判定 —— **全仓唯一出口**（审计 P2-1 P0 修复，2026-11-13）。
 *
 * 为什么必须有：pluginData / pluginAssets 的分区根是**系统主目录**，来源既可能是内置表，
 * 也可能是插件自己在 package.json 里声明的 `dsh.dataDirs`。声明方只要写 `.dsh`，就会把
 * `~/.dsh/.credentials.yaml` 当普通配置收进**明文 ZIP** —— 而 manifest 仍报「不含密钥」
 * （真机实测：包内出现 plugin-data/.dsh/.credentials.yaml，containsSecrets=false）。
 * 字段级脱敏只处理结构化值，管不到「整文件即秘密」的形态，所以按**文件名形态**判一次，
 * 收集侧（adapter）与打包侧（exporter）共用同一判据 —— 两处都在，缺一即回归。
 *
 * 只认名字、不做内容嗅探：收集期读全部字节既慢又读不完大资产。
 */
export declare function isSensitiveHomeRel(relPath: string): boolean;
/**
 * extras 高风险目标的原因码（计划 §3p.1 第二类「可写但危险」）。
 *
 * 为什么放在 paths.ts 而不是适配器里：这条判据有两个消费者 —— 写侧（`ExtrasAdapter.applyItem`
 * 兜底拒绝）与计划侧（`analyzeImport` 产出 `severity:'error'` 的 Conflict 项），而 `src/core/**`
 * 不得反向 import `src/adapters/**`。放这里 = 两侧共用一份表，不会漂移。
 *
 * 边界：本函数**只判路径形态**，不判内容。`plugins/<name>/package.json` 是否含 `scripts` 由调用方读
 * 字节后再定性（内容判定需要 IO，不属于纯路径判据）；启动关键文件（`BOOT_CRITICAL_RELS`）也由
 * 调用方补判（那份清单在 core/boot-paths.ts，utils 层不得依赖 core）。
 */
export type ExtrasRiskReason = 
/** `.env` / `.env.*`：可注入 NODE_OPTIONS / NODE_PATH / PATH */
'env'
/** `.npmrc`：可注入 registry / 认证 / 生命周期脚本行为 */
 | 'npmrc'
/** `*.pem` / `*.key` / `*.keystore`：私钥与签名材料 */
 | 'secret-key'
/** `plugins/<name>/package.json`：`scripts` 会在安装期执行（调用方读字节后定性） */
 | 'plugin-manifest'
/** `*.bat` / `*.cmd` / `*.ps1` / `*.exe`：可执行文件 */
 | 'executable-script';
/** 见 {@link ExtrasRiskReason}：命中返回原因码，否则 null（纯函数、只判路径形态） */
export declare function extrasRiskReason(relPath: string): ExtrasRiskReason | null;
/**
 * 前缀批量映射（规范 §12）：把对象内所有字符串值中匹配 oldPrefix 的路径
 * 替换为 newPrefix（路径感知：必须落在段边界）。返回新对象（不改原对象）。
 *
 * **Windows 形状路径先折叠大小写再比较**（core-F4）：Windows 文件系统大小写不敏感，
 * 用户手输 / 两台机器用户名大小写不同都会让 oldPrefix 与真实值只差大小写 —— 只做逐字比较
 * 会让整条映射**静默失效**（目标机保留源机绝对路径，workspace.path 与会话 cwd 对不上）。
 * POSIX 路径仍逐字比较（/home/Alice 与 /home/alice 是不同目录，不得误匹配）。
 */
export declare function applyPrefixMappings(value: unknown, mappings: PathMapping[]): unknown;
/** 对对象内所有字符串叶节点做变换（迭代式，保留非字符串原样；二进制 Uint8Array 视为叶子） */
export declare function mapStrings(value: unknown, fn: (s: string) => string): unknown;
/**
 * 收集对象中所有绝对路径叶值（供 analyzer 做跨设备路径检测）。
 * 返回 (value, jsonPath) 对；jsonPath 形如 "workspaces[0].path"。
 */
export declare function collectAbsolutePaths(value: unknown, prefix?: string): {
    value: string;
    path: string;
}[];
