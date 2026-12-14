import { CONTENT_ADDRESSED_SECTIONS } from './companion-sections.js';
import { hashSection } from './sync-state.js';
import { mergeBytesThreeWay, mergeJsonValues } from './text-merge.js';
import { mergePluginsSection } from './plugin-removals.js';
import { mergeWorkspacesSection } from './workspace-merge.js';
/** 收集 local/remote/ancestor 三个快照中出现过的所有分区 id。 */
function unionSectionIds(local, remote, ancestor) {
    const ids = new Set();
    for (const id of Object.keys(local))
        ids.add(id);
    for (const id of Object.keys(remote))
        ids.add(id);
    if (ancestor)
        for (const id of Object.keys(ancestor))
            ids.add(id);
    return [...ids];
}
function computeHashes(local, remote, ancestor, ids) {
    const m = new Map();
    for (const id of ids) {
        const lh = local[id] !== undefined ? hashSection(local[id]) : undefined;
        const rh = remote[id] !== undefined ? hashSection(remote[id]) : undefined;
        const ah = ancestor && ancestor[id] !== undefined ? hashSection(ancestor[id]) : undefined;
        m.set(id, { local: lh, remote: rh, ancestor: ah });
    }
    return m;
}
/** 顶层 JSON 分区对象：键序无关判等（深度递归，深层数组也判等）。 */
function deepEqual(a, b) {
    if (a === b)
        return true;
    if (a === null || b === null)
        return a === b;
    if (typeof a !== typeof b)
        return false;
    if (typeof a !== 'object')
        return a === b;
    if (Array.isArray(a) !== Array.isArray(b))
        return false;
    if (Array.isArray(a)) {
        const aa = a;
        const bb = b;
        if (aa.length !== bb.length)
            return false;
        for (let i = 0; i < aa.length; i++)
            if (!deepEqual(aa[i], bb[i]))
                return false;
        return true;
    }
    const ao = a;
    const bo = b;
    const ak = Object.keys(ao).sort();
    const bk = Object.keys(bo).sort();
    if (ak.length !== bk.length)
        return false;
    for (let i = 0; i < ak.length; i++)
        if (ak[i] !== bk[i])
            return false;
    for (const k of ak)
        if (!deepEqual(ao[k], bo[k]))
            return false;
    return true;
}
function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}
/** 与 sync-state 的判定保持一致（鸭子类型）：{ version: 1, files: [...] }。 */
/**
 * FilesSection 的鸭子类型判定。参数允许 undefined：ⓠ 段要判「单侧在场时的那一侧」，
 * 而调用点手里是 `SectionData | undefined`（缺侧），在这里收口比在调用点造死分支干净。
 */
function isFilesSectionData(data) {
    if (data === null || typeof data !== 'object')
        return false;
    const obj = data;
    return obj.version === 1 && Array.isArray(obj.files);
}
/**
 * `files[]` 的**条目级**形态：每个元素都必须能被 `hashSection` 与精细合并安全解引用。
 *
 * 为什么需要它（审计 AUD-S5）：`isFilesSectionData` 只判 `version===1 && Array.isArray(files)`，
 * 而 `hashSection` 会逐项解引用 `f.relativePath` / `f.data`（sync-state.ts:181-185）。于是
 * `files:[null]`、`files:[{}]`、`files:[1]`、`files:[{relativePath:'a'}]`、`files:[{relativePath:'a',data:null}]`
 * 这类条目虽然「分区形态合法」，却会在 `merge()` 计算哈希时就抛 TypeError —— 整轮合并异常，
 * 与 D6「远端载荷不可信，畸形值必须变冲突」相反（异常点还早于任何闸门，冲突语义根本走不到）。
 *
 * `data` 允许 string：`sha256Hex(data: Uint8Array | string, …)` 本来就吃字符串
 * （src/utils/hashing.ts:24-25 会把它按 utf8 转字节）。契约类型 `FileEntry.data` 仍是
 * `Uint8Array`（src/schema/types.ts:356-360），所以这里的 string 容忍**只服务**测试夹具与
 * 历史载荷，不是放宽生产契约；收紧成只认字节反而会把既有字符串夹具从「能哈希」变成
 * 「整分区冲突」，属行为回归。
 */
