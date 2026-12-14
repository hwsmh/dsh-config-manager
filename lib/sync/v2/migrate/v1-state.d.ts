import type { V1StateRead } from './types.ts';
/**
 * 读取 v1 状态文件。四态：
 * - `missing`：ENOENT —— 真的没有（可 nothing-to-migrate）
 * - `unreadable`：其它 errno（权限、占用）—— 带 errno，绝不当作空
 * - `corrupt`：JSON 解析失败或形状不合规 —— 带原因码
 * - `ok`：归一化结果 + 原始字节 sha256（供事后证明「迁移没改 v1 文件」）
 */
export declare function readV1StateFile(absPath: string): Promise<V1StateRead>;
