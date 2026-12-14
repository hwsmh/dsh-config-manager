import type { MergeHandler, ObjectPath } from '../../contracts.ts';
export declare const YAML_HANDLER_ID = "yaml-structured";
/** 低于 `json-deep`（JSON 更严格），高于 `text-3way`。 */
export declare const YAML_HANDLER_PRIORITY = 90;
/** 结构化成功、且需要改写某个块的策略串。 */
export declare const YAML_STRATEGY_SPLICED = "yaml-structured: structural three-way with top-level key surgery (untouched blocks keep their text and comments)";
/** 结构合并结果与本机文本等价，原样沿用本机字节。 */
export declare const YAML_STRATEGY_LOCAL = "yaml-structured: merged result equals local content, keep local text as-is";
/** 结构合并结果等于远端内容（本机未实质改动），采用远端文本。 */
export declare const YAML_STRATEGY_REMOTE = "yaml-structured: merged result equals remote content, use remote text";
/** 根不是 mapping 且无注释时，整份重新序列化。 */
export declare const YAML_STRATEGY_REDUMP = "yaml-redump: no comments to keep, re-serialize the whole merged result";
/** TOML 的降级策略串（`text.ts` 直接用它，保证口径只有一处）。 */
export declare const TOML_DEGRADED_STRATEGY = "toml: no structural parser, degraded to text-3way (line-level three-way; comments near edits may shift)";
/** 该路径是不是 YAML。 */
export declare function isYamlPath(path: ObjectPath): boolean;
/** 该路径是不是 TOML（TOML 一律降级到文本合并，见文件头说明）。 */
export declare function isTomlPath(path: ObjectPath): boolean;
/**
 * YAML 结构化三方合并 handler。
 *
 * 前置条件同其它 handler：三侧都在（删除/新增由引擎级守卫先裁决）。
 */
export declare function createYamlHandler(): MergeHandler;
