import { hashSection } from './sync-state.js';
import { isEncryptedSections } from './transport.js';
/** 检查候选非冲突导出中是否至少有一个分区相对本机基线确有变化。 */
export function hasLocalDirtyTarget(plainSections, baseline) {
    for (const [sid, data] of Object.entries(plainSections)) {
        if (data === undefined)
            continue;
        const prevHash = baseline[sid]?.hash;
        if (prevHash === undefined || hashSection(data) !== prevHash)
            return true;
    }
    return false;
}
/**
 * 在已评估远端快照 `remoteSnap` 的前提下，构造不冲突分区的部分推送快照。
 * - 若远端快照加密、或出现未扣下分区的双侧并发修改，保守返回 `{ ok: false }`（交由 precheck 拒绝）。
 */
export function buildConflictIsolatedSnapshot(input) {
    const { held, plainSections, stateBefore, remoteSnap, prevAncestor } = input;
    if (remoteSnap.manifest.encrypted === true || isEncryptedSections(remoteSnap.sections)) {
        return { ok: false };
    }
    const heldSet = new Set(held);
    const pushedSections = { ...plainSections };
    const snapshotSections = {};
    for (const [rawId, remoteData] of Object.entries(remoteSnap.sections)) {
        if (remoteData === undefined)
            continue;
        const sid = rawId;
        const remoteHash = hashSection(remoteData);
        const knownRemoteHash = stateBefore.lastRemoteSections?.[sid] ?? stateBefore.sections[sid]?.hash;
        const remoteChanged = knownRemoteHash === undefined ? true : remoteHash !== knownRemoteHash;
        const localData = plainSections[sid];
        if (heldSet.has(sid) || localData === undefined) {
            snapshotSections[sid] = remoteData;
            delete pushedSections[sid];
            continue;
        }
        const baseHash = stateBefore.sections[sid]?.hash;
        const localChanged = baseHash === undefined || hashSection(localData) !== baseHash;
        if (remoteChanged) {
            // 非扣下分区在远端也变了：若本地亦改动则属未裁决双侧冲突 → 拒绝绕过；若本地未动则保留远端新版、不动本机基线
            if (localChanged)
                return { ok: false };
            snapshotSections[sid] = remoteData;
            delete pushedSections[sid];
        }
    }
    // 不再在这里剔扣下分区：`held` 与入参 `plainSections` 的键集按构造互斥（唯一过滤点是 push-skip.ts 的
    // resolvePushTargets），循环恒空转；留着它 + 「修了 AUD-S3-1④」的注释只会让人以为这里还在兜底（审计 AUD-S3R2-6）。
    for (const [rawId, localData] of Object.entries(pushedSections)) {
        if (localData === undefined)
            continue;
        snapshotSections[rawId] = localData;
    }
    // 若过滤「仅远端变更」后已没有任何本地真推送的分区，不再上传空推快照
    if (!hasLocalDirtyTarget(pushedSections, stateBefore.sections)) {
        return { ok: false };
    }
    const prevAncestorSections = prevAncestor !== undefined && !isEncryptedSections(prevAncestor.sections)
        ? prevAncestor.sections
        : {};
    const ancestorSections = { ...pushedSections };
    for (const [rawId, ancData] of Object.entries(prevAncestorSections)) {
        const sid = rawId;
        if (ancestorSections[sid] === undefined && ancData !== undefined) {
            ancestorSections[sid] = ancData;
        }
    }
    return { ok: true, pushedSections, snapshotSections, ancestorSections };
}
//# sourceMappingURL=partial-conflict-push.js.map