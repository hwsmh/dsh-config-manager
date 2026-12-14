import { exportFailedDroppedByUpload, unlandedDroppedByUpload } from './push-skip.js';
import { hashSection } from './sync-state.js';
import { isEncryptedSections } from './transport.js';
/** 恒不参与沿用的分区（理由见文件头「sessions 永不沿用」）。
 *
 * 用集合而不是逐处 `!== 'sessions'`：这条排除是**安全不变量**，不该散落在判据里被顺手改掉。
 */
const PRESERVE_EXCLUDED = new Set(['sessions']);
/** 远端最新快照里清单可见的分区（密文快照恒空：密文载荷不参与明文 hash 比较）。 */
export function remoteSectionIds(meta) {
    if (meta === undefined)
        return [];
    return Object.keys(meta.sections);
}
/**
 * 该分区能否从远端最新快照取到**明文副本**（只读判定：不下载、不猜）。
 *
 * 判据只有 `meta.sections` 的键：它由 `computeSnapshotMeta` 在**明文**载荷上算出，
 * 密文快照恒为空对象 ⇒ 「清单看得见」与「取得到明文」是同一件事。
 * 刻意不看 `manifest.sectionIds`：加密快照的 manifest 仍写着分区清单（推送侧写入），
 * 拿它当判据会认为「远端有明文副本」，然后下载到密文 —— 那正是 ADV-12 的第二条回归用例。
 */
export function preservableFromRemote(sid, meta) {
    if (meta === undefined)
        return false;
    if (PRESERVE_EXCLUDED.has(sid))
        return false;
    if (meta.manifest.encrypted === true)
        return false;
    return meta.sections[sid] !== undefined;
}
/**
 * 远端**清单写着**该分区、却取不到它的明文 hash：`manifest.sectionIds` 看得见（推送侧对密文快照也写），
 * `meta.sections` 里没有 ⇒ 要么远端是加密的，要么清单被抹掉了。
 *
 * 「看不见」绝不等于「没有」：这种分区被上传抹掉的风险与「远端有明文副本」完全一样，只是补不回来 ——
 * 回退到整轮拒绝 + 两条出路，别让一份少了它的快照悄悄落进远端历史。
 */
export function remoteCarriesButUnreadable(sid, meta) {
    if (meta === undefined)
        return false;
    return meta.manifest.sectionIds.includes(sid) && meta.sections[sid] === undefined;
}
/**
 * 窄化丢弃报数：远端最新快照有、本轮载荷没有、且不是 `blocked`（被扣下 / 导不出）造成的分区。
 *
 * 只在 `narrowed`（调用方显式给了 `opts.sections`）时才有意义 —— 没窄化时载荷本来就是「全量 −
 * 扣下」，任何缺口都是扣下造成的，报出来只会是噪音。
 */
export function droppedRemoteSections(input) {
    if (!input.narrowed)
        return [];
    const kept = new Set(input.preserved);
    return input.remote.filter((sid) => !input.payload.has(sid) && !kept.has(sid) && !input.blocked.has(sid));
}
/**
 * 把远端快照里的原样 `SectionData` 填进本轮快照分区表（返回新对象，绝不改入参）。
 *
 * 三条硬约束：已有键一律不覆盖（本机产物优先）；远端缺这一块 ⇒ 记进 `missing` 由调用方决定是否
 * fail-closed；只写 `sections`，不碰基线。
 */
export function fillPreservedSections(input) {
    const sections = { ...input.snapshotSections };
    const filled = [];
    const missing = [];
    for (const sid of input.preserved) {
        const data = input.remoteSections[sid];
        if (data === undefined) {
            missing.push(sid);
            continue;
        }
        if (sections[sid] !== undefined)
            continue;
        sections[sid] = data;
        filled.push(sid);
    }
    return { sections, filled, missing };
}
/**
 * 两道「上传会不会抹掉远端那份」守卫的**唯一判定点**（软/硬集与文案都从这里出）。
 *
 * 软化只做一件事：把「远端有明文副本可沿用」的分区从硬集里拿出来。沿用的实际填充在其后的
 * `preserveRemoteSections` 里做；填充失败会在那里 fail-closed 整轮拒绝（绝不放行一份少了它的快照）。
 */
