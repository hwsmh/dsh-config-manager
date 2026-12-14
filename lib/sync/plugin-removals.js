import { registerMessageCatalog } from '../core/engine-locale.js';
import { planItemsNeedRestart } from '../core/analyzer-ineffective.js';
import { PLUGIN_NPM_ITEM_PREFIX } from '../adapters/plugins.js';
import { isBundlesOnlyEntry } from '../core/plugin-cli.js';
import { mergeKeyedList } from './merge-keyed.js';
import { patchIdentityContext, patchLineIdentity } from './patch-line-identity.js';
import { mergeJsonValues } from './text-merge.js';
/**
 * 把执行层的卸载结果里**失败**的那些记进计划（成功项不记）。
 *
 * 为什么放在本模块而不是执行层：`sync/plugin-removal-apply.ts` 只负责跑命令并返回
 * `{ name, ok, message }`，它不需要知道「未生效项」长什么样；把「哪些算失败」的判据
 * 收在计划类型旁边，引擎与测试共用同一份语义，也就不会出现两处口径不一致。
 *
 * 追加语义：多次调用会累积（去重按 name，后到的 message 覆盖先到的同一条），
 * 不改 `removals` / `conflicts` / `kept`。
 */
export function recordPluginRemovalFailures(plan, results) {
    const failed = results.filter((r) => !r.ok && typeof r.name === 'string' && r.name !== '');
    if (failed.length === 0)
        return plan;
    const merged = new Map();
    for (const f of plan.failedRemovals ?? [])
        merged.set(f.name, f);
    for (const f of failed)
        merged.set(f.name, { name: f.name, ...(f.message === undefined ? {} : { message: f.message }) });
    plan.failedRemovals = [...merged.values()];
    return plan;
}
function byName(list) {
    const map = new Map();
    for (const p of list ?? []) {
        if (p !== null && typeof p === 'object' && typeof p.name === 'string' && p.name !== '')
            map.set(p.name, p);
    }
    return map;
}
/**
 * 一条 kept 记录（issue #176）：版本只在「这一侧确实有这个值」时带上。
 * 空串是 adapter 对「版本未知」的既有表示（见 `pluginEntriesOf`），不算证据，一律不带。
 */
