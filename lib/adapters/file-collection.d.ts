import type { MsgFunc } from '../core/messages.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';
import type { ApplyResult, ConfigAdapter, ExportOptions, ExportSection, ExportUnit, HostContext, ImportContext, PlanItem, Portability, SectionPreview, ValidationResult } from '../core/types.ts';
/**
 * 尝试把文件前段字节解码为可读 UTF-8 文本预览（纯展示用）。
 * 含 NUL 字节或非法 UTF-8（二进制 / 压缩文件）返回 undefined；超过 2 KiB 时回退掉末尾可能被截断的
 * 多字节 UTF-8 序列并加省略号，保证有效解码且不拖大计划响应。
 */
export declare function decodeTextPreview(bytes: Uint8Array): string | undefined;
/**
 * 文件类分区导出的**单分区累计字节闸门**：分区内文件内容合计放不下的单元整块剔除（见 export()）。
 *
 * 取值 = `BUNDLE_MAX_BYTES`（2 GiB，`src/utils/zip.ts` 的单一事实源）。单分区不可能大于整包，
 * 所以分区闸门与整包闸门同值 —— 用户要的是「整包 2 GiB」，若分区仍卡 256 MiB，sessions 这种
 * 独占大头的分区永远进不去，整包上限就成了空话。
 *
 * 改造前取 256 MiB 的四条依据，逐条说明为何不再成立（不是顺手放宽）：
 *  1) **对称性** —— 旧值与导入侧上传上限 256 MiB 对齐，避免「导出成功、传不回来」（审计 F-12）。
 *     现在上传上限同步抬到 2 GiB（`routes/import.ts` 的 `MAX_UPLOAD_BYTES = BUNDLE_MAX_BYTES`），
 *     对称性由「同一个常量」保证，而不是两个手抄的数字。
 *  2) **内存峰值** —— 旧值把「单分区常驻」钳在 256 MiB。2 GiB 的固定数**不能**再当内存保护用
 *     （不同机器空闲内存差一个数量级），改由运行期闸门判：`core/bundle-memory.ts` 按
 *     「已收集字节 × 2 > 空闲内存 × 60%」明确拒绝并建议分卷。
 *  3) **与同类上限同量级** —— 市场包 64 MiB / JSON 64 MiB / tarball 100 MiB 都是**外部输入**的
 *     信任边界；本闸门管的是**用户自己的数据**，两者没有必须同量级的理由。
 *  4) **按分区而不是按整包** —— 不变：超限信息必须能落到「哪个分区、哪些单元」才可执行。
 *
 * 超限时**绝不静默**：被整块剔除的单元清单进 ExportSection.warnings（导出报告可见）。
 */
export declare const MAX_FILE_SECTION_BYTES: number;
/**
 * 告警文案里的体积（人类可读；纯数值格式化，不含用户可见散文）。
 *
 * 导出给子类：attachments 的体积可见性告警（`export.attachmentsLargeUnit/Total`）必须与这里
 * 同一套单位口径，否则同一份导出报告里会出现 "120.0 MiB" 与 "122880 KiB" 两种说法。
 */
export declare function formatBytes(bytes: number): string;
/**
 * 单分区字节闸门剔除的单元（`ExportSection.droppedUnits` 的元素，计划 §4 D4 / RT-53）。
 *
 * `paths` 只在「单元 id 反推不出成员清单」时才填 —— attachments 是唯一这样的分区：同一
 * `sha256:<hex>` 在附件库里可能折叠 `v1/file-objects/<sha>` 与 `v1/files/<sha>/<name>` 两条
 * 相对路径（字节还不同）。会话/技能这类单元 id 本身就是路径前缀，再抄一遍成员没有新信息。
 */
export interface DroppedUnit {
    unitId: string;
    paths?: string[];
}
/**
 * 导入写盘的**单一收口**：所有「把包内字节落到 home」的写入都必须经 `writeImportFile`。
 *
 * 为什么要收口：8 处 `ctx.target.fs.writeFile` 门面写点 + 3 处大条目裸 fs 分支各自为政
 * （台账 §10.2），围栏只能逐个补、漏一个就留一条写穿路径。收成一处后，判定只需存在一次，
 * 新写点也无法「忘记接围栏」——它拿不到别的写入口。
 *
 * **根必须由调用方显式给出**（台账 B11）：`pluginData` / `pluginAssets` 的根是**系统主目录**
 * （`sectionFileRoot() === 'osHome'`，`plugin-data.ts` 调 super 前把 `fs` 与 `osHomeDir` 一起换掉），
 * 其余分区是 `$DSH_HOME`。`ctx.target.fs` 只是「当前分区那一侧的」门面，它自己认不出这个
 * 相对路径该落在哪个根。统一拿 `ctx.target.homeDir` 判，会把两个 osHome 分区判成**假越界**
 * （或反过来假放行）。故本接口不接受「不给根」的调用。
 */
