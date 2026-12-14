/**
 * `unknown-safe` handler：认不出类型的对象**不自动合并**，一律产冲突交给用户裁决。
 *
 * 为什么这是安全默认：未知类型意味着我们不知道它的语法（可能是某个工具的私有格式、
 * 可能是带签名/校验和的文件、可能是跨行结构严格的配置）。任何"行级合并"都可能产出
 * 语法上合法、语义上损坏的文件，而这种损坏通常要等到下一次被工具读取才暴露。
 * 计划 R-07 / R-04 的口径一致：宁可让用户多看一条冲突，不可静默损坏内容。
 *
 * 唯一例外：两侧字节完全相同 ⇒ 直接采用（不存在"合"这个动作，也就没有损坏风险）。
 */
import type { MergeHandler } from '../../contracts.ts';
export declare const UNKNOWN_HANDLER_ID = "unknown-safe";
/** 最低优先级：链上最后一个兜底。 */
export declare const UNKNOWN_HANDLER_PRIORITY = 0;
export declare const UNKNOWN_STRATEGY_IDENTICAL = "unknown-safe: both sides have the same bytes, adopt as-is";
export declare const UNKNOWN_CONFLICT_CODE = "unknown-type";
export declare function createUnknownHandler(): MergeHandler;
