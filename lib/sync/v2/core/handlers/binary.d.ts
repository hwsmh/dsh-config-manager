/**
 * `binary` handler：二进制对象只做 hash 判定 + 版本替换，绝不做内容合并。
 *
 * 语义边界（别在这里加"聪明"逻辑）：
 * - 两侧字节相同 ⇒ 直接采用（`merged`），这是唯一能自动收敛的情形。
 * - 两侧不同 ⇒ `conflict('binary-conflict')`，冲突记录里只放 **摘要**（hash + size），
 *   不把整份二进制塞进 detail：冲突记录会进 journal / review 队列 / UI，
 *   大对象塞进去会把这三处一起拖垮。真正的"选哪一侧"由 review 队列的用户裁决完成，
 *   本 handler 不做方向性选择。
 */
import type { MergeHandler, ObjectPath } from '../../contracts.ts';
export declare const BINARY_HANDLER_ID = "binary";
/** 低于文本合并、高于未知兜底：明确是二进制的对象不该落到 unknown-safe 的通用措辞里。 */
export declare const BINARY_HANDLER_PRIORITY = 20;
export declare const BINARY_STRATEGY_IDENTICAL = "binary: both sides have the same bytes, adopt as-is";
/** 该路径是否被明确判定为二进制。 */
export declare function isBinaryPath(path: ObjectPath): boolean;
export declare function createBinaryHandler(): MergeHandler;
/**
 * 字节相等判定。
 *
 * 对 1 MiB 以内的对象逐字节比对；更大的对象改用「长度 + sha256」两段判据——
 * 逐字节仍正确，但大文件在热路径上没必要走两遍内存。两条路径都由同一个函数决定，
 * 避免不同 handler 各自实现一份"看起来相等"。
 */
export declare function bytesEqual(a: Uint8Array, b: Uint8Array): boolean;
/** 诊断用：本该走到 binary 却拿到了未定义内容时的说明（引擎级守卫的断言锚点）。 */
export declare function binaryPreconditionHint(path: ObjectPath): string;
