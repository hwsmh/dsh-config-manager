import type { ManifestV2, ObjectEntry } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { ManifestSourceResult, MigratedSnapshotFacts } from './types.ts';
import type { HomeBaseResolution } from './home-base.ts';
/**
 * 把 v1 的裸 sha256 hex（`hashSection` 的产物）或已带前缀的字符串统一成 `sha256:<64 hex>`。
 * 形状不合规 → null（调用方据此跳过该分区，不编造 hash）。
 */
export declare function asContentHash(raw: string | null | undefined): string | null;
/**
 * 拼一个 v2 对象路径（相对 DSH_HOME 的 POSIX 路径）。
 *
 * `base` 由调用方按分区给（如 skills → `skills`、agentPresets → `.agent-presets`）；
 * 拼完立刻过 `assertObjectPath`，穿越/绝对路径在这一步就失败，不会带进清单。
 */
export declare function joinObjectPath(base: string, relativePath: string): string;
export interface MigratedManifestInput {
    readonly groupId: string;
    readonly deviceId: string;
    readonly providerId: string;
    readonly createdAt: string;
    readonly objects: readonly ObjectEntry[];
    readonly sections: Readonly<Record<string, {
        hash: string;
        objectCount: number;
        encrypted: boolean;
    }>>;
}
/**
 * 组一份**新的** generation=1 清单（v2 首个 generation 只能从 1 起，`parentGeneration=null`）。
 *
 * 不提供 generation 参数是刻意的：迁移出来的清单若允许指定 generation，就能凭参数跳过连续性
 * 约束（R-11：generation 必须与祖先内容一一对应），而迁移没有任何 v2 祖先可继承。
 */
export declare function buildMigratedManifest(input: MigratedManifestInput): ManifestV2;
export interface ManifestSourceOptions {
    readonly groupId: string;
    readonly deviceId: string;
    readonly providerId: string;
    readonly createdAt: string;
    /**
     * 分区 → home 相对基准目录。三态语义见 `home-base.ts`：
     * `string`（含 `''` = home 根）可用；`undefined` = 该分区在 v1 里不是文件类分区；
     * `null` = 是文件类分区但基准未知。
     */
    readonly homeBaseOf: (section: SectionId) => HomeBaseResolution;
}
/**
 * 由快照事实生成 v2 清单。
 *
 * 返回 `manifest: null` 的三种情形都会给出 `skipped` 原因：没有可用快照、没有调用方基准、
 * 或一个对象都没能产出（空清单会声称「本机没有内容」，那是假的）。
 */
export declare function planManifestFromSnapshots(snapshots: readonly MigratedSnapshotFacts[], opts: ManifestSourceOptions): ManifestSourceResult;
