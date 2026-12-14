import type { PathMapping } from './types.ts';
/** 目标平台是否 Windows 家族（只看目标侧：决定目录名清洗强度与大小写折叠） */
export declare function isWindowsPlatform(platform: string): boolean;
/**
 * 把任意标题/目录名清洗成目标平台上合法的单段目录名。
 *
 * @param raw 原始名称（可能是空串、带路径分隔符、带非法字符）
 * @param platform 目标平台（`win32` / `darwin` / `linux` …）
 * @returns 非空、且在该平台上可安全作为目录名的单段名称
 */
export declare function sanitizeWorkspaceName(raw: string, platform: string): string;
export interface WorkspaceTargetInput {
    /** 包内记录的源工作区绝对路径（导出机视角） */
    path: string;
    /** 包内记录的工作区标题（优先作为目标目录名） */
    title?: string;
}
export interface DerivedWorkspaceTarget {
    /** 源工作区路径（映射的 from） */
    sourcePath: string;
    /** 推导出的目标路径（映射的 to） */
    targetPath: string;
    /** 目标目录名（已清洗 + 去重） */
    name: string;
}
/**
 * 推导每个源工作区的目标路径。
 *
 * @param inputs 包内工作区（按导出顺序；顺序决定重名时的后缀先后）
 * @param rootDir 用户填的「导入到」目录；空/相对 → 返回空数组（不推导）
 * @param opts.platform 目标平台（缺省沿用 process.platform）
 * @param opts.isClaimed 已被显式映射（用户手填 / 基础路径重定基）命中的源路径回调；
 *   命中则跳过 —— **显式映射优先**
 */
export declare function deriveWorkspaceTargets(inputs: readonly WorkspaceTargetInput[], rootDir: string, opts?: {
    platform?: string;
    isClaimed?: (sourcePath: string) => boolean;
}): DerivedWorkspaceTarget[];
/**
 * 同上，但直接产出走既有通道的 {@link PathMapping}（appliesTo 固定 `['workspaces']`）。
 * 只有工作区路径该被重定位；会话首帧 cwd 等仍由基础路径重定基 / 用户映射负责。
 */
export declare function deriveWorkspaceMappings(inputs: readonly WorkspaceTargetInput[], rootDir: string, opts?: {
    platform?: string;
    isClaimed?: (sourcePath: string) => boolean;
}): PathMapping[];
