import type { MsgFunc } from './messages.ts';
import type { PlanItem } from './types.ts';
import type { SkipCode } from '../schema/coverage-map.ts';
import type { SectionId } from '../schema/types.ts';
/** 缺口分组（计划 §3b 三组；组名即界面分区） */
export type ImportGapKind = 'needsRestart' | 'needsManual' | 'skipped';
/** 缺口码（机器码；界面/报告按码翻译，**不**渲染裸枚举） */
export type ImportGapCode = 
/** 插件随包落盘：需安装 + 重启 */
'plugin-install'
/** MCP 配置已写：需重启 */
 | 'mcp-restart'
/** 绕过结构化通道按原样写的启动关键文件（settings/cordis.patch）：需重启 */
 | 'raw-write'
/** `plugins/**` 内容已复制：需重新安装插件 */
 | 'needs-install'
/** 结构化分区只覆盖其中一部分（`PARTIALLY_COVERED_BY` 的落点） */
 | 'partial-coverage'
/** 凭据需在本机重填 */
 | 'credentials'
/** 依赖外部 CLI / 插件 */
 | 'external-dependency'
/** profile 内文件需人工处理 */
 | 'profile-manual'
/** 含可执行面（`!!js` / NODE_OPTIONS / scripts / 脚本文件），默认不写 */
 | 'executable-surface'
/** `manifest.skipped` 的计数型缺口（预算断言） */
 | 'budget'
/** `manifest.extrasSkipped` 的逐条缺口（预算 / 超长） */
 | 'extras-skipped'
/** 敏感文件（凭据 / 密钥）已剔除 */
 | 'sensitive'
/** 链接结构不还原（只记录目标） */
 | 'symlink'
/** 目标机已存在且未覆盖 */
 | 'existing-target'
/** 包内链接载体读不出：链接结构未知（**不**当作「没有链接」） */
 | 'unreadable-symlinks'
/** 计划期就判定为结构上不可写（撞 key / 越界 / 非法名 / 超长 / 链接出界） */
 | 'unwritable'
/** 写侧失败（errno 归一后） */
 | 'write-denied'
/** 目标位置存在但读不出：本次跳过、该分区其余照写（三格表第三格，计划 §3.4） */
 | 'target-unreadable';
/** 一条缺口（**文案已渲染**：界面直接显示 `text`，分组与码用于排序/图标） */
export interface ImportGap {
    kind: ImportGapKind;
    code: ImportGapCode;
    severity: 'info' | 'warning' | 'error';
    /** 已本地化文案（`engineMsg` 渲染结果；禁在此之外硬编码） */
    text: string;
    /** 涉及的 home 相对路径（能定位时才有） */
    path?: string;
    /** 来自哪个计划项（便于界面「点缺口 → 定位到计划项」） */
    itemId?: string;
    sectionId?: SectionId;
    /** 结构性跳过原因（与体检报告同一套封闭集；只在语义确实相同时填） */
    skipCode?: SkipCode;
    /** 计数型缺口的条数（`budget`） */
    count?: number;
}
export interface ImportGaps {
    needsRestart: ImportGap[];
    needsManual: ImportGap[];
    skipped: ImportGap[];
}
/** 包内 `meta/extras/symlinks.json` 的形状（只用得到 path/target） */
export interface ExtrasSymlinkRecord {
    path: string;
    target: string;
}
export interface ExtrasSymlinksSnapshot {
    schemaVersion?: number;
    links?: ExtrasSymlinkRecord[];
}
/** 目标机现状（由宿主探测后传入：本模块保持纯函数，不做 IO） */
export interface ExistingTargetFact {
    sizeBytes: number;
    mtimeMs: number;
}
export interface ImportGapsInput {
    items: readonly PlanItem[];
    /** `manifest.skipped`（计数型：预算断言） */
    manifestSkipped?: readonly {
        code: string;
        count: number;
    }[];
    /** `manifest.extrasSkipped`（逐条：path/bytes/reason） */
    extrasSkipped?: readonly {
        path: string;
        bytes: number;
        reason: string;
    }[];
    /**
     * 包内 `meta/extras/symlinks.json` 的解析结果。
     *  - `undefined` = 包里没有这个载体（旧包）→ 不产缺口；
     *  - `null` = 有但读不出/解析不了 → 产 `unreadable-symlinks`（绝不退化成「没有链接」）；
     *  - 对象 = 按条目逐条产 `symlink`。
     */
    symlinks?: ExtrasSymlinksSnapshot | null;
    /** 可选：目标机现状（`existing-target` 缺口带 sizeBytes/mtimeMs；计划 §3b「3 个文件 → 3 条」） */
    targetFacts?: ReadonlyMap<string, ExistingTargetFact>;
    /** 文案函数（缺省 `engineMsg`；测试可注入固定语言） */
    msg?: MsgFunc;
}
/**
 * 构建缺口清单（纯函数）。
 *
 * 判定顺序即语义：
 *  1) 计划项本身携带的分类（`kind==='Error'` / `Conflict+severity:'error'` / `Install` / `MissingSecret`
 *     / `MissingDependency` / 目标机已存在）—— 适配器已经定过性，这里**不重新判**，只翻译成缺口；
 *  2) `manifest.skipped`（计数型）与 `manifest.extrasSkipped`（逐条）—— 包没带走的字节；
 *  3) 包内链接载体 —— 链接结构不还原；读不出时如实说「未知」。
 *
 * 为什么不在这里重新判「危险目标」：写侧与计划侧共用 `utils/paths.ts` 的 `extrasRiskReason()`
 * 与 `BOOT_CRITICAL_RELS`，适配器产出的 `severity:'error'` 就是那两份表的结论。缺口清单再判一次
 * 只会引入第三份判定并埋下漂移（同一路径两边结论不同 = 界面与执行不一致）。
 */
export declare function buildImportGaps(input: ImportGapsInput): ImportGaps;
/** 三组是否全空（调用方据此决定「要不要往告警里塞一段缺口摘要」） */
export declare function isEmptyGaps(gaps: ImportGaps): boolean;
/** 展平并按 重启 → 手工 → 跳过 的顺序（报告/告警渲染用；顺序即用户处理顺序） */
export declare function flattenGaps(gaps: ImportGaps): ImportGap[];
/** 供调用方（analyzer）渲染成告警行：一条缺口一行，逐字来自 `text` */
export declare function renderGapLines(gaps: ImportGaps): string[];
