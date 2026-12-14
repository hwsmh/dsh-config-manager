import { CURRENT_SCHEMA_VERSION } from '../schema/versions.js';
import { DEFAULT_ANCESTOR_KEEP, pruneAncestors, writeAncestor, writeEncryptedAncestor } from './ancestor.js';
import { encryptSectionsPayload } from './snapshot-crypto.js';
import { hashSection } from './sync-state.js';
import { updateSyncStateKeys } from './state-writes.js';
/**
 * 从分区表里剥掉一个分区（返回新对象，绝不改入参）。
 *
 * attachments 是内容寻址伴随分区：它的「基线」是 `sync-state.sections.attachments.hash`
 * （本函数末尾按**未剥离**的 `sections` 逐分区 upsert 写），但**祖先副本里绝不能留它** ——
 * 三方合并对 attachments 没有祖先语义（merge.ts 的 ⓠ 段固定传 `ancestor=undefined`），
 * 留着只会让下一次 merge 读到一份「看起来有祖先」的目录，并把最大的分区在本地复制一份。
 */
function omitSection(sections, drop) {
    const out = {};
    for (const [sid, data] of Object.entries(sections)) {
        if (sid === drop)
            continue;
        out[sid] = data;
    }
    return out;
}
export async function recordBaseline(input) {
    const { snapshotId, sections, env } = input;
    const opts = input.opts ?? {};
    const ts = input.nowIso ?? env.now().toISOString();
    const preserveAncestor = opts.preserveAncestor === true;
    const ancestorPassword = opts.ancestorPassword;
    const encryptedAncestor = ancestorPassword !== undefined && ancestorPassword !== '';
    const writesAncestorCopy = !preserveAncestor && env.localSnapshotsDir !== undefined && opts.writeAncestor !== false;
    // 祖先副本的分区表**唯一取值点**（计划 D6）：attachments 恒被剥离。
    // manifest.sectionIds / 密文载荷 / 明文散文件三处都只读这一个变量 —— 分开算必然出现
    // 「manifest 说没这个分区、目录里却留了字节」的半剥离形态。
    const ancestorSections = omitSection(opts.ancestorSections ?? sections, 'attachments');
    // 1) 写本地祖先副本（如有 localSnapshotsDir）。
    //    ancestorPassword 提供 → 落**密文**祖先副本（issue #107：加密通道也能做三方合并）；
    //    否则落明文散文件布局（既有行为逐字不变）。
    if (writesAncestorCopy && env.localSnapshotsDir !== undefined) {
        const manifest = {
            schemaVersion: CURRENT_SCHEMA_VERSION,
            dshVersion: env.dshVersion,
            platform: env.platform,
            sectionIds: Object.keys(ancestorSections),
            containsSecrets: false,
            // 记录触发通道（git/webdav），供同步历史展示「由哪个通道触发」
            transport: env.transport.type,
            ...(encryptedAncestor ? { encrypted: true } : {}),
            // issue #168：源机清单原样跟着祖先副本走（缺省不写 = 未知）。这里此前整份重建 manifest，
            // 于是「为什么这个文件是空的」这条唯一线索在本机副本上被抹掉。
            // 密文祖先副本**不写**（与 `docs/contracts/bundle-format-v1.md` 同一口径：manifest 是明文，
            // 列出文件名本身就等于泄露「哪些文件带凭据」）—— 宁可未知，也不做一个会泄密的注释。
            ...(!encryptedAncestor && opts.fileSectionRedactions !== undefined
                ? { fileSectionRedactions: opts.fileSectionRedactions }
                : {}),
        };
        if (encryptedAncestor) {
            const encryptedSections = await encryptSectionsPayload(ancestorSections, ancestorPassword);
            await writeEncryptedAncestor(env.localSnapshotsDir, { id: snapshotId, createdAt: ts, manifest, sections: encryptedSections }, env.fsx);
        }
        else {
            await writeAncestor(env.localSnapshotsDir, { id: snapshotId, createdAt: ts, manifest, sections: ancestorSections }, env.fsx);
        }
    }
    // 2) 更新 sync-state：远端指针 + 本地祖先目录名 + 每分区 hash/updatedAt + lastSyncAt + transport
    //
    //    写入走 `state-writes.ts` 的定向写（A-3 同族）：**链内重读**盘面后只覆盖本函数负责的键，
    //    `sections` 只做**条目级 upsert** —— 本轮只观测到 `input.sections` 里那几个分区，
    //    调用方（以及本函数开头）手里的快照都不是「整份基线现状」，拿它整份替换就会把另一股写者
    //    这期间记下的分区基线抹掉（抹掉 = 那个分区下一轮退化成「无基线 → 整分区重算/冲突」）。
    const entries = {};
    for (const [sid, data] of Object.entries(sections)) {
        entries[sid] = { hash: hashSection(data), updatedAt: ts };
    }
    await updateSyncStateKeys({ stateDir: env.stateDir, fsx: env.fsx, msg: env.msg }, (latest) => {
        const previousPointer = latest.lastSnapshotId;
        const nextPointer = opts.remoteSnapshotId ?? snapshotId;
        const patch = {
            lastSnapshotId: nextPointer,
            lastSyncAt: ts,
            transport: { type: env.transport.type, ref: env.transport.ref },
            sections: entries,
        };
        // issue #140（G-44）：远端观测只认调用方显式给出的「远端快照 sections」。
        // 指针变了却拿不到观测 ⇒ 删除（下一轮判定回落 id 比较），绝不沿用上一份观测冒充现状。
        if (opts.remoteSections !== undefined) {
            patch.lastRemoteSections = Object.keys(opts.remoteSections).length > 0 ? { ...opts.remoteSections } : undefined;
        }
        else if (nextPointer !== previousPointer) {
            patch.lastRemoteSections = undefined;
        }
        // preserveAncestor：祖先目录名一并保持不动（既不是 snapshotId，也不是 ''）
        if (!preserveAncestor)
            patch.ancestorId = writesAncestorCopy ? snapshotId : '';
        // 基线纪律：null = 清除（全部裁决完）；undefined = 不动该字段（既有调用方零感知）
        if (opts.pendingMerge === null)
            patch.pendingMerge = undefined;
        else if (opts.pendingMerge !== undefined)
            patch.pendingMerge = opts.pendingMerge;
        // P1-5：只在调用方明确提供时覆盖（否则保留既有记录，绝不因某条路径不跟踪而清空）
        if (opts.sessionUnits !== undefined)
            patch.sessionUnits = [...opts.sessionUnits];
        if (opts.deletedSessions !== undefined)
            patch.deletedSessions = [...opts.deletedSessions];
        return patch;
    });
    // 3) 裁剪祖先副本（最近 N 个）；preserveAncestor 时本轮没有新副本，不参与裁剪
    if (!preserveAncestor && env.localSnapshotsDir !== undefined) {
        await pruneAncestors(env.localSnapshotsDir, DEFAULT_ANCESTOR_KEEP, env.fsx);
    }
}
//# sourceMappingURL=baseline-record.js.map