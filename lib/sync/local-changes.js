import { packageSectionData } from './section-export.js';
import { hashSection } from './sync-state.js';
/**
 * 任一候选分区（= 会进载荷的那一批）的导出 hash ≠ 基线 ⇒ true。
 * - 从未同步（state.sections 为空）→ true；
 * - 基线缺该分区 → true（比不出来的不能当成「没变」）；
 * - 单项导出**读不出** → true（ADV-8）：读不出 ≠ 没变化。旧实现这里 `continue`，于是
 *   「首推时该分区列举 EACCES 失败 ⇒ 基线没前进 ⇒ 恢复权限后仍报没改动」，远端永远缺这个分区，
 *   只能靠用户手动再点一次推送自愈。返回 true 让下一轮（或下一次手动推送）重试；
 *   失败分区在 push 侧本来就单独告警、不阻断其它分区，不会变成「刷屏式空推」。
 * 只读本地导出 + sync-state，不碰远端。
 */
export async function hasLocalSectionChanges(args) {
    const { state, adapters, ctx, scanner, exportSection } = args;
    if (Object.keys(state.sections).length === 0)
        return true;
    for (const adapter of adapters) {
        let section;
        try {
            section = await (exportSection !== undefined
                ? exportSection(adapter)
                : adapter.export(ctx, { includeSecrets: false }));
        }
        catch {
            // 读不出 ≠ 没变化（ADV-8）：说成「没变」等于把不确定当确定，自动同步会永久停在缺分区的状态
            return true;
        }
        // #165：与载荷**同一份字节**（文件类分区同样脱敏/排除后才比 hash）。脱敏必须与上行同源，
        // 否则「脱敏后字节 ≠ 基线里记的那份」⇒ 每轮都判「有改动」⇒ 自动同步每轮真推一次。
        // 基线由 `baseline-record.ts`（recordBaseline）在推送成功后按**同一份载荷字节**写入，
        // 本函数与 `section-export.ts` 的 push 侧共用 `packageSectionData`，故两侧 hash 同源。
        const data = packageSectionData({ adapter, data: section.data, includeSecrets: false, scanner }).data;
        const recorded = state.sections[adapter.id];
        if (recorded === undefined)
            return true;
        if (recorded.hash !== hashSection(data))
            return true;
    }
    return false;
}
//# sourceMappingURL=local-changes.js.map