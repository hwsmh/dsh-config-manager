/**
 * 计数或清单 → 数字：宿主回传数字就取数字，回传清单就取长度（两者都是「有多少项」）。
 * 非有限数 / 空 / 形状不符一律 0（调用方据此显示「0 项」，不显示 NaN）。
 */
export declare function countOf(value: number | readonly string[] | undefined): number;
/** 可缺数值 → 数字或 null：只有有限数才算「有值」，其余（缺字段 / null / NaN）一律 null。 */
export declare function numberOrNull(value: number | null | undefined): number | null;
/** 路径/事实清单：逐条脱敏（宿主技术细节不得明文上屏）。 */
export declare function redactLines(values: readonly string[] | undefined): string[];
/** 段可用性：显式 available/restorable 为 false 才算不可用（缺字段 = 宿主没给否定信号）。 */
export declare function segmentAvailable(segment: {
    available?: boolean;
    restorable?: boolean;
}): boolean;