function isWellFormedFileEntry(entry) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
        return false;
    const e = entry;
    if (typeof e.relativePath !== 'string')
        return false;
    return typeof e.data === 'string' || e.data instanceof Uint8Array;
}
/**
 * 分区是否「带 files 数组」但条目级畸形。`files` 不是数组（例如 `files:'x'`）不算：那种形态
 * 不是 files 分区，交给 ⓪ 形状闸门按 reason:'section' 处理，且它本来就不会让 `hashSection` 抛。
 */
function hasMalformedFiles(data) {
    if (data === null || typeof data !== 'object')
        return false;
    const files = data.files;
    if (!Array.isArray(files))
        return false;
    return !files.every(isWellFormedFileEntry);
}
function bytesEqual(a, b) {
    if (a === undefined || b === undefined)
        return a === b;
    if (a.length !== b.length)
        return false;
    for (let i = 0; i < a.length; i++)
        if (a[i] !== b[i])
            return false;
    return true;
}
/** 文本/字节级合并产出的冲突成因 → 统一冲突成因。 */
function mapConflictReason(reason) {
    switch (reason) {
        case 'array': return 'array';
        case 'format': return 'format';
        case 'binary': return 'binary';
        case 'too-large': return 'too-large';
        default: return 'both-modified'; // 'overlap'（文本行重叠）= 双侧改同一处，统一口径
    }
}
function fromTextConflicts(list) {
    return list.map((c) => ({
        path: c.path === '' ? '$' : c.path,
        kind: 'key',
        reason: mapConflictReason(c.reason),
        autoMergeAttempted: true,
        ...(c.local !== undefined ? { local: c.local } : {}),
        ...(c.remote !== undefined ? { remote: c.remote } : {}),
        ...(c.ancestor !== undefined ? { ancestor: c.ancestor } : {}),
    }));
}
/**
 * 统计「自动合并并入了几个变更点」：叶子级比较，双侧值不同且合并结果取到一侧即计 1。
 * 只统计对象叶子（数组按整体 1 个点），口径 = 用户能感知的「两边各自的改动都保住了」处数。
 */
function countMergePoints(local, remote, merged) {
    if (isPlainObject(local) && isPlainObject(remote) && isPlainObject(merged)) {
        const keys = new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(merged)]);
        let n = 0;
        for (const k of keys)
            n += countMergePoints(local[k], remote[k], merged[k]);
        return n;
    }
    if (Array.isArray(local) || Array.isArray(remote) || Array.isArray(merged)) {
        return deepEqual(local, remote) ? 0 : 1;
    }
    return deepEqual(local, remote) ? 0 : 1;
}
/**
 * FilesSection 精细合并：按 relativePath 逐文件三方合并。
 *  - 双侧都改且内容不同 → 先尝试行级三方合并（文本/JSON）；成功并入，失败留冲突（reason 如实）；
 *  - 只有一侧改 → 采纳改动侧；
 *  - 一侧删、另一侧改/新增 → modify-delete / delete-modify 冲突（绝不直接删数据）；
 *  - 一侧删、另一侧未改 → 跟随删除。
 */