function keptOf(ancestor, reason, local) {
    const localVersion = local?.version;
    return {
        name: ancestor.name,
        reason,
        ...(typeof ancestor.version === 'string' && ancestor.version !== '' ? { ancestorVersion: ancestor.version } : {}),
        ...(typeof localVersion === 'string' && localVersion !== '' ? { localVersion } : {}),
    };
}
/** 判定「该不该删」。调用方只在 `applied` 含 plugins 时才真正执行。 */
export function planPluginRemovals(input) {
    const plan = { removals: [], conflicts: [], kept: [] };
    if (input.ancestor === undefined)
        return plan; // 没有祖先：无删除语义（无法区分「对方删了」与「本机独有」）
    const remote = byName(input.remote);
    const local = byName(input.local);
    for (const a of input.ancestor) {
        const name = a.name;
        if (typeof name !== 'string' || name === '')
            continue;
        if (remote.has(name)) {
            plan.kept.push(keptOf(a, 'still-in-remote'));
            continue;
        }
        if (input.selfName !== undefined && name === input.selfName) {
            plan.kept.push(keptOf(a, 'self', local.get(name)));
            continue;
        }
        const l = local.get(name);
        if (isBundlesOnlyEntry(a) || (l !== undefined && isBundlesOnlyEntry(l))) {
            plan.kept.push(keptOf(a, 'bundles-only', l));
            continue;
        }
        if (l === undefined) {
            plan.kept.push(keptOf(a, 'not-installed'));
            continue;
        }
        if (!input.enabled) {
            plan.kept.push(keptOf(a, 'switch-off', l));
            continue;
        }
        if (l.version !== a.version) {
            plan.conflicts.push({ name, reason: 'version-changed', ancestorVersion: a.version, localVersion: l.version });
            continue;
        }
        plan.removals.push({ name, version: a.version, ...(a.spec === undefined ? {} : { spec: a.spec }) });
    }
    return plan;
}
/* --------------------------------------------------------------- 分区级三方合并 */
/** 形状闸门：不认识就交回通用路径（畸形数据由通用路径拒绝，这里不另造一套判定）。 */
function asPlugins(data) {
    if (data === null || typeof data !== 'object')
        return undefined;
    const obj = data;
    if (obj.version !== 1 || !Array.isArray(obj.plugins))
        return undefined;
    return data;
}
/** 决定「同一个插件是否还是同一个东西」的身份字段（version + 来源 spec + bundlesOnly 形态）。 */
function entryKey(e) {
    return [e.version ?? '', e.spec ?? '', e.bundlesOnly === true ? '1' : '0'].join('\u0000');
}
/** patch 行的键分隔符：file 与 lineId 各自可能含任意字符，用 NUL 才不会撞键。 */
const PATCH_KEY_SEP = '\u0000';
/** patch 行的身份键 = file + lineId（同一文件里 lineId 才是行身份；issue #145）。 */
function patchLineKey(line) {
    return [line.file ?? '', line.lineId ?? ''].join(PATCH_KEY_SEP);
}
/** 本地 tarball 的身份（同包名 = 同一条目；内容变了才算改过）。 */
function tarballIdentity(t) {
    return JSON.stringify({ version: t.version ?? '', relativePath: t.relativePath ?? '', base64: t.base64 ?? '' });
}
/** patch 文件的身份（同相对路径 = 同一条目）。 */
function patchFileIdentity(f) {
    return JSON.stringify({ relativePath: f.relativePath ?? '', base64: f.base64 ?? '' });
}
/**
 * plugins 分区的按键三方合并（`merge.ts` 的 `GRANULAR_MERGES.plugins`）。
 *
 * 逐条规则见 `merge-keyed.ts`；本函数只负责「四条有序集合各用什么键与身份」以及
 * `pnpmWorkspace` 原文的三方（两侧都改且不同 → overlap 交人工，与通用 JSON 合并同口径）。
 *
 * 形状不认识（`version !== 1` 或缺 plugins 数组）时返回 `undefined`：畸形数据交回通用路径的
 * 形状闸门，这里不另造第二套拒绝逻辑。
 */
