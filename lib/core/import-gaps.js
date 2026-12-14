/**
 * 导入缺口清单（计划 D5 / §3b / §3e / §3q）—— **纯函数**，不读盘、不 fetch、不 spawn。
 *
 * 为什么必须纯：同一份清单有三个消费者（导入执行结果的告警、缺口面板、CLI 报告），而它们对
 * 「什么算缺失」必须逐字一致。任何一处自己 `readdir` 一次，三处就会在「读不到」与「确实没有」
 * 之间分叉 —— 这正是计划 §3q 明确禁止的退化（「读不到即产 unreadable 缺口，绝不退化成没有」）。
 * 因此全部输入都在参数里：计划项、`manifest.skipped`、`manifest.extrasSkipped`、包内链接载体
 * `meta/extras/symlinks.json`（D5：链接信息不在 manifest 里），以及可选的「目标机现状」快照。
 *
 * 三组固定为 `needsRestart` / `needsManual` / `skipped`（计划 §3b 的口径）：
 *  - `needsRestart`：写了但不重启不生效（插件落盘 / MCP / 按原样写入启动关键文件 / 需重新安装）；
 *  - `needsManual`：本进程做什么都不够，必须人来做（重填凭据 / 装外部 CLI / profile 内文件）；
 *  - `skipped`：本次没进盘（预算、敏感剔除、链接结构不还原、目标机已存在、写入被拒）。
 *
 * 分层：只依赖 `schema/**` 的**类型**与 `core` 内的纯判据模块；零 `@deepseek-ai` 依赖。
 */
import { isBootCriticalRel, isRawRestartRel } from './boot-paths.js';
import { isSensitiveFileName } from './backup-plan.js';
import { engineMsg } from './messages-core.js';
/** 会写目标、且落在 `plugins/` 下 → 内容复制了但插件仍需安装 */
const NEEDS_INSTALL_PREFIX = 'plugins/';
function severityRank(severity) {
    return severity === 'error' ? 0 : severity === 'warning' ? 1 : 2;
}
/** 稳定排序：同组内 error → warning → info，再按路径（缺路径的排后）。纯函数内部用。 */
function sortGroup(gaps) {
    return gaps.sort((a, b) => {
        const bySeverity = severityRank(a.severity) - severityRank(b.severity);
        if (bySeverity !== 0)
            return bySeverity;
        return (a.path ?? a.itemId ?? '').localeCompare(b.path ?? b.itemId ?? '');
    });
}
/**
 * 这一项是否真的会写目标（只有真写了才允许报「按原样写入 / 需重启」）。
 *
 * 口径（写侧同款，两处都只认同一条判据）：`Create` 一定写；`Conflict`/`Update` 只有在
 * **人对这一项**选过 `useImported`（`decidedBy:'item'`）时才写 —— 全局 `strategy:'replace'`
 * 产出的 `Update` 不带 `conflict`，`adapters/extras.ts` 的 `overwriteRequested()` 会拒写。
 *
 * 为什么按计划项而不是执行结果判：本函数在**分析期**就被调用（`extrasGapLines` 把缺口清单
 * 追加进 warnings），那时还没有 `executed`；结果页用的是 `ui/import-gaps-view.ts` 的镜像实现。
 * 两边同一条口径 ⇒ 计划期的「需注意」与结果页的「没写」不会互相打脸。
 */
function grantsWrite(item) {
    return item.conflict?.resolution === 'useImported' && item.conflict?.decidedBy === 'item';
}
/**
 * 构建缺口清单（纯函数）。
 *
 * 判定顺序即语义：
 *  1) 计划项本身携带的分类（`kind==='Error'` / `Conflict+severity:'error'` / `Install` / `MissingSecret`
 *     / `MissingDependency` / 目标机已存在）—— 适配器已经定过性，这里**不重新判**，只翻译成缺口；
 *  2) `manifest.skipped`（计数型）与 `manifest.extrasSkipped`（逐条）—— 包没带走的字节；
 *  3) 包内链接载体 —— 链接结构不还原；读不出时如实说「未知」。
 *
 * 为什么不在这里重新判「危险目标」：写侧与计划侧共用 `utils/paths.ts` 的 `extrasRiskReason()`
 * 与 `BOOT_CRITICAL_RELS`，适配器产出的 `severity:'error'` 就是那两份表的结论。缺口清单再判一次
 * 只会引入第三份判定并埋下漂移（同一路径两边结论不同 = 界面与执行不一致）。
 */
