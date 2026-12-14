/** 遍历中跳过的链接（备份必须能说明「哪些内容没进来」） */
export interface SkippedLink {
    /** homeDir 相对路径（链接本身，不是目标） */
    path: string;
    /** loop=指向已遍历目录（自引用/重复）；outside-home=目标越出 homeDir；
     *  broken=断链；unreadable=目标既非文件也非目录（设备/FIFO 等）；too-deep=超过深度上限；
     *  link=**按分区策略不跟随**（extras：链接只进 `extras/symlinks.json`，内容不带走）；
     *  sensitive=**目标命中凭据/私钥判据**，内容不许进包（P0-4b：判据由消费方补，见 `followedFileLinks`） */
    reason: 'loop' | 'outside-home' | 'broken' | 'unreadable' | 'too-deep' | 'link' | 'sensitive';
    /**
     * 链接目标（`readlink` 原样）。
     *
     * 只有自带 walker 的分区（extras）会填：它需要把链接**结构**写进包内载体
     * （`extras/symlinks.json`），而理由码说明不了「指向哪里」。既有分区不填（缺省），
     * 它们的报告文案与行为逐字不变。
     */
    target?: string;
}
/**
 * 被整棵跳过的「运行时依赖目录」（任意深度的 `node_modules`，issue #76）。
 *
 * 为什么是硬规则：技能目录自带依赖时，`skills` 分区能被遍历出上万个条目，撞上导出侧的
 * 10 000 条目闸门 → **定时备份永久失败且用户无解**（定时备份与「立即备份」都没有分区范围，
 * `backup-schedule.json` 也没有排除项）。而 `plugins` 分区早就按 `npm pack` 的产物度量
 * （`core/local-plugin-pack.ts` 明写「node_modules 由 npm pack 自身排除」）、宿主的
 * `dirSizeBytes` 也显式跳过它 —— 同一个概念此前在通用递归里缺了同一排除项。
 *
 * 依赖树可由包内保留的 `package.json` / lock 重建，不属于用户配置，故不进备份；
 * 但**必须留痕**（见 RecursiveListing.skippedDepDirs），绝不静默。
 */
export declare const EXCLUDED_DEP_DIR_NAMES: readonly string[];
/** 被跳过的运行时依赖目录（内容未进备份；必须在报告里可见） */
export interface SkippedDepDir {
    /** homeDir 相对路径（被跳过的目录本身） */
    path: string;
    /** 该目录下递归的普通文件数；null = 计数预算耗尽未统计（不猜，也不假装是 0） */
    files: number | null;
}
/** 被跟随的**文件链接**：内容由目标决定，名字却是链接名（P0-4b / F3-02）。 */
export interface FollowedFileLink {
    /** 链接自身的 homeDir 相对路径（斜杠分隔） */
    path: string;
    /** 链接目标的 homeDir 相对路径（已 realpath 归一；目标可能在 home 之外，此时为空串） */
    target: string;
}
export interface RecursiveListing {
    /** homeDir 相对、斜杠分隔、已排序的文件路径 */
    paths: string[];
    /** 被跳过的链接（含原因）；空 = 本次遍历无内容缺失 */
    skippedLinks: SkippedLink[];
    /** 因「可重建的运行时依赖」整棵跳过的目录（EXCLUDED_DEP_DIR_NAMES）；空 = 本次没有跳过 */
    skippedDepDirs: SkippedDepDir[];
    /** 成功跟随（内容已收集）的链接数；用于「链接结构不会被还原」的提示 */
    followedLinks: number;
    /** 读取失败的目录（ACL / 竞态删除等）——这些目录下的内容同样没进备份，必须留痕 */
    unreadableDirs: string[];
    /**
     * 被跟随的**文件链接**的「链接名 → 目标」映射（可选）。
     *
     * 为什么必须留：内容由目标决定，但进包的名字是链接名，于是「按名字判敏感」会整条漏掉
     * （`skills/keys/x` → `~/.dsh/.credentials.yaml` 的字节会以 `x` 的名字进包，实测确认）。
     * 判据不能下沉到这里：敏感表在 `core/backup-plan.ts`，utils 层不得反向依赖 core；所以由本模块
     * 只**如实记录目标**，敏感判定交给消费方（`adapters/file-collection.ts` 的 `dropSensitiveLinks`）。
     * 未实现该字段的宿主 / 旧 mock 视为「本次没有可复核的链接」。
     */
    followedFileLinks?: FollowedFileLink[];
}
/** 递归目录遍历可选中断与断点续扫参数（P2-7 / F4-12；缺省保持原有全量行为） */
export interface ListRecursiveOptions {
    readonly signal?: AbortSignal;
    readonly ioTimeoutMs?: number;
    /** 上次中断前最后处理到的 home 相对路径：仅包含严格大于该游标的新条目 */
    readonly resumeAfterRel?: string;
    /**
     * 是否跟随符号链接与目录 junction（缺省 `true`，保留 skills 等分区的既有行为）。
     * 设为 `false` 时（例如 `dsh.dataDirs` MVP 安全策略）：不跟随任何目录/文件符号链接与
     * Windows junction / 重解析点，遇到即记入 `skippedLinks`（reason: `'link'`）并安全跳过。
     */
    readonly followLinks?: boolean;
    /**
     * 扫描期剪枝的目录集合（homeDir 相对 POSIX 路径，如 `AppData/Roaming/MyPlugin/uploads`）。
     * 命中时直接跳过该目录，不进入 `readdir`（用于父区域跳过已划给子区域的所有权子树，避免重复 I/O）。
     */
    readonly pruneDirs?: readonly string[];
}
/**
 * 遍历 baseDir 下的所有文件（跟随目录链接）。
 * @param baseDir 绝对路径；不在 homeDir 内则返回空清单（与既有语义一致）
 * @param homeDir 绝对路径；产出相对它，跟随边界也是它
 */
export declare function listRecursiveFollowingLinks(baseDir: string, homeDir: string, options?: ListRecursiveOptions): Promise<RecursiveListing>;
