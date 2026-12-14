import { type BackupCollection } from '../core/backup-plan.ts';
import { type BackupVerifyResult } from '../core/backup-verify.ts';
import type { SectionId } from '../schema/types.ts';
export interface BackupCliIo {
    log: (s: string) => void;
    error: (s: string) => void;
}
export interface GuardedBackupInput {
    homeDir: string;
    exportsDir: string;
    locksDir: string;
    controlRoots: readonly string[];
    only: readonly SectionId[];
    /** profile 名：pluginData 区域表取本 profile 安装的插件声明 */
    profile?: string;
    /** 区域级白名单（`pluginData:<relPath>`）；缺省 = 全部声明区域 */
    includeItems?: readonly string[];
    out?: string;
    exporterVersion: string;
    io: BackupCliIo;
    printPlan: (col: BackupCollection, outPath: string, io: BackupCliIo) => void;
    printVerify: (result: BackupVerifyResult, io: BackupCliIo) => void;
}
/** 解析最终输出路径（--out 优先；否则导出目录内按时间自动命名，绝不覆盖既有文件）。 */
export declare function resolveBackupOutPath(exportsDir: string, explicitOut: string | undefined, io: BackupCliIo): Promise<string | null>;
/**
 * 持 GLOBAL 锁执行一次真实离线备份（非 `--dry-run` 唯一路径）。
 *
 * 顺序：取 GLOBAL 锁（不传 `isBlocked`，D2 允许 SAFE MODE 下备份）→ 查 `readRunningInstances`
 * （D4 默认拒绝）→ 收集条目 → 写入 ZIP → 自检。
 */
export declare function executeGuardedOfflineBackup(input: GuardedBackupInput): Promise<number>;
