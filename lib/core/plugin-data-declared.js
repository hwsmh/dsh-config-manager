/**
 * 「已安装插件自述数据目录（dsh.dataDirs）」的**单一扫描实现**。
 *
 * 为什么单独一个模块：这份扫描有两个消费者 ——
 *  - \`pluginData\` / \`pluginAssets\` adapter（决定要收集哪些区域）；
 *  - \`plugins\` adapter（导出选择器「按插件看」需要知道**每个插件自己声明的数据区域**，
 *    才能在不读任何数据目录的前提下画出树骨架）。
 * 两处各写一份必然漂移（同一条铁律：同一事实只有一份实现）。
 *
 * 语义（与改造前 plugin-data.ts 的私有实现逐字一致）：
 *  - 读的是 **profile 实际安装**的那份 manifest（\`profiles/<profile>/node_modules/<pkg>/package.json\`），
 *    不是全局目录 —— 同一个包在不同 profile 可以是不同版本，声明必须取本 profile 装的；
 *  - 读不到（未安装 / 无声明 / 形状非法）一律跳过：本机制是**附加**信息，绝不因为一个包读不出来
 *    就影响内置来源或整次导出；
 *  - 本函数**不缓存**（缓存策略由调用方决定：pluginData 有实例级 TTL 缓存，plugins 有模块级缓存）。
 */
import { MAX_TOTAL_DECLARED_AREAS, parseDeclaredAreas } from './plugin-data-registry.js';
/** 单次扫描最多读取多少个已安装插件的 manifest（防御性上限：profile 依赖数量异常时不无限读） */
export const MAX_DECLARED_PACKAGES = 300;
/**
 * 解析声明时用的 profile 目录名。
 *
 * 与 DSH 的 profile 解析同口径：空 / undefined = \`web\`（与改造前的私有实现一致）。
 */
export function declaredProfileName(profile) {
    return profile !== undefined && profile !== '' ? profile : 'web';
}
/** 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。 */
/**
 * 读本 profile 的 `dependencies` 键（C 的包白名单）。
 *
 * 与 `scanDeclaredDataSources` 同一份读取口径：只读本 profile 装的 manifest、读不到就是空；
 * 上限与声明扫描同一个 `maxPackages`（异常 manifest 不放大读取成本）。
 */
export async function readProfileDependencies(ctx, maxPackages = MAX_DECLARED_PACKAGES) {
    return (await readProfileDependenciesVia((rel) => ctx.fs.readFile(rel), ctx.profile, maxPackages)).deps;
}
/** 读本 profile 的 `dependencies` 键并返回是否超限截断（AUD-15：绝不静默截断）。 */
export async function readProfileDependenciesDetailed(ctx, maxPackages = MAX_DECLARED_PACKAGES) {
    return readProfileDependenciesVia((rel) => ctx.fs.readFile(rel), ctx.profile, maxPackages);
}
/** 端口版：`readProfileDependenciesDetailed` 的唯一实现（GUI 与离线 CLI 共用）。 */
export async function readProfileDependenciesVia(read, profile, maxPackages = MAX_DECLARED_PACKAGES) {
    const base = 'profiles/' + declaredProfileName(profile);
    try {
        const raw = await read(base + '/package.json');
        const parsed = JSON.parse(new TextDecoder().decode(raw));
        const dep = parsed?.dependencies;
        if (dep === null || typeof dep !== 'object')
            return { deps: [], truncated: 0 };
        const sorted = Object.keys(dep)
            .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return { deps: sorted.slice(0, maxPackages), truncated: Math.max(0, sorted.length - maxPackages) };
    }
    catch {
        return { deps: [], truncated: 0 };
    }
}
/**
 * 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。
 *
 * **逐区域**：某条区域写坏了只丢那一条，同一声明的其它区域照常返回，坏的那条进 dropped
 * 让调用方点名（旧实现走 parseDeclaredDataDirs，一条坏声明作废整个插件的数据 —— 审计 A4）。
 */
export async function scanDeclaredDataSources(ctx, maxPackages = MAX_DECLARED_PACKAGES) {
    return scanDeclaredDataSourcesVia((rel) => ctx.fs.readFile(rel), ctx.profile, maxPackages);
}
/** 端口版：`scanDeclaredDataSources` 的唯一实现（GUI 与离线 CLI 共用同一套扫描语义）。 */
export async function scanDeclaredDataSourcesVia(read, profile, maxPackages = MAX_DECLARED_PACKAGES) {
    const base = 'profiles/' + declaredProfileName(profile);
    const sources = [];
    const dropped = [];
    const warnings = [];
    let warningsOverflow = 0;
    let areasTruncated = 0;
    let totalAreasKept = 0;
    const truncatedPackages = [];
    const { deps, truncated: packagesTruncated } = await readProfileDependenciesVia(read, profile, maxPackages);
    for (const name of deps) {
        try {
            const raw = await read(base + '/node_modules/' + name + '/package.json');
            const manifest = JSON.parse(new TextDecoder().decode(raw));
            const parsed = parseDeclaredAreas(name, manifest);
            let pkgTruncated = parsed.areasTruncated;
            if (parsed.source !== null) {
                const room = MAX_TOTAL_DECLARED_AREAS - totalAreasKept;
                if (room <= 0) {
                    pkgTruncated += parsed.source.areas.length;
                }
                else if (parsed.source.areas.length > room) {
                    pkgTruncated += parsed.source.areas.length - room;
                    sources.push({ ...parsed.source, areas: parsed.source.areas.slice(0, room) });
                    totalAreasKept += room;
                }
                else {
                    sources.push(parsed.source);
                    totalAreasKept += parsed.source.areas.length;
                }
            }
            if (pkgTruncated > 0) {
                areasTruncated += pkgTruncated;
                truncatedPackages.push({ packageName: name, truncated: pkgTruncated });
            }
            for (const d of parsed.dropped)
                dropped.push({ packageName: name, path: d.path, reason: d.reason });
            for (const w of parsed.warnings)
                warnings.push({ packageName: name, ...w });
            warningsOverflow += parsed.warningsOverflow;
        }
        catch {
            // 未安装 / 无 manifest → 无声明，跳过
        }
    }
    return { sources, dropped, warnings, warningsOverflow, areasTruncated, truncatedPackages, packagesTruncated };
}
//# sourceMappingURL=plugin-data-declared.js.map