export interface ImportWriteRequest {
    /** 分区 id —— 只用于诊断（哪个分区被拒），不参与判定 */
    readonly section: SectionId;
    /**
     * 该分区文件目标的根（绝对路径）。
     * `osHome` 分区用 `osHomeDirOf(ctx.target)`，其余用 `ctx.target.homeDir`。
     */
    readonly root: string;
    /** 门面写入口径的路径：根内相对路径，或根内的绝对路径（与 `ctx.target.fs.writeFile` 完全一致） */
    readonly target: string;
    readonly data: Uint8Array;
}
/**
 * 经宿主门面写一个导入文件（**唯一写入口**）。
 *
 * 围栏（`root` 边界 + 父级 realpath 投影）**在写入的这一刻**跑，不是计划期跑一次就完：
 * 计划期判过、写入前目标被换成链接（junction / symlink）的窗口由这里合上（RV-06「执行前复查」）。
 *
 * 拒绝时抛带 `code` 的错误而不是返回 —— 本函数是写原语，没有「部分成功」可表达；
 * 适配器层（`applyItem`）另有同一道判定并把它翻成 `{ ok:false }`，两侧同步。
 */
export declare function writeImportFile(ctx: ImportContext, request: ImportWriteRequest): Promise<void>;
/** 围栏拒绝的错误码（自定义值，**不占用 errno 名**；与 `atomic-write` 的 `SYMLINK_REJECTED` 同族不同源）。 */
export declare const IMPORT_WRITE_ESCAPE_CODE = "IMPORT_PATH_ESCAPE";
/**
 * 导入写入目标的围栏判定：`null` = 允许，否则是机器码（`parent-escape` / `target-symlink` /
 * `target-unreadable` / `parent-unresolvable`）。
 *
 * `root` 必须是**该分区自己的根**（台账 B11：`pluginData`/`pluginAssets` 是系统主目录，其余是
 * `$DSH_HOME`）。判定本身只走 `utils/target-safety.ts` 的单一实现，写路径上不另抄一份。
 *
 * 每次调用都新建 checker ⇒ 祖先缓存只在一次判定内有效，**不跨条目复用**：跨条目缓存会把
 * 「上一条目的真实路径」当成这一条的，正是 TOCTOU 想挡的那种陈旧判断。
 */