export function mergePluginsSection(local, remote, ancestor, hooks = {}) {
    const l = asPlugins(local);
    const r = asPlugins(remote);
    if (l === undefined || r === undefined)
        return undefined;
    const a = ancestor === undefined ? undefined : asPlugins(ancestor);
    if (ancestor !== undefined && a === undefined)
        return undefined;
    // 开关只决定「远端删了要不要真删」，不再决定钩子是否介入（issue #145 解耦）。
    const followDelete = hooks.deletePlugins === true;
    const selfName = hooks.selfPluginName ?? '';
    const plugins = mergeKeyedList({
        local: l.plugins,
        remote: r.plugins,
        ancestor: a?.plugins,
        spec: {
            keyOf: (p) => (typeof p.name === 'string' ? p.name : ''),
            identityOf: (p) => entryKey(p),
            pathOf: (name) => `plugins.${name}`,
            followDelete,
            // 自身条目永不删、永不报冲突：删了等于把正在跑的宿主插件卸掉。
            keepLocal: (p) => selfName !== '' && p.name === selfName,
            // 版本/来源听远端（本机没改过它才走这条分支），启停是本机 UI 态 —— 恒留本机，
            // 否则远端升一次版本就把用户在本机关掉的插件改回启用（复审 P0-2）。
            compose: (local, remote) => ({ ...remote, enabled: local.enabled }),
        },
    });
    const patch = mergeKeyedList({
        local: l.patch ?? [],
        remote: r.patch ?? [],
        ancestor: a?.patch,
        spec: {
            keyOf: patchLineKey,
            // 身份按三侧 redactedPaths 并集归一化：本机被剥空、远端明文的同一行算「没改过」（门②）。
            // 并集路径每键只解析一次（上下文），三侧各自比较时复用 —— 行多时不再逐次重解析。
            identityContextOf: (peers) => patchIdentityContext(peers),
            identityOf: (line, peers, context) => patchLineIdentity(line, peers, context),
            // 冲突路径带 lineId：同一文件里两行各自冲突时必须能分辨（复审 P2）。
            pathOf: (key) => {
                const [file = '', lineId = ''] = key.split(PATCH_KEY_SEP);
                return `patch.${file}#${lineId}`;
            },
            // 外壳列表**不跟随删除**：deletePlugins 的语义是「远端删了插件」，不是「远端删了 MCP 配置」
            // —— 跟着删会把本机还在用的 patch 行 / tarball 一起丢掉（复审 P1-1）。
            followDelete: false,
        },
    });
    const tarballs = mergeKeyedList({
        local: l.localTarballs ?? [],
        remote: r.localTarballs ?? [],
        ancestor: a?.localTarballs,
        spec: {
            keyOf: (t) => (typeof t.packageName === 'string' ? t.packageName : ''),
            identityOf: (t) => tarballIdentity(t),
            pathOf: (key) => `localTarballs.${key}`,
            followDelete: false, // 同上：开关只管插件清单（复审 P1-1）
        },
    });
    const files = mergeKeyedList({
        local: l.patchFiles ?? [],
        remote: r.patchFiles ?? [],
        ancestor: a?.patchFiles,
        spec: {
            keyOf: (f) => (typeof f.relativePath === 'string' ? f.relativePath : ''),
            identityOf: (f) => patchFileIdentity(f),
            pathOf: (key) => `patchFiles.${key}`,
            followDelete: false, // 同上：开关只管插件清单（复审 P1-1）
        },
    });
    // 形状不支持按键合并（同键重复 / 非对象条目 / 无身份键）：交回通用路径，
    // 绝不在这里「留一条丢一条」（复审 P1-2）。
    if (plugins.malformed || patch.malformed || tarballs.malformed || files.malformed)
        return undefined;
    const conflicts = [
        ...plugins.conflicts,
        ...patch.conflicts,
        ...tarballs.conflicts,
        ...files.conflicts,
    ];
    let mergePoints = plugins.mergePoints + patch.mergePoints + tarballs.mergePoints + files.mergePoints;
    // pnpm-workspace 原文：标量/对象三方。两侧都改且不同 → overlap（不猜用哪一份）。
    // null 与「没有这个键」在语义上是同一件事（adapter 没有 patch 组时导出 null），
    // 但三方合并之后必须按**原始形态**写回：本机原本带这个键就继续写 null，不能抹成缺键（复审 P0-1）。
    const wsCarried = 'pnpmWorkspace' in l || 'pnpmWorkspace' in r;
    const wsLocal = l.pnpmWorkspace ?? null;
    const wsRemote = r.pnpmWorkspace ?? null;
    const wsAncestor = a?.pnpmWorkspace ?? null;
    const ws = mergeJsonValues(wsAncestor, wsLocal, wsRemote, 'pnpmWorkspace');
    const wsMerged = ws.ok ? ws.merged : undefined;
    if (!ws.ok) {
        for (const _ of ws.conflicts) {
            conflicts.push({
                path: 'pnpmWorkspace',
                kind: 'key',
                reason: 'overlap',
                autoMergeAttempted: true,
                local: wsLocal ?? null,
                remote: wsRemote ?? null,
                ancestor: wsAncestor ?? null,
            });
        }
    }
    else if (wsMerged !== wsLocal) {
        mergePoints += 1;
    }
    if (conflicts.length > 0)
        return { merged: l, conflicts, mergePoints };
    // 以远端为底再盖本机：远端独有的未知/将来字段被采纳，而不是被本机形状悄悄吞掉（复审 P2）。
    const next = { ...r, ...l };
    next.plugins = plugins.merged;
    next.patch = patch.merged;
    // 可选字段只在「本机或合并结果里确实有」时写回：不擅自在载荷里新增空字段。
    if (l.localTarballs !== undefined || tarballs.merged.length > 0)
        next.localTarballs = tarballs.merged;
    else
        delete next.localTarballs;
    if (l.patchFiles !== undefined || files.merged.length > 0)
        next.patchFiles = files.merged;
    else
        delete next.patchFiles;
    // 只有「两侧都没带这个键、合并也没产出值」才删键；否则原样写回（含 null）。
    // 把 null 抹成缺键会让合并结果与两侧都不等 ⇒ 每轮都判「已合并」，永不收敛（复审 P0-1）。
    if (wsMerged === undefined || (wsMerged === null && !wsCarried))
        delete next.pnpmWorkspace;
    else
        next.pnpmWorkspace = wsMerged;
    return { merged: next, conflicts: [], mergePoints };
}
/* ------------------------------------------- issue #154：应用报告里的「没落地 / 跳过」 */
/**
 * 一个计划项是否走 **npm 安装/升级通道**（issue #152 / D-6 的唯一判据，审计 AUD-D2-1）。
 *
 * `plugin:<pkg>` 是 `PluginsAdapter.applyItem` 自己用来分派到安装分支的既有形状
 * （`adapters/plugins.ts` 导出的 `PLUGIN_NPM_ITEM_PREFIX`），这里复用同一个常量、不另立第二套前缀判断。
 * 插件分区里还有两种**非 npm** 的 `Update`，绝不能连带摘掉（它们是配置写入）：
 * - `patch:<lineId>` → 写 `cordis.patch.yml` 的行（adapter 也按 `patch:` 前缀分派）；
 * - `plugins:pnpm-workspace` → 写 `pnpm-workspace.yaml`；
 * - `plugins:patch:<file>` → 写 profile 的 `patches/*.patch`（前缀带 s，天然不匹配）。
 * `bundlesOnly` 项虽然也是 `plugin:<pkg>`，但它是 `Create`（只声明 `dsh.profile.bundles`），
 * 不在 `Install` / `Update` 里 —— D-6 的硬边界由此同时成立。
 */
