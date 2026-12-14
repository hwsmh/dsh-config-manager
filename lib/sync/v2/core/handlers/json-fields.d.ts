/**
 * `json-deep` handler：字段级 JSON 三方合并。
 *
 * 复用 v1 的 `mergeJsonValues`（`src/sync/text-merge.ts`，计划 §10 A8 指定口径）——
 * 不重写一份字段合并逻辑，避免 v1/v2 对同一份配置给出不同裁决。
 *
 * 本文件只多做三件事：
 * 1. **严格解析**：任一侧不是合法 JSON ⇒ `unmergeable('unparseable')`，绝不退化成整份覆盖。
 * 2. **叶级坐标**：把 v1 的点号路径翻成 `$.a.b`，并携带 base/local/remote 三方叶值。
 * 3. **保留本机排版**：合并成功时按 local 的缩进/换行/结尾换行回写，只换内容不换格式。
 */
import type { MergeHandler } from '../../contracts.ts';
export declare const JSON_FIELDS_HANDLER_ID = "json-deep";
/** 高优先级：`.json` 必须由结构化合并处理，不能被文本合并抢走。 */
export declare const JSON_FIELDS_PRIORITY = 100;
/** 结构化合并成功时的策略串（进 UI 与日志，必须能解释自己）。 */
export declare const JSON_FIELDS_STRATEGY = "json-deep: field-level three-way merge, keeping local indentation and key order";
/**
 * JSON 字段级合并。
 *
 * 前置条件：三侧都必须存在（删除/新增语义由 `core/merge.ts` 的引擎级守卫先裁决，
 * 走到 handler 的一定是「三侧都在」）；不满足时按 `delete-vs-modify` 报冲突而不是猜。
 */
export declare function createJsonFieldsHandler(): MergeHandler;
