/**
 * 生成「目标安全性」判定函数；返回 null = 安全，否则返回**机器码**（只作日志/诊断，
 * 用户可见文案仍走既有 `restore.pathEscape`，不新造自然语言）。
 */
export declare function createTargetSafetyChecker(homeDir: string): (absTarget: string) => string | null;
/**
 * 逐段 `lstatSync` 校验路径的每个已存在祖先段及目标本身是否包含符号链接/Windows junction（P0-01）。
 *
 * - 若传入 `baseDir`，只检查 `baseDir`（不含）到 `absTarget`（含）之间的相对段，避免误伤 `baseDir`
 *   之上的宿主系统级符号链接（例如 macOS `/var -> /private/var`）；
 * - 若未传入 `baseDir`（用于 `absolute` 绝对路径），从文件系统根逐段检查到 `absTarget`，
 *   在 macOS 上跳过系统保留顶层链接 `/var` 与 `/tmp`。
 * - 遇到 `ENOENT` 停止向下探测（后续段尚未创建）；非 `ENOENT` 错误 fail-closed 返回 `'target-unreadable'`。
 */
export declare function checkAncestorSymlinks(absTarget: string, baseDir?: string): 'target-symlink' | 'target-unreadable' | null;
/**
 * 向上查找第一个已存在的祖先（含 `absTarget` 本身）并返回其 `realpathSync.native`（P0-01）。
 * 无法解析到任何存在祖先时返回 null。
 */
export declare function nearestExistingRealpath(absTarget: string): string | null;