function isNpmInstallItem(item) {
    return item.id.startsWith(PLUGIN_NPM_ITEM_PREFIX) && (item.kind === 'Install' || item.kind === 'Update');
}
/**
 * 安装开关关闭时，把 **npm 安装/升级计划项**摘成 `Skip`（issue #152 / D-6）。
 *
 * 为什么在计划层摘、而不是在适配器里拦：`Skip` 是 `planItemWritesTarget()`（`core/backup.ts`）
 * 既有的「不写目标」口径 —— 执行侧据此**不调 `applyItem`**（于是 `plugins.install` 一次都不会
 * 被调），报告侧 `projectApplyReport()` 又把它记成 `ApplyReport.skipped`（用户选择，不是未生效，
 * 也不产生重启信号）。`needsRestart` 用 `planItemsNeedRestart` 按**摘完之后的 items** 重算 ——
 * 否则 `executeImportPlan` 会拿计划里的旧种子继续报「需要重启」（审计 AUD-R4-1）。
 * 判据因此只有一处，两条执行路径（merge / applyItems）各接一行。
 * 删除通道不归它管：那归 `deletePlugins`。
 */
export function gatePluginInstalls(plan, installPlugins) {
    if (installPlugins)
        return plan;
    const items = plan.items.map((item) => (isNpmInstallItem(item) ? { ...item, kind: 'Skip' } : item));
    return { ...plan, items, needsRestart: planItemsNeedRestart(items) };
}
/**
 * 本轮是否**真的**装/升级成功了 npm 插件 —— 只有成功才该提示重启（审计 AUD-D2-3）。
 *
 * 用执行结果的 `ok` 而不是计划里的 `Install`：开关关闭（此时计划项已被摘成 `Skip`）、安装失败、
 * 版本不符的 warning 都不算。`plugin:` 前缀保证不会把 patch 行 / pnpm-workspace 的写入算进来。
 */
