/**
 * 执行单元的去重键。
 *
 * 同一 provider 的同一分区在一轮里只执行一次：重复入队会变成「同一路径两个写者」，
 * 正是 R-12 要灭的形态（跨进程另算，见 core/ 的 StateStore）。
 */
export function planItemKey(item) {
    return `${item.providerId}::${item.sectionId}`;
}
//# sourceMappingURL=types.js.map