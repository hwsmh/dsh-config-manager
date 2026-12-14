import { SYNC_V2_MAX_OBJECT_BYTES } from './v2/contracts.js';
/** pluginData 单个分区的字节硬上限（= 64 MiB，与对象级闸门同源）。 */
export const PLUGIN_DATA_SYNC_MAX_BYTES = SYNC_V2_MAX_OBJECT_BYTES;
/** 超限错误码（与 `object-too-large` 并列，绝不混用）。 */
export const PLUGIN_DATA_TOO_LARGE_CODE = 'plugin-data-too-large';
/** pluginData 分区超过 {@link PLUGIN_DATA_SYNC_MAX_BYTES}（**不带截断的半截载荷**）。 */
export class PluginDataSectionTooLargeError extends Error {
    code = PLUGIN_DATA_TOO_LARGE_CODE;
    section;
    bytes;
    limit;
    constructor(section, bytes, limit) {
        super(`${PLUGIN_DATA_TOO_LARGE_CODE}: ${section} is ${bytes} bytes, over the ${limit}-byte section limit; nothing was shipped`);
        this.name = 'PluginDataSectionTooLargeError';
        this.section = section;
        this.bytes = bytes;
        this.limit = limit;
    }
}
/**
 * 分区级字节闸门：**只对 pluginData 生效**，其余分区零行为变化（返回 undefined 即放行）。
 * 超过上限直接抛 {@link PluginDataSectionTooLargeError}（调用方按「该分区失败」处理，不写半截载荷）。
 */
export function assertPluginDataSectionBytes(section, sizes, limit = PLUGIN_DATA_SYNC_MAX_BYTES) {
    if (section !== 'pluginData')
        return;
    let total = 0;
    for (const size of sizes)
        total += size;
    if (total > limit)
        throw new PluginDataSectionTooLargeError(section, total, limit);
}
//# sourceMappingURL=plugin-data-limit.js.map