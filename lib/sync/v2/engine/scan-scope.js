import { SECTION_IDS, SECTION_REGISTRY } from '../../../schema/section-registry.js';
import { defaultSyncSelection, effectiveSections, seedPluginAssetsIncludeFromBackup, seedPluginDataIncludeFromBackup, writeSyncSelection, } from '../../sync-selection.js';
import { channelOf, readSyncConfig } from '../../sync-config.js';
import { readBackupSchedule } from '../../backup-schedule-config.js';
import { currentScanTrigger } from './run-trigger.js';
/**
 * 生效的扫描作用域（每次调用都活取：用户在设置页改完，下一轮就生效，不需要重启）。
 *
 * 读不到通道配置时按 `git` 兜底（v1 的既有约定：未配置通道 = 无通道，取缺省选择集）。
 */
export async function readScanScope(options) {
    const cfg = await readSyncConfig(options.syncDir).catch(() => null);
    const channel = cfg === null ? 'git' : channelOf(cfg);
    let sel = options.selection(channel) ?? defaultSyncSelection();
    const selected = effectiveSections(sel);
    // 档位来源：显式传入优先（测试/预览），否则读当前任务的环境档位（`runPending` 按队列任务设的）。
    const onlyAuto = (options.trigger ?? currentScanTrigger()) === 'auto';
    const excluded = [];
    const participates = (id) => {
        const meta = SECTION_REGISTRY[id];
        if (meta.portability === 'portable')
            return true;
        if (meta.syncOptIn === 'off')
            return false;
        const chosen = selected !== undefined && selected.includes(id);
        if (!chosen) {
            excluded.push({ section: id, reason: 'not-selected' });
            return false;
        }
        // ② 自动同步档：只放行注册表里 'auto' 的可选分区（当前仅 mcp）。
        // pluginData / sessions / workspaces 是 'manual' —— 自动同步绝不带，且原因要看得见。
        if (onlyAuto && meta.syncOptIn !== 'auto') {
            excluded.push({ section: id, reason: 'auto-tier-excluded' });
            return false;
        }
        return true;
    };
    const sections = SECTION_IDS.filter(participates);
    const pluginDataInScope = sections.includes('pluginData');
    const pluginAssetsInScope = sections.includes('pluginAssets');
    // ③ 首启播种：只在「本轮真的要带 pluginData / pluginAssets」且从没播种过时发生。
    const needSeedData = pluginDataInScope && sel.pluginDataInclude === undefined;
    const needSeedAssets = pluginAssetsInScope && sel.pluginAssetsInclude === undefined;
    if (needSeedData || needSeedAssets) {
        const readBackup = options.readBackup ?? (async (dir) => await readBackupSchedule(dir));
        const backup = await readBackup(options.syncRootDir).catch(() => undefined);
        if (needSeedData)
            sel = seedPluginDataIncludeFromBackup(sel, backup?.includeItems?.pluginData);
        if (needSeedAssets)
            sel = seedPluginAssetsIncludeFromBackup(sel, backup?.includeItems?.pluginAssets);
        // 落盘失败不阻断本轮：内存里已经是播种后的值，下次进来还会再试（幂等）。
        await writeSyncSelection(options.syncDir, channel, sel).catch(() => undefined);
    }
    return {
        sections,
        // ② 白名单为空 = 不带任何区域（绝不退化成全量）
        includeItems: {
            pluginData: [...(sel.pluginDataInclude ?? [])],
            ...(pluginAssetsInScope || sel.pluginAssetsInclude !== undefined
                ? { pluginAssets: [...(sel.pluginAssetsInclude ?? [])] }
                : {}),
        },
        excluded,
    };
}
/** 组合根用的构造器（与 `makeSectionScanLocal` 同为 `assemble.ts` 的转出项）。 */
export function makeScanScope(options) {
    return async () => await readScanScope(options);
}
//# sourceMappingURL=scan-scope.js.map