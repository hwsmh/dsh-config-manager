import type { MigratedSnapshotFacts } from './types.ts';
/**
 * 读一份 v1 快照目录的事实。
 *
 * @param dir 快照根（`localSnapshotsDir/<id>/`）
 * @param opts.password 加密快照的解密密码；缺省 ⇒ 状态 `locked`（不可迁移，绝不猜内容）
 */
export declare function readSnapshotFacts(dir: string, opts?: {
    readonly password?: string;
}): Promise<MigratedSnapshotFacts>;
