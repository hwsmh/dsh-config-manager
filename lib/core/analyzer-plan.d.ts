import type { MsgFunc } from './messages.ts';
import type { AnalyzedBundle, Bundle } from './bundle-types.ts';
import type { HostContext, ImportDecisions, ImportPlan } from './types.ts';
export interface PlanBuildDeps {
    /** 只用到文件系统/家目录/平台这三项；凭据服务的判据不由本模块持有（见 isCredentialConfigured）。 */
    ctx: Pick<HostContext, 'fs' | 'homeDir' | 'platform'>;
    msg: MsgFunc;
    /** 文件集合分区 id：这些分区的相对路径逐字保留，映射一律跳过。 */
    fileCollectionIds: ReadonlySet<string>;
    /** ref → 本机是否已配置：唯一判据仍在 Analyzer（`isCredentialConfigured`），这里只注入不重写。 */
    isCredentialConfigured: (ref: string) => Promise<boolean>;
}
/**
 * `createImportPlan` 的装配主体（零写入）。
 *
 * @param decryptedCredentials 宿主解开的 ref→值（仅内存）。**必须**传进来：加密备份可能携带
 *   未被任何 settings namespace 引用的 ref，这些值若不在计划里出现就永远不会被写回。
 */
export declare function buildPlanFromAnalyzed(bundle: Bundle, analyzed: AnalyzedBundle, decisions: ImportDecisions, deps: PlanBuildDeps, decryptedCredentials: Map<string, string> | undefined): Promise<ImportPlan>;