export declare function importWriteDenial(root: string, target: string): string | null;
export declare abstract class FileCollectionAdapter implements ConfigAdapter<FilesSection> {
    /** 文件集合：`relativePath` 是身份而非配置 → 永不被导入时的前缀映射改写（见 ConfigAdapter.fileCollection） */
    readonly fileCollection = true;
    /**
     * P2：接受「超大条目落盘旁路」（`ImportContext.externalEntries`）。
     *
     * 文件类分区的身份就是字节（相对路径 + SHA-256）：比对可流式计算、写盘可 `copyFile`，
     * 全程不需要把整条内容放进内存。JSON / patch 类分区要解析内容，拿不到字节就没法工作 ⇒ 保持关闭。
     */
    readonly supportsExternalEntries: boolean;
    abstract readonly id: SectionId;
    abstract readonly displayName: string;
    abstract readonly defaultIncluded: boolean;
    abstract readonly portability: Portability;
    /** 相对 homeDir 的基准目录（与 core/backup.ts FILE_BASES 一致） */
    abstract readonly baseDir: string;
    /**
     * 预览阶段 `stat` 的并发上限（只在 `mode === 'size'` 用；内容读取仍按原顺序串行）。
     *
     * 为什么需要：预览对**每个文件**都要一次 `statInfo`，此前是纯串行 —— Windows 上单次
     * stat 常被 Defender 拦到 5–10 ms，会话树 400+ 文件、附件树数千对象就成了几秒的「加载慢」
     * （用户实测报障）。`stat` 之间无依赖、也不占内存，是并发收益最高的那一段。
     *
     * 取值依据：实测同一批 20k 次 stat，串行 2356 ms / 16 路 908 ms / 24 路 841 ms —— 16 路已拿到
     * 绝大部分收益，再往上对机械盘与网络盘反而更糟（磁盘队列拥塞）。也因此**不**做成配置项。
     */
    protected readonly previewStatConcurrency = 16;
    /**
     * 最小可拆单元的 id（相对 baseDir 的路径）。
     *
     * 缺省 = **首个路径段** —— 目录 bundle 整体成一个单元，这是技能/会话/预设的正确粒度
     * （拆开即失效）。平铺文件即自身。pluginFiles / self 覆写为「整条相对路径」：
     * 它们的白名单文件彼此独立，不构成 bundle。
     */
    protected unitIdOf(relativePath: string): string;
    /** 清单里的路径 → 相对 baseDir 的路径（baseDir 为空表示整目录即根）。 */
    protected relPathOf(rel: string): string;
    /**
     * 单分区累计字节上限（缺省 MAX_FILE_SECTION_BYTES = 2 GiB，见该常量注释）。
     *
     * 生产代码不覆写；留成受保护方法只为让测试能构造「超限」场景（真实阈值 256 MiB 无法在单测里
     * 造出来而不吃掉 256 MiB 内存）。若要给用户配置入口，应走 ExportOptions（src/core/types.ts），
     * 而不是在子类里飘一个隐式默认值。
     */
    protected sectionByteLimit(): number;
    /**
     * 闸门整块剔除某单元时要写进 `droppedUnits[].paths` 的相对路径（缺省 undefined = 不填）。
     *
     * 钩子而不是在基类硬算：只有子类知道「单元 id ↔ 成员路径」的口径（attachments 是附件库布局，
     * 会话/技能是路径前缀）。`relPaths` 是闸门判定时**已经分好组**的成员，零额外 I/O、零额外枚举。
     */
    protected droppedUnitPaths(_unitId: string, _relPaths: readonly string[]): string[] | undefined;
    /**
     * `analyzeImport` 并发预读的累计驻留字节上限（超过即退回串行读）。
     *
     * 生产代码不覆写；留成受保护方法只为让测试能构造「越阈值」场景 —— 真实 32 MiB 在单测里
     * 要么吃掉内存、要么得伪造体积，都不如直接把阈值压到几十字节（同 `sectionByteLimit()` 的理由）。
     */
    protected analyzeReadPrefetchBytes(): number;
    /**
     * 条目级选择（Phase 1）：只导出白名单命中的单元。
     *
     * 过滤发生在 readFile **之前** —— 未勾选的文件不读盘，大分区（sessions）取消勾选后
     * 导出耗时应显著下降。allow === undefined（键缺省）= 全量，与改造前完全一致。
     */
    /**
     * 单元级预筛选钩子（缺省 null = 不筛选）。
     *
     * 子类可据 `options` 与清单计算「允许导出的单元」子集（如 sessions 的「最新 N 个」，
     * 见 core/session-select.ts）；`keep: null` = 本次不施加单元级筛选（但仍可带告警）。
     * 在 readFile **之前**执行：未入选的文件不读盘。
     */
    protected restrictUnits(_ctx: HostContext, _rels: readonly string[], _options: ExportOptions): Promise<{
        keep: Set<string> | null;
        warnings: string[];
    } | null>;
    export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>>;
    /**
     * 只读预览（`/export-preview`）：与 `export()` **共用同一个内核**（`collect`），
     * 只把「读文件内容 + SHA-256」换成 `ctx.fs.statSize`。
     *
     * 为什么必须共用：预览说的「会带哪些单元、各多大」就是用户勾选的依据，一旦与真实导出
     * 分叉，用户会按预览勾选却拿到不同的包（`file-collection.test.ts` 逐项断言两者相等）。
     */
    preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>>;
    /**
     * 分区收集内核（`export` / `preview` 共用）。
     *
     * - `mode === 'content'`：读文件内容 + 算 SHA-256（真实导出）；
     * - `mode === 'size'`：只取字节数（`ctx.fs.statSize`），不解码、不哈希（预览）。
     *
     * 两种模式共用**同一套**单元分组、条目级白名单、单分区字节闸门与告警生成 ——
     * 因此「预览的单元 / 体积 / 告警」与「导出的单元 / 体积 / 告警」逐项相等。
     *
     * 返回值里的 `entries` **只含** `relativePath`/`data`/`contentHash` 三个字段：
     * `FilesSection` 是备份格式的一部分，多带内部字段会被序列化出去；体积走旁路 `sizes`。
     */
    private collect;
    /**
     * 分区清单枚举（`export` / `preview` 共用；两者必须走同一份清单，否则预览与导出分叉）。
     *
     * **单文件分区必须覆写它**：`AgentInstructionsAdapter` 的 `baseDir` 是 ''（AGENTS.md 就放在
     * `$DSH_HOME` 根），走缺省实现会递归**整个 home** —— 实测 4016 个文件 / 242 MB / 4.8 s，而且
     * 选择器会把 `profiles/`、`sessions/`、`attachments/` 这些无关目录当成该分区的「单元」。
     */
    protected listRelPaths(ctx: HostContext): Promise<RecursiveListing>;
    /**
     * 链接目标的敏感复核（P0-4b / F3-02）。
     *
     * 为什么必须在收集侧再做一次：`isSensitiveHomeRel` / `isSensitiveFileName` 判的都是**名字**，
     * 而文件链接的「名字」是链接名、内容是目标字节 —— `skills/keys/x → ~/.dsh/.credentials.yaml`
     * 两边都不命中，凭据明文就会以 `x` 的名字进包（实测确认）。判据只从这里取，两份单一来源：
     * `utils/paths.ts` 的 `isSensitiveHomeRel`（凭据/token 形态）+ `core/backup-plan.ts` 的
     * `isSensitiveFileName`（凭据名 / 私钥证书形态）。
     *
     * 判定在 adapter（而不是 walker）里做的原因：敏感表在 core，`utils/` 不得反向依赖 core；
     * walker 只如实记录 `followedFileLinks`（链接名 → 目标），判定留给消费方。
     *
     * @returns 命中的链接自身的 homeDir 相对路径（调用方据此把它们从收集面剔除）
     */
    protected dropSensitiveLinks(listing: RecursiveListing): string[];
    /**
     * 读一个成员文件。
     *
     * - `content`：读内容并按需算 SHA-256（真实导出）；
     * - `size`：优先 `ctx.fs.statSize`（只 stat，不读内容）；门面未实现或返回 null（文件消失 /
     *   读不到）时**退回 readFile** —— 与改造前把「读不到」暴露成同一个错误，绝不把未知体积
     *   当成 0（0 会让字节闸门少算，把本该剔除的单元放进预览，预览与导出就分叉了）。
     *
     * 受保护而非私有（issue #71）：`SkillsAdapter` 的成员有一部分**不在磁盘上**
     * （来自 `ctx.skills` 技能服务的技能被重建成 `<name>/SKILL.md` 虚拟路径），
     * 需要在这里按路径分流 —— 覆写后基类的单元分组 / 字节闸门 / 告警 / 预览-导出一致性全部照旧。
     */
    protected readMember(ctx: HostContext, rel: string, mode: 'content' | 'size', statTimes?: Map<string, number>): Promise<{
        data: Uint8Array;
        sizeBytes: number;
        contentHash: string;
    }>;
    /**
     * 本机同一条目的摘要：能定位真实文件就分块哈希（内存 = 一块），否则退回整读。
     *
     * 2 GiB 会话日志在旁路分支上必须走前者 —— 否则「比对」这一步就把峰值拉回 2 GiB。
     */
    private digestLocal;
    /** 单元清单（零 I/O：直接由 export 产物归并）。 */
    listUnits(section: ExportSection<FilesSection>): ExportUnit[];
    /**
     * **身份内容**（相对 baseDir 路径 + 盘上/包内字节 → 参与哈希与导出的字节）。
     *
     * 缺省 = **原字节**：对文件类分区来说「相对路径 + 内容哈希」就是身份语义，不得改动。
     * 覆写者只应用于剔除**不属于「配置身份」的易变字段**（见 SelfAdapter 的两个调度配置：
     * 运行态每轮都被改写，整文件哈希会恒判 Conflict —— issue #73；同一批字段还会让
     * 分区 hash 每轮都变 → 自动同步每轮真推一次 —— issue #127）。
     *
     * 用途有两处，且**必须共用同一份字节**，否则「判等」与「落地」分叉：
     *   1. analyzeImport 的幂等判定（包内 vs 盘上）；
     *   2. collect() 的导出载荷与 contentHash —— hashSection 按字节算分区 hash，
     *      载荷里留着易变字段就等于每轮都判「本地有改动」。
     * 两条契约：
     *   1. **必须收敛**：applyItem 写盘后再分析一次必须判 Skip，否则同步永不收敛；
     *   2. **未改写时返回同一引用** —— 调用方据此复用导入侧已算好的 contentHash，
     *      不给 sessions 这类大分区白算一遍哈希。
     * 判不出可比形态（解析失败等）时必须**原样返回**：绝不把「判不出来」当成「相同」或「不同」。
     */
    protected comparableContent(_relativePath: string, data: Uint8Array): Uint8Array;
    /**
     * 有界并发预读本机文件（**只做读**，不做任何判定、不产出任何计划项）。
     *
     * 并发度复用 `previewStatConcurrency`（16）：读之间无依赖，与预览的 `stat` 是同一类 I/O 洪峰
     * （实测 20k 次串行 2356 ms / 16 路 908 ms，见该字段注释），所以不另造第二个上限数字。
     *
     * 三条硬约束：
     *  1. **保序**：`返回[i]` 恒对应 `relPaths[i]` —— `mapLimit` 本身保序，槽位又按 index 归位；
     *     完成的先后不参与任何判定，冲突/创建/Skip 的顺序与串行版逐字相同。
     *  2. **内存有界**：每批（= 一个并发窗口）读完后把字节计入驻留量；一旦超过
     *     `analyzeReadPrefetchBytes()` 就停止预读，剩余条目返回 `defer`，由判定循环单条串行读
     *     （读完即丢）。越阈值既不失败、也不放成无上限并发。
     *  3. **不吞异常**：单条读的失败也是一条数据（`error` 槽位），交给判定循环按 errno 分流。
     */
    private prefetchLocalEntries;
    analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]>;
    /**
     * 写入前是否拦截 `$DSH_HOME` 保留内部路径（profiles/、sessions/ 等）。
     * 缺省 true；`PluginDataAdapter` 对 `osHome` / `absolute` 根由自身按根精确拦截，避免误杀 `~/sessions` 等合法目录。
     */
    /**
     * 预览（size 模式）是否允许按 `ctx.fs` 预取 stat（P2-05：多根适配器如 `PluginDataAdapter`
     * 的 relPath 含 osHome / dshHome / absolute 三根，需覆写为 false 以走按根切换的 `readMember`）。
     */
    protected shouldPrefetchPreviewStat(): boolean;
    protected enforceReservedInternalRel(_item: PlanItem, _ctx: ImportContext): boolean;
    applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult>;
    /**
     * 经宿主门面写一个文件，并把「目标被占用」翻译成用户能动作的文案。
     *
     * 为什么单独包一层：门面写是「同目录 tmp + rename」，而 Windows 上目标只要有**任何打开的
     * 句柄**，rename 就恒返 EPERM，重试也用尽。此时真实原因是「DSH 正在用这份日志」，用户要做的
     * 是关掉 DSH 再重试；把裸 EPERM 抛上去只能得到一句 operation not permitted，还会在
     * `rollbackOnError=true` 下把整笔导入回滚掉。所以这里显式识别占用码并给出可动作的文案。
     */
    private writeThroughFacade;
    /**
     * 本分区文件目标的根（绝对路径）。
     *
     * 台账 B11：`pluginData` / `pluginAssets` 的根是**系统主目录**，其余分区是 `$DSH_HOME`。
     * 根选择只走 `core/backup.ts` 的单一事实源（`sectionFileRoot` / `osHomeDirOf`），不在写路径上另猜。
     */
    private sectionRootAbs;
    /**
     * 结构校验（5 个文件类分区共用：skills / agentPresets / agentInstructions / sessions / self）。
     *
     * **整段样板都接入共享骨架 `validateJsonSection`** —— t7 接入 version 守卫与形状检查收尾，t11 接入
     * object 守卫；dataVersion 由注册表按 `this.id` 派生，等价于此前的字面量 `!== 1`
     * （SECTION_DATA_VERSION = 1）。本类里已无手写样板。
     *
     * object 守卫的**文案**为什么还要参数：文件类分区历史上用的是**专用消息键**
     * `adapter.validate.fileSection`（'文件分区数据必须是对象'，不含 `{subject}` 占位符），与骨架缺省的
     * `adapter.validate.object` + `{subject}` 是**键**级差异 —— 第 5 参 subject 补不了它。t11 给骨架加了
     * 可选第 6 参 `objectMessageKey`，这里传专用键：5 个分区的用户可见报错文案与改造前**逐字相同**，
     * 同时不放任何手写样板。等价由 src/adapters/file-collection.test.ts 与 outputs/t7-equiv/ 的差分脚本钉住。
     */
    validate(data: FilesSection, msg?: MsgFunc): Promise<ValidationResult>;
}
