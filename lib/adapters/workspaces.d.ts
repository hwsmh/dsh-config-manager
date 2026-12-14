import type { MsgFunc } from '../core/messages.ts';
import type { WorkspacesSection } from '../schema/types.ts';
import type { ApplyResult, ConfigAdapter, ExportOptions, ExportSection, ExportUnit, HostContext, ImportContext, PlanItem, ValidationResult } from '../core/types.ts';
/**
 * 可安全创建的绝对目录路径（issue #45 已知缺口①）。
 *
 * 路径来自备份 = **不可信输入**，所以只放行「完全限定 + 不含 `..` 段」的路径：
 * 相对路径会跟随进程 cwd，`..` 段则可能把目录建到预期之外的位置。
 */
export declare function isCreatableWorkspacePath(path: string, platform?: string): boolean;
/** 系统保留前缀命中的规则名（ASCII 机器名，进文案；i18n 专用键到手后只改那一行）。 */
export declare const SYSTEM_RESERVED_RULE = "system-reserved-prefix";
/** 命中一条系统保留前缀。 */
export interface SystemReservedHit {
    /** 规则名（见 `SYSTEM_RESERVED_RULE`） */
    readonly rule: string;
    /** 命中的保留前缀（回显给用户，便于判断是哪个前缀拒的） */
    readonly prefix: string;
}
/**
 * 该绝对路径是否落在**系统保留前缀**下（是则拒绝为它建目录）。
 *
 * 为什么需要这一层（用户裁定 A，2026-12-05）：`workspaces[].path` 来自备份 = 不可信输入，而这个
 * 功能的本意是「换机后把项目目录在它原来的绝对路径上重建」——合法场景**本来就在 home 外**
 * （`C:\Users\alice\projects`、`/home/bob/ops`），所以**不能**套 `isSameOrChild(home)`：那会把
 * 功能废掉。可建的代价是「包内容能触发 `mkdir -p`」，因此只把**系统关键前缀**划出去。
 *
 * 匹配规则：按**段**比较而不是字符串前缀（`C:\WindowsApps` 不是 `C:\Windows`，`/etcetera` 不是
 * `/etc`）；win32 大小写不敏感，POSIX 敏感。根（`C:\`、`/`）单独命中。
 *
 * **收进清单**（以及理由）：
 *  - win32：`\Windows`（系统目录，写进去等于替换系统组件）、`\Program Files` / `\Program Files (x86)`
 *    （已安装程序）、`\ProgramData`（全机配置）、`\Recovery` / `\Boot` / `\EFI`（引导与恢复）、
 *    `\PerfLogs`、`\$Recycle.Bin`、`\System Volume Information`（系统管理目录），以及驱动器根
 *    `X:\`（在盘根建项目目录几乎总是误操作，且会污染所有分区的根）。
 *  - POSIX：`/etc`（系统配置）、`/usr` `/bin` `/sbin` `/lib` `/lib64`（系统程序与库）、`/boot`
 *    （引导）、`/dev` `/proc` `/sys`（内核与设备伪文件系统，往里建目录毫无意义）、`/root`
 *    （管理员家目录，普通用户建不了、也不该建），以及 `/`。
 *
 * **故意不收**（以及理由，免得以后没人敢改这张表）：
 *  - `/home`、`C:\Users`：**换机重建的主战场**，收了就把功能砍掉一半；
 *  - `/var`、`/srv`、`/opt`、`/mnt`、`/media`、`/tmp`：应用数据、服务目录、挂载点与第三方安装位，
 *    用户完全可能把项目放这里；
 *  - 其它盘符下的普通目录（`D:\projects`）：与 `C:\Users` 同性质，是个人的数据盘。
 *
 * 这一层只管「建目录」这一件事（本 adapter 不会写文件、不会覆盖内容），破坏力有限；它的价值是挡住
 * 「一次导入在 `C:\Windows` 里 `mkdir -p` 出一棵目录树」这种不可解释的副作用。
 */
export declare function isSystemReservedPath(path: string, platform?: string): SystemReservedHit | null;
export declare class WorkspacesAdapter implements ConfigAdapter<WorkspacesSection> {
    readonly id: 'workspaces';
    readonly displayName = "Workspaces";
    readonly defaultIncluded = true;
    readonly portability: 'platformSpecific';
    export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<WorkspacesSection>>;
    /** 单元清单（零 I/O）：一条工作区记录 = 一个单元；标题缺失时退回 id。 */
    listUnits(section: ExportSection<WorkspacesSection>): ExportUnit[];
    analyzeImport(data: WorkspacesSection, ctx: ImportContext): Promise<PlanItem[]>;
    applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult>;
    /**
     * 全部分区收尾之后（finalizeImport）：把本次导入的工作区记录里声明的会话登记进工作区（issue #45 缺口②）。
     *
     * 为什么要等所有分区收尾：DSH 的 attachSession 要读会话日志的 header 并按 cwd 的 realpath 校验，
     * 而 workspaces 在 APPLY_ORDER 里排在 sessions 之前 —— 在 applyItem 里登记等于「会话还没写完/还没
     * 按映射改写」就去登记，必然被拒。所以这条动作必须等会话分区写完且首帧改写/归位完成之后。
     *
     * 登记目标 = 备份记录声明的 sessionIds **∪ 本包真正带数据的会话**（后者是 issue #45 ③ 的兜底：
     * 注册表 sessionIds 覆盖率极低，旧包甚至完全不含用户勾选那几次对话的 id）。
     *
     * 结果如实上报：**带数据却登记不上**（含 attach 能力缺失 / 找不到工作区实体）→ warning 并给出真实原因；
     * 只是「备份声明了、本次没带数据」的包外会话不计入失败（路径映射救不了它，误导用户去改映射更糟）。
     * 绝不静默失败（导入不因会话登记失败而整体失败，但报告里必须看得见）。
     */
    finalizeImport(ctx: ImportContext): Promise<ApplyResult[]>;
    validate(data: WorkspacesSection, msg?: MsgFunc): Promise<ValidationResult>;
}
