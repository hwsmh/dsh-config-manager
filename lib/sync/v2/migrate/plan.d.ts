import type { SectionId } from '../../../schema/types.ts';
import type { MigratedStateDoc, MigrationCheck, MigrationPlan } from './types.ts';
import type { HomeBaseResolution } from './home-base.ts';
/** v1 状态文件名（`src/sync/sync-state.ts` 的落点名）。 */
export declare const V1_STATE_FILE = "sync-state.json";
/** v2 交接产物的落点目录（在 v1 同一个 syncDir 下的子目录，不覆盖任何 v1 文件）。 */
export declare const V2_SUBDIR = "v2";
export declare const V2_STATE_FILE = "migrated-state.json";
export declare const V2_MANIFEST_FILE = "migrated-manifest.json";
export interface PlanMigrationOptions {
    /** v1 状态目录（`syncDir`） */
    readonly syncDir: string;
    /** 本地快照目录清单（`localSnapshotsDir/<id>/`）；缺省 = 不读任何快照 */
    readonly snapshotDirs?: readonly string[];
    /** 加密快照密码（仅内存，绝不落盘/落日志） */
    readonly password?: string;
    /** v2 清单的组身份；缺省 ⇒ 不产出清单（并发一条 rescan 原因，不造假清单） */
    readonly groupId?: string | null;
    readonly providerId?: string | null;
    /** 设备身份；缺省回落 v1 状态里的 `deviceId` */
    readonly deviceId?: string | null;
    /**
     * 分区 → home 相对基准目录；缺省用 `defaultHomeBaseOf()`（唯一事实源 = `src/core/backup.ts`
     * 的 `FILE_BASES`）。注入点保留，是为了让「基准未知」这一态可被断言。
     */
    readonly homeBaseOf?: (section: SectionId) => HomeBaseResolution;
    readonly now?: () => Date;
}
/**
 * 序列化交接文档。
 *
 * 键序由构造时的字面量顺序决定（本模块只构造一次、不重排），缩进 2 + 尾换行；这样同一份输入
 * 重跑得到逐字节相同的产物，dry-run / 幂等断言才有意义。
 */
export declare function serializeMigratedDoc(doc: MigratedStateDoc): Uint8Array;
/**
 * 产出迁移计划（零写入）。
 *
 * 任何一步读不出都进 blockers，不会「跳过继续」：静默降级在这条任务里等于丢数据。
 */
export declare function planMigration(options: PlanMigrationOptions): Promise<MigrationPlan>;
/** 计划自检（dry-run 报告用）：只读，不写**任何**字节，也不改变任何状态。 */
export declare function checkPlan(plan: MigrationPlan): readonly MigrationCheck[];
