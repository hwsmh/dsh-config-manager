/**
 * 合并预览的**可渲染视图**（分区结果 → 界面结构），与「预览产物能否与基线比对」的判定。
 *
 * 为什么独立成文件：sync-engine 已顶到文件体量棘轮（tests/file-size-ratchet.test.ts），
 * 而这两件事都只依赖 merge.ts 的结果类型与预览文本工具，不碰引擎实例状态；放这里可单测，
 * 也让引擎只管编排。类型经 sync-engine 再导出，既有导入方（model-tools 等）无需改动。
 */
import { isLocalPluginSpec } from '../core/local-plugin-pack.js';
import { CONTENT_ADDRESSED_SECTIONS } from './companion-sections.js';
import { previewTextOf } from './merge-preview-text.js';
import { sectionPayloadBytes } from './section-export.js';
/** `data` 当成 FilesSection 读出的「相对路径 → 字节」表；形态不符（JSON 分区 / 空）返回 undefined。 */
function filesOf(data) {
    const files = data?.files;
    if (!Array.isArray(files))
        return undefined;
    const out = new Map();
    for (const file of files) {
        if (typeof file?.relativePath !== 'string')
            continue;
        out.set(file.relativePath, file.data ?? new Uint8Array());
    }
    return out;
}
function sameBytes(a, b) {
    if (a.byteLength !== b.byteLength)
        return false;
    for (let i = 0; i < a.byteLength; i += 1)
        if (a[i] !== b[i])
            return false;
    return true;
}
/**
 * 内容寻址分区（当前只有 `attachments`）的对象计数；其余分区与「不知道」一律 `undefined`。
 *
 * 口径（与 merge.ts 的 `mergeFilesSectionGranular` 逐条对齐，**不重算合并**，只对已有并集结果分类）：
 *  - 并集 = `result.merged.files`（这就是本轮会写进本机的对象集合）；
 *  - `union` = 并集里**本机没有**的条目 —— 只能是并集从对端带进来的（本机会话不引用它们）；
 *  - `selected` = 并集里本机**有**的条目，但排除「两侧同字节」的那部分：那种条目本机已有、不是变更点
 *    （`mergeFilesSectionGranular` 对它们 `mergePoints` 不计），算进 `selected` 就变成了「会多写一份」；
 *  - 于是 `selected + union` = 本轮并集的对象数；内容寻址分区合并时**恒无祖先**
 *    （`merge.ts` 传 `undefined` 祖先），逐路径都是变更点 ⇒ 该和与 `autoMerged`（`mergePoints` 口径）
 *    相等。决策不是 'merge'（useRemote / keepLocal）时 `autoMerged` 缺省，两个分项照报。
 */
function companionCountsOf(result, inputs) {
    if (!CONTENT_ADDRESSED_SECTIONS.has(result.id))
        return undefined; // 只对伴随分区产出，别给所有分区都塞一遍
    const merged = filesOf(result.merged);
    // 冲突（无 merged）或形态不符 ⇒ 这一趟不会有任何对象落地，但也**不知道**有几个：报 undefined 而非 0
    if (merged === undefined || inputs === null)
        return undefined;
    const localData = inputs.local[result.id];
    const local = filesOf(localData);
    const remote = filesOf(inputs.remote[result.id]);
    let selected = 0;
    let union = 0;
    for (const [relativePath, data] of merged) {
        if (local === undefined || !local.has(relativePath)) {
            union += 1;
            continue;
        }
        const remoteData = remote?.get(relativePath);
        if (remoteData !== undefined && sameBytes(remoteData, data))
            continue; // 两侧同字节：本机已有，不是变更点
        selected += 1;
    }
    return {
        selected,
        union,
        dropped: inputs.dropped?.[result.id] ?? 0,
        sizeBytes: sectionPayloadBytes(result.id, localData ?? { version: 1, files: [] }),
    };
}
/** plan 的单个分区结果 → 预览视图（三侧都只回传可读文本，绝不回传原始值）。 */
export function mergePreviewSectionView(result, inputs = null) {
    const conflicts = result.conflicts.map((c) => ({
        path: c.path,
        kind: c.kind,
        ...(c.reason !== undefined ? { reason: c.reason } : {}),
        localPreview: previewTextOf(c.local),
        remotePreview: previewTextOf(c.remote),
        ancestorPreview: previewTextOf(c.ancestor),
    }));
    const counts = companionCountsOf(result, inputs);
    return {
        id: result.id,
        decision: result.decision,
        ...(result.autoMerged !== undefined ? { autoMerged: result.autoMerged } : {}),
        conflictCount: result.conflicts.length,
        conflicts,
        ...(counts !== undefined ? { companionCounts: counts } : {}),
    };
}
/**
 * issue #91：走只读 `preview()` 拿到的产物，能否直接与该分区**基线 hash**（push 时按 export() 产物记录）比对。
 *
 * 为什么需要这个判定：`plugins` 适配器的 `preview()` 走 `collect(…, pack=false)` —— 刻意**不做**
 * 本地源（`link:` / `file:`）插件的 `npm pack`。于是当 profile 里存在本地源插件时，预览产物既没有
 * `localTarballs`、插件 spec 也保持原样（export() 会改写成 `file:<tarball>`），与基线**不同口径**：
 * 此时既不能断言「无变化」（本地插件源码改了体积/内容，预览看不见），也不该为了比对去打包
 * （那正是本 issue 的缺陷本身）。
 *
 * 返回 true = 该分区本趟**不可比** ⇒ 调用方只能保守报「有变化」并如实说明原因。
 * 其余分区的 preview() 产物与 export() 逐字节相同（文件类分区不走 preview()，见 previewPush）。
 */
export function previewCaliberDiffersFromExport(sectionId, data) {
    if (sectionId !== 'plugins')
        return false;
    const plugins = data.plugins;
    return Array.isArray(plugins) && plugins.some((p) => isLocalPluginSpec(p?.spec));
}
//# sourceMappingURL=merge-preview-view.js.map