function mergeFilesSectionGranular(local, remote, ancestor, opts = {}) {
    const lMap = new Map();
    for (const f of local.files)
        lMap.set(f.relativePath, f.data);
    const rMap = new Map();
    for (const f of remote.files)
        rMap.set(f.relativePath, f.data);
    const aMap = new Map();
    if (ancestor)
        for (const f of ancestor.files)
            aMap.set(f.relativePath, f.data);
    const paths = new Set([...lMap.keys(), ...rMap.keys(), ...aMap.keys()]);
    const mergedFiles = [];
    const conflicts = [];
    let mergePoints = 0;
    const push = (relativePath, data) => {
        mergedFiles.push({ relativePath, data, contentHash: '' });
    };
    for (const path of [...paths].sort()) {
        const l = lMap.get(path);
        const r = rMap.get(path);
        const a = aMap.get(path);
        if (l !== undefined && r !== undefined) {
            if (bytesEqual(l, r)) {
                push(path, l);
                continue;
            }
            // 禁三方合并（计划 D6）：同路径两份不同字节直接判冲突，绝不缝合（见 GranularFilesMergeOptions）
            if (opts.noThreeWay === true) {
                conflicts.push({
                    path,
                    kind: 'file',
                    reason: 'binary',
                    autoMergeAttempted: false,
                    local: l,
                    remote: r,
                    ancestor: a,
                });
                continue;
            }
            const lChanged = a === undefined || !bytesEqual(l, a);
            const rChanged = a === undefined || !bytesEqual(r, a);
            if (lChanged && rChanged) {
                const attempt = mergeBytesThreeWay(a, l, r);
                if (attempt.ok && attempt.merged !== undefined) {
                    push(path, attempt.merged);
                    mergePoints += 1;
                    continue;
                }
                conflicts.push({
                    path,
                    kind: 'file',
                    reason: attempt.kind === 'binary' || attempt.kind === 'too-large'
                        ? (attempt.kind === 'binary' ? 'binary' : 'too-large')
                        : 'both-modified',
                    autoMergeAttempted: true,
                    local: l,
                    remote: r,
                    ancestor: a,
                });
                continue;
            }
            if (lChanged) {
                push(path, l);
                mergePoints += 1;
                continue;
            }
            if (rChanged) {
                push(path, r);
                mergePoints += 1;
                continue;
            }
            push(path, l);
            continue;
        }
        if (l !== undefined && r === undefined) {
            const aExists = a !== undefined;
            if (aExists && bytesEqual(l, a))
                continue; // 本地未改、远端删 → 跟随删除
            if (!aExists) {
                push(path, l);
                mergePoints += 1;
                continue;
            } // 纯本地新增
            conflicts.push({ path, kind: 'file', reason: 'modify-delete', local: l, remote: undefined, ancestor: a });
            continue;
        }
        if (l === undefined && r !== undefined) {
            const aExists = a !== undefined;
            if (aExists && bytesEqual(r, a))
                continue; // 远端未改、本地删 → 跟随删除
            if (!aExists) {
                push(path, r);
                mergePoints += 1;
                continue;
            } // 纯远端新增
            conflicts.push({ path, kind: 'file', reason: 'delete-modify', local: undefined, remote: r, ancestor: a });
            continue;
        }
        // 双侧都删（或仅祖先有）：跟随删除，不产生动作。
    }
    return { merged: { version: 1, files: mergedFiles }, conflicts, mergePoints };
}
/**
 * 分区专属的记录级合并钩子（issue #127）。
 *
 * 缺省 = 走下面的通用 JSON / 文件合并。当前只有 workspaces：它的 `sessionIds` 必须取并集
 * （通用 JSON 合并对数组一律判冲突 —— 两侧各自挂过会话就永远冲突，且裁决任一侧都会丢另一侧的
 * 会话归属）。钩子返回 undefined = 形状不认识，仍交回通用路径（畸形数据由形状闸门拒绝）。
 */
