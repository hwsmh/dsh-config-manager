import { type ZipSafetyLimits } from '../utils/zip.ts';
import { type BundleMemoryBudget } from './bundle-memory.ts';
import { FILE_SECTION_SCAN_MAX_BYTES, FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES, FILE_SECTION_SECRET_EXCLUSIONS, MAX_FILE_SECTION_WARNINGS_PER_SECTION, redactFileSectionSecrets, type FileSectionSecretOutcome } from './file-section-secrets.ts';
export { FILE_SECTION_SCAN_MAX_BYTES, FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES, MAX_FILE_SECTION_WARNINGS_PER_SECTION, FILE_SECTION_SECRET_EXCLUSIONS, redactFileSectionSecrets, type FileSectionSecretOutcome, };
import type { MsgFunc } from './messages.ts';
import type { Manifest } from '../schema/types.ts';
import type { ConfigAdapter, EncryptionProvider, ExportOptions, ExportReport, HostContext, SecretScanner } from './types.ts';
/** m1：每导出一个分区前的进度回调信息（Host 侧 run 状态更新用；section = adapter id） */
export interface SectionProgress {
    section: string;
    /** 当前分区序号（1 起） */
    index: number;
    /** 选中分区总数 */
    total: number;
}
export interface ExporterOptions {
    ctx: HostContext;
    adapters: ConfigAdapter[];
    /** Secret 扫描器；缺省用字段名黑名单剥离（m4 可注入强化版） */
    scanner?: SecretScanner;
    /** 加密提供者（m4 用 node:crypto 实现）；includeSecrets 时必填；提供时备份标记 encrypted=true */
    encryption?: EncryptionProvider | null;
    /** 插件自身版本（manifest.exporter.version） */
    exporterVersion?: string;
    /** 整包内存预算闸门（缺省读 os.freemem()；测试注入小阈值，见 core/bundle-memory.ts） */
    memoryBudget?: BundleMemoryBudget;
    /** 写侧整包限额（缺省 BUNDLE_ZIP_LIMITS；测试注入小值构造「两分区合计超限」） */
    bundleLimits?: ZipSafetyLimits;
    now?: () => Date;
    /** 消息翻译器（缺省 ctx.msg ?? zh） */
    msg?: MsgFunc;
    /** m1：每导出一个分区前调用（真实进度埋点；不传则无埋点） */
    onSection?: (info: SectionProgress) => void;
    /**
     * 插件数据目录（文件级 vault 位于 <vaultDataDir>/vault，缺省 <homeDir>/dsh-config-manager）。
     * includeSecrets=false 时导出会自动刷新 vault；宿主自定义 dataDir 时应注入实际值
     * （HostContext 不携带 dataDir，故经选项注入）。
     */
    vaultDataDir?: string;
}
/** 缺省 SecretScanner：递归黑名单字段剥离（字段名大小写不敏感；二进制/Uint8Array 原样跳过） */
export declare function defaultSecretScanner(): SecretScanner;
export declare class Exporter {
    private readonly ctx;
    private readonly adapters;
    private readonly scanner;
    private readonly encryption;
    private readonly exporterVersion;
    private readonly now;
    private readonly msg;
    private readonly onSection;
    private readonly vaultDataDir;
    private readonly memoryBudget;
    private readonly bundleLimits;
    constructor(opts: ExporterOptions);
    /**
     * 勾选/导出 sessions 时，自动把这些会话所属的工作区记录纳入导出范围（issue #45）。
     *
     * 为什么必须自动：DSH 里会话能不能显示出来取决于「有没有一条工作区记录指向它的 cwd 且 id 在
     * sessionIds 里」—— 只带会话文件不带工作区，目标机必然「数据恢复了却显示不出来」。这条依赖不该
     * 由用户来记。
     *
     * 「所属」判定（宽进严出）：用户做了条目级选择时精确匹配 sessionIds；只给了 sessions.limit
     * （选中的是「最新 N 个」，此刻还不知道是哪几个）或整分区选择时，凡声明了 sessionIds 的工作区都算。
     *
     * **一条都没匹配上时不再放弃**（真机事故加固）：只要本机存在工作区记录，就整分区带上 —— 会话能否显示
     * 完全取决于「有没有工作区指向它的 cwd」，多带几条纯元数据（path/title/sessionIds）没有副作用，而漏带
     * 的代价是用户以为对话丢了。读不到注册表、或本机一条记录都没有时如实返回，交由报告层显式告警。
     *
     * @returns 连带结果：ids = 要带的工作区单元 id；total = 本机记录总数；matched = 是否按会话归属匹配出来；
     *   unreadable = 注册表读不到（此时 ids 恒为空、不做任何白名单限制，绝不因为这里失败而让导出整体失败）
     */
    private coupleSessionWorkspaces;
    /**
     * 导出：收集 → 过滤 → checksum → manifest → ZIP。
     * 返回 zipPath（含文件名）、manifest、报告。
     */
    export(options: ExportOptions): Promise<{
        zipPath: string;
        manifest: Manifest;
        report: ExportReport;
    }>;
}
/** 供报告使用：导出器身份（避免与 manifest 常量重复维护） */
export declare const EXPORTER_INFO: {
    name: string;
};
