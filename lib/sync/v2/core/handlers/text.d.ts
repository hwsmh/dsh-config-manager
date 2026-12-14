/**
 * `text-3way` handler：行级三方文本合并。
 *
 * 复用 v1 的 `mergeBytesThreeWay`（`src/sync/text-merge.ts`）：v1 已经做了
 * 「二进制嗅探 / 超限保护 / 两侧都是合法 JSON 时优先走结构化」这些判断，
 * v2 在这里只做三件事——坐标翻译、策略串、以及把 v1 的 ok:false 分派到契约的四态。
 *
 * 注意一个如实记录的行为：v1 在「三段都解析成 JSON」时会走结构化合并并**重新序列化**，
 * 于是格式（缩进/键序保持，但空白与引号写法可能变）会和原文件不同。这条路径的 strategy
 * 会明确写出 `json-normalized`，不做隐瞒；`.json`/`.jsonc` 的正常路径分别由
 * `json-deep`（严格字段级、保留本机排版）与未知类型安全默认接管，不靠这条兜底。
 */
import type { MergeHandler, ObjectPath } from '../../contracts.ts';
export declare const TEXT_HANDLER_ID = "text-3way";
/** 低于结构化 handler、高于二进制与未知兜底。 */
export declare const TEXT_HANDLER_PRIORITY = 80;
/** 取小写扩展名（含点）；没有扩展名返回空串。 */
export declare function extensionOf(path: ObjectPath): string;
/** 行级三方文本合并。 */
export declare function createTextHandler(): MergeHandler;
/** 供测试与上层诊断：本 handler 是否会把该路径当文本。 */
export declare function isTextPath(path: ObjectPath): boolean;
/** 供测试：确认文本解码也走严格 UTF-8（非法字节应当由嗅探判成 binary）。 */
export declare function canDecodeAsText(bytes: Uint8Array): boolean;
