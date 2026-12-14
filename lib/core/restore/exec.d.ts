import type { RestoreAction, RestorePlan, RestoreReport } from '../restore.ts';
import type { RestoreJournalPort } from '../restore-wal.ts';
import type { RestoreResumeHint } from '../restore-resume.ts';
import type { HostContext } from '../types.ts';
/**
 * 宿主侧恢复动作执行器（真实执行 restore 计划）：
 * 整文件/文件还原与删除走 ctx.fs（home-relative facade，越界由 facade 再拦一道），
 * blob 读取与 pre-restore 副本走快照目录（node fs），插件卸载走官方 dsh plugin CLI。
 */
export interface RestoreExecutor {
    /** 读快照目录内 blob（相对 snapshotDir） */
    readBlob(blobPath: string): Promise<Uint8Array>;
    /** 把当前 home 文件内容复制到 <snapshotDir>/pre-restore/<本次 attempt>/（覆盖/删除前的双保险） */
    savePreRestore(relPath: string, targetRoot?: RestoreAction['targetRoot']): Promise<void>;
    /** 本次执行的 pre-restore attempt 目录（未发生任何备份 → null）；用于报告如实回填 */
    preRestoreDir?(): Promise<string | null>;
    existsHome(relPath: string, targetRoot?: RestoreAction['targetRoot']): Promise<boolean>;
    writeHome(relPath: string, data: Uint8Array, targetRoot?: RestoreAction['targetRoot']): Promise<void>;
    removeHome(relPath: string, targetRoot?: RestoreAction['targetRoot']): Promise<void>;
    /** 卸载插件（官方通道）；失败返回 { ok:false, message } */
    uninstallPlugin(name: string): Promise<{
        ok: boolean;
        message?: string;
    }>;
    /** 装回跟远端删掉的插件（官方通道，issue 132 的反向）；失败返回 { ok:false, message } */
    installPlugin(name: string, target: string): Promise<{
        ok: boolean;
        message?: string;
    }>;
    /**
     * home 相对路径 → 磁盘绝对路径（逐动作 WAL 用：journal 的 ref 必须是绝对路径，
     * reconcile 的 verifyStepFingerprint 直接拿它读盘算指纹）。缺省 = 不登记 WAL。
     */
    absPath?(relPath: string, targetRoot?: RestoreAction['targetRoot']): string;
}
/**
 * 按计划执行恢复动作（纯执行器；逐项 try/catch 不拖垮其余），
 * 返回与 CLI 一致的诚实报告。顺序 = 计划顺序（整文件 → 插件 → file 补偿）。
 * @param onAction - 每项动作执行回调（宿主路由埋点：更新 RunRegistry 进度；
 *   index/1-based、total=计划动作数、detail=动作描述）
 */
export declare function executeRestorePlan(plan: RestorePlan, exec: RestoreExecutor, onAction?: (info: {
    index: number;
    total: number;
    detail: string;
}) => void, journal?: RestoreJournalPort, resumeHint?: RestoreResumeHint): Promise<RestoreReport>;
export interface MakeRestoreExecutorOptions {
    /** §34：按相对路径自定义目标文件系统门面（`targetRoot === 'osHome'` 恒走 `fsForSection(host, 'pluginData')`）。 */
    readonly fsForPath?: (relPath: string) => Pick<HostContext['fs'], 'readFile' | 'writeFile' | 'remove' | 'exists'>;
}
/** 宿主 restore 执行器装配：按 `targetRoot` 分流 `$DSH_HOME`（`host.fs`）与系统 home（`host.homeFs`）。 */
export declare function makeRestoreExecutor(snapshotDir: string, host: HostContext, profile: string, options?: MakeRestoreExecutorOptions): RestoreExecutor;