export function remoteDropGuard(input) {
    const droppedByUpload = input.reason === 'unlanded'
        ? unlandedDroppedByUpload(input.blocked, input.remoteHashes, input.baseline)
        : exportFailedDroppedByUpload(input.blocked, input.remoteHashes, input.baseline);
    // 远端写着「有」但读不出明文的分区：既有判据都看不见它们（hash 不可见）。只在**本机基线也带着它**时
    // 才算进来 —— 基线是这台机器「曾经推过 / 拉过它」的证据；没有基线就不猜（全新机器的首次同步不该被拦）。
    const unreadable = input.blocked.filter((sid) => input.baseline[sid] !== undefined && remoteCarriesButUnreadable(sid, input.latestMeta));
    const dropped = [...new Set([...droppedByUpload, ...unreadable])];
    const hard = dropped.filter((sid) => !preservableFromRemote(sid, input.latestMeta));
    const soft = dropped.filter((sid) => preservableFromRemote(sid, input.latestMeta));
    // `unreadable ⊆ hard`（能沿用的必然取得到明文），但仍按 hard 再交集一次：判据不靠这条隐含关系成立。
    const unreadableHard = hard.filter((sid) => unreadable.includes(sid));
    if (hard.length === 0)
        return { hard, soft, unreadable: unreadableHard };
    const key = input.reason === 'unlanded' ? 'sync.pushSkipUnlandedDropped' : 'sync.pushExportFailedDropped';
    return {
        hard,
        soft,
        unreadable: unreadableHard,
        message: `${input.msg(key, { sections: hard.join(', ') })} ${input.msg('sync.pushPreserveRemedy')}`,
    };
}
/**
 * 真推前的最后一步：为 held ∪ failed 里「远端带着」的分区沿用远端副本。
 *
 * 顺序不可换：必须在 `buildConflictIsolatedSnapshot` 之后（它已把整份远端快照的分区带进来，
 * 那时待填集合为空 ⇒ 这里零下载早退）、在加密与 `transport.upload` 之前。
 */
export async function preserveRemoteSections(req) {
    const payloadKeys = new Set(Object.keys(req.snapshotSections));
    const blocked = new Set(req.blocked ?? req.candidates);
    const candidates = [...new Set(req.candidates)];
    const preservable = candidates.filter((sid) => preservableFromRemote(sid, req.latestMeta));
    const needed = preservable.filter((sid) => !payloadKeys.has(sid));
    const guarded = new Set(req.guarded);
    let sections = { ...req.snapshotSections };
    let preserved = [];
    const warnings = [];
    let message;
    if (needed.length > 0 && req.latestMeta !== undefined) {
        let snap;
        try {
            snap = req.cached !== undefined && req.cached !== null && req.cached.id === req.latestMeta.id
                ? req.cached
                : await req.download(req.latestMeta.id);
        }
        catch {
            // 下载失败与「下到密文」等价：拿不到明文副本 ⇒ 下面按 stuck 判 fail-closed（绝不猜内容）
            snap = undefined;
        }
        // 密文载荷取不到明文分区（与 `preservableFromRemote` 同一口径；防御通道改写 meta 的情况）
        const plaintext = snap !== undefined && snap.manifest.encrypted !== true && !isEncryptedSections(snap.sections)
            ? snap.sections
            : undefined;
        if (plaintext === undefined) {
            const stuck = needed.filter((sid) => guarded.has(sid));
            if (stuck.length > 0)
                message = req.msg('sync.pushPreserveFailed', { sections: stuck.join(', ') });
        }
        else {
            const filled = fillPreservedSections({ snapshotSections: sections, preserved: needed, remoteSections: plaintext });
            sections = filled.sections;
            preserved = filled.filled;
            const stuck = filled.missing.filter((sid) => guarded.has(sid));
            if (stuck.length > 0)
                message = req.msg('sync.pushPreserveFailed', { sections: stuck.join(', ') });
        }
    }
    if (preserved.length > 0) {
        warnings.push(req.msg('sync.pushPreservedRemoteSections', { sections: preserved.join(', ') }));
    }
    const finalKeys = new Set(Object.keys(sections));
    const droppedRemote = droppedRemoteSections({
        remote: remoteSectionIds(req.latestMeta),
        payload: finalKeys,
        preserved,
        blocked,
        narrowed: req.narrowed,
    });
    if (droppedRemote.length > 0) {
        warnings.push(req.msg('sync.pushDroppedRemoteSections', {
            sections: droppedRemote.join(', '),
            count: droppedRemote.length,
        }));
    }
    return {
        sections,
        preserved,
        droppedRemote,
        warnings,
        ...(message !== undefined ? { message } : {}),
        report: {
            ...(preserved.length > 0 ? { preservedRemoteSections: preserved } : {}),
            ...(droppedRemote.length > 0 ? { droppedRemoteSections: droppedRemote } : {}),
        },
    };
}
/**
 * ADV-18（复验纵深项）：`sessions` 不进沿用候选只挡住了**本模块**，而隔离路径
 * （`buildConflictIsolatedSnapshot`）仍会把远端 sessions 副本原样塞进载荷。当前之所以没造成数据损坏，
 * 完全靠 `computeSessionBookkeeping` 在「sessions ∉ targets」时 `tracked:false`（`sync-engine.ts`）——
 * 一次把判据改成「载荷里有 sessions 就记」的重构，就会把**对端**单元集写进 `state.sessionUnits`，
 * 下一轮 `nextSessionTombstones(previousUnits, localUnits)` 判成「本机删除」⇒ 墓碑上行 ⇒ 别的设备删对话。
 *
 * 这里给出**结构性**判据（与台账实现无关）：快照里的 sessions 必须逐字节等于本轮本机导出；
 * 本轮没导出 sessions（`localSections.sessions === undefined`）⇒ 快照里就不许出现 sessions。
 *
 * 命中时**不整轮拒绝**（隔离路径带远端新版 sessions 是正常流程：别的设备改了会话、本机推无关分区，
 * 拒绝会让自动同步在多设备下长期卡死），而是把台账整体扣下 —— 见 `sessionLedgerFacts`：
 * 台账只按本机口径推进，绝不把外来单元集写进 `state.sessionUnits`。
 */
