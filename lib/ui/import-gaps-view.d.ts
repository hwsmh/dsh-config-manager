import type { ImportGapCode, ImportGapKind } from '../core/import-gaps.ts';
import type { UiTextKey } from './i18n.ts';
import type { ImportPlan, PlanItem } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';
/** 一条缺口（**码 + 路径**；文案由组件按码取字典渲染，禁在此拼中文） */
export interface ImportGapViewItem {
    kind: ImportGapKind;
    code: ImportGapCode;
    severity: 'info' | 'warning' | 'error';
    /** 涉及的 home 相对路径（能定位时才有） */
    path?: string;
    /** 来自哪个计划项（界面「点缺口 → 定位到计划项」） */
    itemId?: string;
    sectionId?: SectionId;
    /** 计数型缺口的条数 */
    count?: number;
}
export interface ImportGapsView {
    needsRestart: ImportGapViewItem[];
    needsManual: ImportGapViewItem[];
    skipped: ImportGapViewItem[];
}
/** 构建结果页缺口清单（客户端可见事实）。 */
export declare function buildImportGapsView(input: {
    items: readonly PlanItem[];
}): ImportGapsView;
/** 三组是否全空（调用方据此决定面板渲染与「全部完成」文案） */
export declare function isEmptyGapsView(gaps: ImportGapsView): boolean;
/** 展平：重启 → 手工 → 跳过（即用户处理顺序） */
export declare function flattenGapsView(gaps: ImportGapsView): ImportGapViewItem[];
/** 结果页用：从计划里算缺口（`plan` 为 null 时给空视图）。 */
export declare function importGapsViewOf(plan: ImportPlan | null | undefined): ImportGapsView;
/**
 * 去掉已由别处（收尾清单 `NextStepsCard`）逐条展示过的码 —— 同一件事在结果页只出现一次
 * （AGENTS.md §2「界面只留能改变用户决定的信息」）。
 *
 * 只去 `plugin-install` / `mcp-restart`：`importNextSteps()` 的 `restartRequiredItems()` 对这两个码
 * 是**同源且必然覆盖**的（`kind==='Install'` / `adapter==='mcp'` 非 Skip/Warning），它还会带上
 * 计划项描述。`credentials` 不去重：缺口说的是「计划里有凭据项」，收尾清单说的是「宿主回报
 * 这些值确实为空」，两者不是同一个事实。
 */
export declare function omitGapCodes(gaps: ImportGapsView, codes: readonly ImportGapCode[]): ImportGapsView;
/** 结果页面板要展示的缺口（已去掉收尾清单覆盖的码）。 */
export declare function outstandingGapsView(plan: ImportPlan | null | undefined): ImportGapsView;
/** 「成功且零告警」是否允许出现（计划 §3j：有缺口就不许说全部完成）。 */
export declare function hasOutstandingGaps(plan: ImportPlan | null | undefined): boolean;
/** 缺口码的文案键（穷尽 18 个码，新增码会在此编译失败）。 */
export declare function gapCodeTextKey(code: ImportGapCode): UiTextKey;
/** 分组标题的文案键。 */
export declare function gapKindTextKey(kind: ImportGapKind): UiTextKey;