export function buildImportGaps(input) {
    const msg = input.msg ?? engineMsg;
    const needsRestart = [];
    const needsManual = [];
    const skipped = [];
    for (const item of input.items) {
        const ref = item.target?.ref;
        const isExtras = item.adapter === 'extras';
        // 1) 结构上不可写（计划 §3p.1 第一类）：适配器已判 Error，这里只分桶。
        if (item.kind === 'Error') {
            const sensitive = ref !== undefined && ref !== '' && isSensitiveFileName(ref);
            if (isExtras || sensitive) {
                skipped.push({
                    kind: 'skipped',
                    code: sensitive ? 'sensitive' : 'unwritable',
                    severity: 'error',
                    text: sensitive
                        ? msg('core.gaps.skipped.sensitive', { path: ref })
                        : (item.description),
                    ...(ref !== undefined && ref !== '' ? { path: ref } : {}),
                    itemId: item.id,
                    sectionId: item.adapter,
                    ...(sensitive ? { skipCode: 'sensitive' } : {}),
                });
            }
            continue;
        }
        // 2) 可执行面 / 启动关键（§3p.1 第二类）：
        //    a. 危险目标的**冲突**项（`severity:'error'`，本机已有且不同）；
        //    b. 启动关键的 `Create` / `Update`。
        //    只有**真的会写**的项才允许进 `needsRestart`（raw-write）与 `partial-coverage`：
        //    写都没发生却报「按原样写入需重启」，就是用户可见的假话（H3；2026-11-28 对抗复现）。
        //    没写的项一律改报一条人工项，指回决策页逐项选择。
        if (isExtras && ref !== undefined) {
            const dangerousConflict = item.kind === 'Conflict' && item.severity === 'error';
            const bootCritical = isBootCriticalRel(ref);
            const bootWriting = bootCritical && (item.kind === 'Create' || item.kind === 'Update');
            if (dangerousConflict || bootWriting) {
                if (item.kind === 'Create' || grantsWrite(item)) {
                    if (bootCritical) {
                        needsRestart.push({
                            kind: 'needsRestart', code: 'raw-write', severity: 'warning',
                            text: msg('core.gaps.restart.rawWrite', { path: ref }), path: ref, itemId: item.id, sectionId: item.adapter,
                        });
                    }
                    if (isRawRestartRel(ref)) {
                        needsManual.push({
                            kind: 'needsManual', code: 'partial-coverage', severity: 'error',
                            text: msg('core.gaps.restart.partialCoverage', { path: ref }), path: ref, itemId: item.id, sectionId: item.adapter,
                        });
                    }
                }
                else {
                    // 未获逐项确认 = 盘面一个字节都没动：危险目标按「需逐条定」呈现，启动关键的再加一句
                    // 「未写入」口径（`Update` 来自全局 replace，本来就没有可决策项，文案仍指回逐项决策，
                    // 不另造第三套措辞）。
                    needsManual.push({
                        kind: 'needsManual', code: 'executable-surface', severity: 'error',
                        text: bootCritical
                            ? msg('core.gaps.manual.executableSurfaceUnconfirmed', { path: ref })
                            : msg('core.gaps.manual.executableSurface', { path: ref }),
                        path: ref, itemId: item.id, sectionId: item.adapter,
                    });
                }
                continue;
            }
        }
        // 3) 普通冲突：目标机已有内容且未覆盖（§3b：逐条带 path + sizeBytes/mtimeMs）。
        if (isExtras && item.kind === 'Conflict' && ref !== undefined) {
            const fact = input.targetFacts?.get(ref);
            skipped.push({
                kind: 'skipped', code: 'existing-target', severity: 'info',
                text: fact === undefined
                    ? msg('core.gaps.skipped.existingTarget', { path: ref })
                    : msg('core.gaps.skipped.existingTargetSized', {
                        path: ref, size: String(fact.sizeBytes), mtime: new Date(fact.mtimeMs).toISOString(),
                    }),
                path: ref, itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        // 4) 已复制但需重新安装（plugins/ 下的一切写入都属此类：DSH 只从自己的清单装插件）。
        if (isExtras && (item.kind === 'Create' || item.kind === 'Update') && ref !== undefined
            && ref.startsWith(NEEDS_INSTALL_PREFIX)) {
            const dir = ref.split('/')[0] ?? 'plugins';
            needsRestart.push({
                kind: 'needsRestart', code: 'needs-install', severity: 'warning',
                text: msg('core.gaps.restart.needsInstall', { path: ref, dir }), path: ref, itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        // 5) 非文件类：插件安装 / MCP / 凭据 / 外部依赖。
        if (item.kind === 'Install') {
            needsRestart.push({
                kind: 'needsRestart', code: 'plugin-install', severity: 'warning',
                text: msg('core.gaps.restart.plugin', { name: item.label ?? item.id }), itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        if (item.adapter === 'mcp' && item.kind !== 'Skip' && item.kind !== 'Warning') {
            needsRestart.push({
                kind: 'needsRestart', code: 'mcp-restart', severity: 'info',
                text: msg('core.gaps.restart.mcp', { name: item.label ?? item.id }), itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        if (item.kind === 'MissingSecret') {
            needsManual.push({
                kind: 'needsManual', code: 'credentials', severity: 'warning',
                text: msg('core.gaps.manual.credentials', { ref: item.target?.file ?? item.id.replace(/^secret:/, '') }),
                itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        if (item.kind === 'MissingDependency') {
            needsManual.push({
                kind: 'needsManual', code: 'external-dependency', severity: 'warning',
                text: msg('core.gaps.manual.externalDependency', { name: item.missingDependency ?? item.label ?? item.id }),
                itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        // 5b) 第三方插件数据的目标位置读不出（计划 §3.4 三格表第三格「存在但读不出 → 跳过」）：
        //     适配器已判好 `Skip`，这里只把它翻译成「本次没带走」的缺口，不重新判可读性。
        //     判据只看分区归属 + `target.ref`：非 pluginData/pluginAssets 的 `Skip`（如 mcp 的
        //     计划期跳过）与缺 `ref` 的形状都不产缺口 —— 后者没有可显示的路径，报出去就是一条
        //     指不到任何地方的告警。
        if ((item.adapter === 'pluginData' || item.adapter === 'pluginAssets')
            && item.kind === 'Skip' && ref !== undefined && ref !== '') {
            skipped.push({
                kind: 'skipped', code: 'target-unreadable', severity: 'warning',
                text: msg('core.gaps.skipped.targetUnreadable', { path: ref }),
                path: ref, itemId: item.id, sectionId: item.adapter,
            });
            continue;
        }
        // 6) profile 内文件：随包走但不随迁移生效（DSH 只认本机 profile 目录）。
        // `target` 上 `file` 与 `ref` 都是可选的：计划项带 `target` 但两个字段都没填是合法形状
        // （结构类 Error 项就没有），所以两个访问都要兜住缺省 —— 缺 `ref` 时抛 TypeError 会把
        // 整份「缺什么清单」变成一次崩溃，而那正是用户最需要看到清单的时刻。
        const profileRel = item.target?.file?.startsWith('profiles/') === true
            ? item.target.file
            : (item.target?.ref?.startsWith('profiles/') === true ? item.target.ref : undefined);
        if (profileRel !== undefined) {
            needsManual.push({
                kind: 'needsManual', code: 'profile-manual', severity: 'info',
                text: msg('core.gaps.manual.profile', { path: profileRel }), path: profileRel, itemId: item.id, sectionId: item.adapter,
            });
        }
    }
    // 7) 包没带走的字节：计数型（预算断言）+ 逐条（extrasSkipped）。
    for (const entry of input.manifestSkipped ?? []) {
        if (entry.count <= 0)
            continue;
        skipped.push({
            kind: 'skipped', code: 'budget', severity: 'info',
            text: msg('core.gaps.skipped.budget', { code: entry.code, count: String(entry.count) }),
            count: entry.count,
        });
    }
    for (const entry of input.extrasSkipped ?? []) {
        skipped.push({
            kind: 'skipped', code: 'extras-skipped', severity: 'info',
            text: msg('core.gaps.skipped.extras', {
                path: entry.path, bytes: String(entry.bytes), reason: entry.reason,
            }),
            path: entry.path,
        });
    }
    // 8) 链接结构：只记录不还原；读不出时如实说未知（§3q，绝不退化成「没有链接」）。
    if (input.symlinks === null) {
        skipped.push({
            kind: 'skipped', code: 'unreadable-symlinks', severity: 'warning',
            text: msg('core.gaps.skipped.unreadableSymlinks'),
        });
    }
    else if (input.symlinks !== undefined) {
        for (const link of input.symlinks.links ?? []) {
            // 越界链接（目标写成绝对路径 / 含 `..`）与普通链接都归这一类：两者都「不还原」，
            // 只是越界的那个更该被看见 —— 用 severity 表达，不改 code（界面按 code 分组）。
            const escapes = isEscapeLike(link.target);
            skipped.push({
                kind: 'skipped', code: 'symlink', severity: escapes ? 'warning' : 'info',
                text: msg('core.gaps.skipped.symlink', { path: link.path, target: link.target }),
                path: link.path,
                skipCode: 'symlink',
            });
        }
    }
    return {
        needsRestart: sortGroup(needsRestart),
        needsManual: sortGroup(needsManual),
        skipped: sortGroup(skipped),
    };
}
/** 链接目标是否「指向 home 之外」（绝对路径 / 盘符 / UNC / 含 `..`）—— 越界的链接标成 warning */
function isEscapeLike(target) {
    if (target === '')
        return false;
    if (target.startsWith('/') || target.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(target))
        return true;
    return target.split(/[\\/]/).includes('..');
}
/** 三组是否全空（调用方据此决定「要不要往告警里塞一段缺口摘要」） */
export function isEmptyGaps(gaps) {
    return gaps.needsRestart.length === 0 && gaps.needsManual.length === 0 && gaps.skipped.length === 0;
}
/** 展平并按 重启 → 手工 → 跳过 的顺序（报告/告警渲染用；顺序即用户处理顺序） */
export function flattenGaps(gaps) {
    return [...gaps.needsRestart, ...gaps.needsManual, ...gaps.skipped];
}
/** 供调用方（analyzer）渲染成告警行：一条缺口一行，逐字来自 `text` */
export function renderGapLines(gaps) {
    return flattenGaps(gaps).map((gap) => gap.text);
}
//# sourceMappingURL=import-gaps.js.map