export function carriesForeignSessions(snapshotSections, localSections) {
    const carried = snapshotSections.sessions;
    if (carried === undefined)
        return false;
    const local = localSections.sessions;
    return local === undefined || hashSection(carried) !== hashSection(local);
}
/**
 * ADV-20（复验 info）：`force:true` 覆盖**清单不可见**的远端时，`droppedRemoteSections` 结构性报不出来
 * （加密快照的 `meta.sections` 恒空，远端有哪些分区根本看不见）⇒ 零提示就把对端分区从最新快照抹掉。
 * 这里只判「该不该出风险句」，不改变 force 语义（force 仍然覆盖）。
 */
export function forceOverInvisibleRemote(force, meta) {
    if (!force || meta === undefined)
        return false;
    return meta.manifest.encrypted === true || (meta.manifest.sectionIds.length > 0 && remoteSectionIds(meta).length === 0);
}
/** ADV-18 + ADV-20 的唯一组装点：引擎只留一次调用（体量棘轮），判据与文案都在这边。 */
export function pushStructuralFacts(input) {
    const foreignSessions = carriesForeignSessions(input.snapshotSections, input.localSections);
    const warnings = [];
    if (foreignSessions)
        warnings.push(input.msg('sync.pushForeignSessionsLedgerSkipped'));
    if (forceOverInvisibleRemote(input.force, input.latestMeta))
        warnings.push(input.msg('sync.pushForceOverEncryptedRemote'));
    return { foreignSessions, warnings };
}
/**
 * ADV-18 的第二半：**台账只按本机口径推进**。
 *
 * `planSessionBookkeeping` 的 `sessionUnits` 取自「载荷里的 sessions」，而隔离路径可能把远端新版
 * 原样带进载荷 —— 那种单元集不是本机的。写进 `state.sessionUnits` 后，下一轮
 * `nextSessionTombstones(previousUnits, localUnits)` 会把对端独有单元判成「本机删除」，墓碑上行后
 * 别的设备会**真删**那些对话。因此 `foreignSessions` 时整轮不写台账（也不报删除/继承告警：
 * 那两条描述的是本次要写进去的墓碑，不写就不能报）。
 */
export function sessionLedgerFacts(input) {
    if (input.foreignSessions)
        return { sessionBookkeeping: {}, warnings: [] };
    const warnings = [];
    if (input.deletedNow.length > 0)
        warnings.push(input.msg('sync.sessionDeletionsRecorded', { count: String(input.deletedNow.length) }));
    if (input.inherited > 0)
        warnings.push(input.msg('sync.sessionTombstonesInherited', { count: String(input.inherited) }));
    const sessionBookkeeping = input.tracked ? { sessionUnits: [...input.sessionUnits], deletedSessions: [...input.tombstones] } : {};
    return { sessionBookkeeping, warnings };
}
//# sourceMappingURL=preserve-remote.js.map