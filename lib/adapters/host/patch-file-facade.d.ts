import { type MsgFunc } from '../../core/messages.ts';
import { type PatchChainRead, type PatchWriteOutcome } from '../../core/patch-chain.ts';
import type { PatchFileFacade } from '../../core/types.ts';
/**
 * Patch-file facade：patch 的**两层**都在 home 根内 ——
 *   - 用户（home）层：`$DSH_HOME/cordis.patch.yml`
 *   - profile 层：`$DSH_HOME/profiles/<name>/cordis.patch.yml`
 *
 * `file` 参数是**相对 homeDir 的 POSIX 路径**（issue #71；层身份的定义见 core/patch-layers.ts）。
 * 改造前这里是「拿文件名字符串当枚举」的两个分支，而两个分支比较的是同一个字面量
 * `'cordis.patch.yml'` —— profile 分支永远不可达，于是 profile 层的 MCP / prompts 行
 * 在备份里凭空消失（用户报告的「备份不到外壳 mcp」）。现在按路径解析，两层都能读写。
 *
 * YAML 侧一律走 `utils/patch-yaml.ts` 的 **DSH 方言**（issue #75）：`!!js` 必须能读写往返，
 * 且原文件解析不了时**拒绝覆盖**（读不出来 ≠ 空文档）。
 */
export declare class DshPatchFileFacade implements PatchFileFacade {
    private readonly homeDir;
    private readonly profile;
    private readonly msg;
    constructor(homeDir: string, profile: string, msg?: MsgFunc);
    /**
     * 层路径 → 绝对路径。
     *
     * 只接受**已知的层路径**（用户层 / 本 profile 的 profile 层），且解析结果必须落在 home 根内：
     * 调用方传进来的是快照里存的字符串，跨机器恢复时不能让它变成任意路径写。
     * 本 profile 之外的 profile 层同样拒绝 —— 一个档案的备份不该写另一个档案的 patch。
     */
    private patchPath;
    readPatchLines(file: string): Promise<{
        lineId: string;
        raw: unknown;
    }[]>;
    applyPatchChanges(file: string, changes: {
        lineId: string;
        raw: unknown;
        action: 'insert' | 'update' | 'remove';
    }[]): Promise<PatchWriteOutcome>;
    /** 生效链缓存（见 `utils/patch-chain-read.ts`）：一次导入逐行写 patch，不必逐行重读 30+ 个 bundle。 */
    private readonly chainCache;
    /** 读整条生效 patch 链（issue #144）：bundle 层 → profile 层 → home 层，宿主合并序。 */
    readPatchChain(): Promise<PatchChainRead>;
    /** 读链失败（profile 清单整体不可读等）→ `null`：判定退化为两层，绝不阻断写入。 */
    private readPatchChainQuietly;
}