export function pluginInstallsLanded(items, executed) {
    const npmIds = new Set(items.filter((item) => isNpmInstallItem(item)).map((item) => item.id));
    return (executed ?? []).some((entry) => entry.status === 'ok' && npmIds.has(entry.itemId));
}
// issue #154：未生效项按类别分句（逐项原因照旧，这条只说清规模）。
// 第四档 `bundle-declare`（宿主自带层只声明、不进 npm 通道）来自 `src/adapters/plugins.ts` 的
// `BUNDLE_DECLARE_CATEGORY`：同值两处；该常量未随适配器导出，这里保留本地副本。
const BUNDLE_DECLARE_CATEGORY = 'bundle-declare';
const zh = {
    'sync.pluginEnvNotRestored': '插件环境未恢复：{installs} 个安装失败、{updates} 个更新失败、{removes} 个删除失败',
    'sync.pluginEnvNotRestoredOther': '、另有 {other} 个 bundle 声明未生效',
};
const en = {
    'sync.pluginEnvNotRestored': 'The plugin environment was not restored: {installs} install failure(s), {updates} update failure(s), {removes} removal failure(s)',
    'sync.pluginEnvNotRestoredOther': ', plus {other} bundle declaration(s) not applied',
};
registerMessageCatalog({ id: 'sync-plugin-apply-report', zh, en });
/**
 * 把「未生效项」「引擎跳过项」「插件环境汇总句」算成一份报告字段（issue #154）。
 *
 * 为什么在这里而不在引擎里：口径（哪种类别、哪个真分区、什么算跳过）必须单点可测，
 * 而 `sync-engine.ts` 受体量棘轮约束 —— 仓库既定解法就是下沉到领域模块。
 */
export function projectApplyReport(input) {
    const failures = input.removalPlan === undefined
        ? []
        : recordPluginRemovalFailures(input.removalPlan, input.removalResults ?? []).failedRemovals ?? [];
    const ineffective = [
        ...(input.ineffective ?? []),
        // itemId 用 `plugin-remove:<name>`（安装项是 `plugin:<name>`）：同一个包可能既有安装失败、
        // 又有卸载失败，id 撞车会让「逐项可定位」失效；真分区由 sectionId 给出。
        ...failures.map((f) => ({
            itemId: `plugin-remove:${f.name}`,
            adapter: 'plugin',
            ...(f.message === undefined ? {} : { message: f.message }),
            category: 'plugin-remove',
            sectionId: 'plugins',
        })),
    ];
    const skipped = [];
    const sectionOf = new Map(input.items.map((i) => [i.id, i.adapter]));
    for (const e of input.executed ?? []) {
        if (e.status !== 'skipped' || e.skippedByUser === true)
            continue;
        const sectionId = sectionOf.get(e.itemId);
        skipped.push({
            itemId: e.itemId,
            // 展示分类沿用既有 ineffective 口径（itemId 前缀）；真分区由 sectionId 单独给出
            adapter: e.itemId.split(':')[0] ?? e.itemId,
            ...(sectionId === undefined ? {} : { sectionId }),
        });
    }
    const count = (category) => ineffective.filter((i) => i.category === category).length;
    const installs = count('plugin-install');
    const updates = count('plugin-update');
    const removes = count('plugin-remove');
    // 第四档只在真出现时**追加**一句：为 0 时整句不出现（不写「0 个 bundle 声明」这种噪声）。
    const others = count(BUNDLE_DECLARE_CATEGORY);
    const pluginFailures = installs + updates + removes;
    return {
        ineffective,
        skipped,
        // 触发条件仍是「插件通道确实有失败」（纯声明失败不凑「0 个安装失败」，逐项 warning 已说明原因）；
        // 一旦有，第四档按实际条数补在后面，于是句子里的数字与 `ineffective` 长度对得上。
        warnings: pluginFailures === 0
            ? []
            : [input.msg('sync.pluginEnvNotRestored', { installs, updates, removes })
                    + (others === 0 ? '' : input.msg('sync.pluginEnvNotRestoredOther', { other: others }))],
    };
}
//# sourceMappingURL=plugin-removals.js.map