const GRANULAR_MERGES = {
    workspaces: mergeWorkspacesSection,
    // plugins（issue #132）：plugins 是**数组**，通用 JSON 合并对「两侧各自改过」一律判冲突 ——
    // 本机装了 Y、远端删了 X 就会整分区冲突，X 永远删不掉、Y 也永远同步不出去。
    // 钩子按包名做三方逐条判定（本地新增保留 / 远端删除跟随 / 版本冲突交人工）。
    plugins: mergePluginsSection,
};
/** 单分区三方合并（决策链见文件头注释）。 */
function mergeSectionTriple(id, lData, rData, aData, h, hooks) {
    // ⓪ 形状闸门（先于一切取舍）：远端载荷来自不可信输入（解析层只保证整体是合法 JSON，
    //    不保证每个分区的值形状正确）。值形状不对时**绝不原样采用** —— 那等于把畸形数据
    //    写进本机配置；一律按 conflict(reason='format') 交用户裁决。
    if (lData !== undefined && !isPlainObject(lData)) {
        return {
            id,
            decision: 'conflict',
            conflicts: [{ path: '$', kind: 'key', reason: 'format', autoMergeAttempted: false, local: lData, remote: rData, ancestor: aData }],
        };
    }
    if (rData !== undefined && !isPlainObject(rData)) {
        return {
            id,
            decision: 'conflict',
            conflicts: [{ path: '$', kind: 'key', reason: 'format', autoMergeAttempted: false, local: lData, remote: rData, ancestor: aData }],
        };
    }
    // ⓠ 内容寻址分区（计划 D3/D6）：attachments 的载荷键就是内容本身（relativePath 里嵌 sha256），
    //    因此语义只有一条 —— **按 relativePath 逐文件并集**：不参与三方合并、不传播删除
    //    （缺侧按空集，缺失不是删除语义）、祖先不参与。
    //    位置必须在 ⓪ 形状闸门之后、①/② 之前：①/② 是「远端缺 ⇒ 冲突 / 本地缺 ⇒ useRemote」的
    //    非对称语义，与并集语义相反；③' 的 granular 钩子只登记 workspaces/plugins，落到后面的
    //    files 分支又会先撞 ③ 的 no-ancestor 闸门（attachments 常态无祖先）⇒ 首轮同步就整分区冲突。
    if (CONTENT_ADDRESSED_SECTIONS.has(id)) {
        // 1) 双侧字节相同（= 路径集合相同且逐文件字节相同；hashSection 不含 contentHash / 顺序）→ skip
        if (h.local === h.remote)
            return { id, decision: 'skip', conflicts: [] };
        // 1b) 双缺 ⇒ skip，不进形态闸门。它与 1) 在当前实现下等价（两侧都缺 ⇒ h.local === h.remote ===
        //     undefined），但那是**隐式**保护：形态闸门 `isFilesSectionData(lData ?? rData)` 对「两侧都缺」
        //     判 false，一旦哪天 1) 的判据放宽（例如改成只比在场侧），双缺会立刻变成 reason:'section'
        //     的整分区冲突。这里显式写出来，让「双缺不是冲突」由本行承担，不依赖上一行的巧合。
        if (lData === undefined && rData === undefined)
            return { id, decision: 'skip', conflicts: [] };
        /**
         * 分区形态不对 → 整分区冲突（与 ③ 的 reason:'section' 同形）。
         *
         * 事实核对（审计 AUD-S1 / 补充 2 / AUD-S5，实测而非推断）：这里要区分两种畸形，**别一概说「不抛」**。
         *  - 分区级畸形 `{version:2,files:'x'}`：**不抛**。`mergeFilesSectionGranular` 走
         *    `for (const f of section.files)`，字符串被按**字符**迭代出一条 `undefined → undefined` 的假条目，
         *    随后因两侧都取不到真字节被整体跳过 ⇒ 并集退化成「合法的那一侧」，畸形侧被**静默采纳**
         *    （本机缺 + 远端畸形 ⇒ useRemote 把畸形当合法载荷带进计划，直到下游 file-collection 才报错）。
         *  - 条目级畸形 `files:[null] / [{}] / [1] / [{relativePath:'a'}] / [{relativePath:'a',data:null}]`：
         *    **会抛** —— 但异常点在 `merge()` 的 `computeHashes`（→ `hashSection` 逐项解引用），
         *    比本函数早得多。所以条目级校验落在 `merge()` 入口（`hasMalformedFiles`），在这里加
         *    `isFilesSectionData` 拦不住它；本闸门只负责分区级形态。
         */
        const shapeConflict = () => ({
            id,
            decision: 'conflict',
            conflicts: [{
                    path: '$',
                    kind: 'key',
                    reason: 'section',
                    autoMergeAttempted: false,
                    local: lData,
                    remote: rData,
                    ancestor: undefined,
                }],
        });
        // 2) 两侧都在：先过形态闸门，再按 relativePath 并集；
        //    同路径两份不同字节直接冲突（noThreeWay，见 GranularFilesMergeOptions）
        if (lData !== undefined && rData !== undefined) {
            if (!isFilesSectionData(lData) || !isFilesSectionData(rData))
                return shapeConflict();
            const { merged, conflicts, mergePoints } = mergeFilesSectionGranular(lData, rData, undefined, { noThreeWay: true });
            if (conflicts.length > 0)
                return { id, decision: 'conflict', conflicts };
            // 并集结果与某一侧逐字相同 → 如实报是哪一侧赢了（与 ③ 同口径，不谎称「合并」）
            const mh = hashSection(merged);
            if (mh === h.remote)
                return { id, decision: 'useRemote', merged, conflicts: [] };
            if (mh === h.local)
                return { id, decision: 'keepLocal', merged, conflicts: [] };
            return { id, decision: 'merge', merged, conflicts: [], autoMerged: mergePoints };
        }
        // 3) 一侧缺 → 缺侧按空集：本机有就 keepLocal、远端有就 useRemote。
        //    但「在场的那一侧」同样要过形态闸门（审计 AUD-S1）：否则「本机缺 + 远端畸形」会得到
        //    useRemote 且 merged 就是畸形数据，把坏载荷当成合法结果一路带到应用阶段。
        if (!isFilesSectionData(lData ?? rData))
            return shapeConflict();
        //    四种返回都必须带 merged —— 引擎把「decision !== 'conflict' 但 merged 为 undefined」当
        //    pendingConflict（应用面丢掉这一侧），于是「本机有、远端缺」会静默丢附件。
        if (lData !== undefined)
            return { id, decision: 'keepLocal', merged: lData, conflicts: [] };
        return { id, decision: 'useRemote', merged: rData, conflicts: [] };
    }
    // ① 远端无该分区：本地未改 → 无变化；本地改了 → 冲突（不准把本地改动当垃圾丢掉）
    if (rData === undefined && lData !== undefined) {
        const lChanged = h.ancestor === undefined || h.local !== h.ancestor;
        if (!lChanged)
            return { id, decision: 'skip', conflicts: [] };
        return {
            id,
            decision: 'conflict',
            conflicts: [{
                    path: '$',
                    kind: 'key',
                    reason: h.ancestor === undefined ? 'no-ancestor' : 'modify-delete',
                    autoMergeAttempted: false,
                    local: lData,
                    remote: undefined,
                    ancestor: aData,
                }],
        };
    }
    // ② 本地无该分区、远端有：远端未改 → 无变化；远端改了 → 采用远端（分区缺失不是删除语义，见文件头）
    if (lData === undefined && rData !== undefined) {
        const rChanged = h.ancestor === undefined || h.remote !== h.ancestor;
        if (!rChanged)
            return { id, decision: 'skip', conflicts: [] };
        return { id, decision: 'useRemote', merged: rData, conflicts: [] };
    }
    if (lData === undefined && rData === undefined)
        return { id, decision: 'skip', conflicts: [] };
    const local = lData;
    const remote = rData;
    if (h.local === h.remote)
        return { id, decision: 'skip', conflicts: [] };
    // 分区形态互换（一侧 FilesSection、一侧 JSON 分区）→ 早于 useRemote/keepLocal 判冲突：
    // 「远端改了、本地没改」不足以支撑把另一种形态的数据整分区写进本机（语义不同，采用必错）。
    if (isFilesSectionData(local) !== isFilesSectionData(remote)) {
        return {
            id,
            decision: 'conflict',
            conflicts: [{ path: '$', kind: 'key', reason: 'section', autoMergeAttempted: false, local, remote, ancestor: aData }],
        };
    }
    // ③' 分区专属记录级合并（**早于 ancestor 闸门**）：workspaces 的 sessionIds 是并集语义 ——
    //    没有祖先时也应并集（否则首轮同步就整分区冲突），字段取值分歧由钩子逐键如实报冲突。
    const granular = GRANULAR_MERGES[id];
    if (granular !== undefined) {
        const res = granular(local, remote, aData, hooks);
        if (res !== undefined) {
            if (res.conflicts.length > 0)
                return { id, decision: 'conflict', conflicts: res.conflicts };
            const merged = res.merged;
            const mh = hashSection(merged);
            if (mh === h.remote)
                return { id, decision: 'useRemote', merged, conflicts: [] };
            if (mh === h.local)
                return { id, decision: 'keepLocal', merged, conflicts: [] };
            return { id, decision: 'merge', merged, conflicts: [], autoMerged: res.mergePoints };
        }
    }
    if (h.ancestor === undefined) {
        return {
            id,
            decision: 'conflict',
            conflicts: [{ path: '$', kind: 'key', reason: 'no-ancestor', autoMergeAttempted: false, local, remote, ancestor: undefined }],
        };
    }
    if (h.local === h.ancestor)
        return { id, decision: 'useRemote', merged: remote, conflicts: [] };
    if (h.remote === h.ancestor)
        return { id, decision: 'keepLocal', merged: local, conflicts: [] };
    // ③ 双侧相对祖先都改 → 精细合并（形状与形态闸门已在 ⓪/前段通过）
    if (isFilesSectionData(local) && isFilesSectionData(remote)) {
        const aFiles = aData !== undefined && isFilesSectionData(aData) ? aData : undefined;
        const { merged, conflicts, mergePoints } = mergeFilesSectionGranular(local, remote, aFiles);
        if (conflicts.length === 0 && mergePoints > 0) {
            return { id, decision: 'merge', merged, conflicts: [], autoMerged: mergePoints };
        }
        if (conflicts.length === 0) {
            // 双侧都改但合并结果与某一侧逐字相同 → 如实报是哪一侧赢了（不谎称「合并」）
            const mh = hashSection(merged);
            if (mh === h.remote)
                return { id, decision: 'useRemote', merged, conflicts: [] };
            if (mh === h.local)
                return { id, decision: 'keepLocal', merged, conflicts: [] };
            return { id, decision: 'merge', merged, conflicts: [], autoMerged: 0 };
        }
        return { id, decision: 'conflict', conflicts };
    }
    if (isPlainObject(local) && isPlainObject(remote)) {
        const aJson = aData !== undefined && isPlainObject(aData) ? aData : undefined;
        const res = mergeJsonValues(aJson, local, remote);
        if (!res.ok || res.merged === undefined) {
            const conflicts = res.conflicts.length > 0
                ? fromTextConflicts(res.conflicts)
                : [{ path: '$', kind: 'key', reason: 'format', autoMergeAttempted: true, local, remote, ancestor: aData }];
            return { id, decision: 'conflict', conflicts };
        }
        const merged = res.merged;
        if (res.conflicts.length === 0) {
            const mh = hashSection(merged);
            if (mh === h.remote)
                return { id, decision: 'useRemote', merged, conflicts: [] };
            if (mh === h.local)
                return { id, decision: 'keepLocal', merged, conflicts: [] };
            return { id, decision: 'merge', merged, conflicts: [], autoMerged: countMergePoints(local, remote, merged) };
        }
        return { id, decision: 'conflict', conflicts: fromTextConflicts(res.conflicts) };
    }
    // 类型不一致（一侧 FilesSection、一侧 JSON）或非对象 → 整分区冲突，交用户裁决
    return {
        id,
        decision: 'conflict',
        conflicts: [{ path: '$', kind: 'key', reason: 'section', autoMergeAttempted: false, local, remote, ancestor: aData }],
    };
}
/** 主入口：三方合并。纯函数，无副作用。 */
export function merge(local, remote, ancestor, hooks = {}) {
    const l = local;
    const r = remote;
    const a = ancestor;
    const ids = unionSectionIds(l, r, a);
    // AUD-S5：条目级畸形必须在**计算哈希之前**拦下 —— hashSection 会逐项解引用 files[]
    // （sync-state.ts:181-185），畸形条目会让整轮合并抛 TypeError，冲突语义根本走不到。
    // 祖先侧畸形视为「无祖先」（本地缓存坏了不该阻塞同步，与 tryLoadAncestor 的降级一致）。
    const aClean = a === undefined
        ? undefined
        : Object.fromEntries(Object.entries(a).filter(([, data]) => !hasMalformedFiles(data)));
    const malformed = new Set();
    for (const id of ids) {
        if (hasMalformedFiles(l[id]) || hasMalformedFiles(r[id]))
            malformed.add(id);
    }
    const hashes = computeHashes(l, r, aClean, ids.filter((id) => !malformed.has(id)));
    const results = [];
    for (const id of ids) {
        if (malformed.has(id)) {
            // ADV-6：两侧是**同一份**畸形字节 ⇒ skip。否则同一份坏数据永久挂在待裁决面，
            // 用户没有任何可勾的选项能收敛（conflict 只能挑一侧，而两侧一模一样）。
            // 畸形载荷算不了 hashSection（那正是 AUD-S5 的抛点），因此这里直接按原始对象判等。
            if (r[id] !== undefined && deepEqual(l[id], r[id])) {
                results.push({ id, decision: 'skip', conflicts: [] });
                continue;
            }
            // 与 ⓪ 形状闸门同形：整分区冲突，且**不静默采纳任何一侧**（本机畸形同样不能 keepLocal）
            results.push({
                id,
                decision: 'conflict',
                conflicts: [{
                        path: '$',
                        kind: 'key',
                        reason: 'section',
                        autoMergeAttempted: false,
                        local: l[id],
                        remote: r[id],
                        ancestor: aClean !== undefined ? aClean[id] : undefined,
                    }],
            });
            continue;
        }
        results.push(mergeSectionTriple(id, l[id], r[id], aClean !== undefined ? aClean[id] : undefined, hashes.get(id), hooks));
    }
    return { sections: results };
}
//# sourceMappingURL=merge.js.map