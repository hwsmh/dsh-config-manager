/**
 * 推送目标选择与「扣下」语义（issue #146 冲突 / issue #155 未落地）的单一实现。
 *
 * 为什么单独成模块：SyncEngine 已到体量棘轮上限，而这套语义是**纯决策** ——
 * 「这轮推哪些分区 / 哪些被扣下 / 待裁决留哪些」与 IO 无关，放这里能被单测直接钉住。
 *
 * 事故背景（真机）：
 *  - #146：冲突分区在合并阶段被有意跳过（绝不把冲突内容写进本地），但推送侧原本没有任何过滤，
 *    于是「本机版本」照样被导出并覆盖远端 —— plugins 被 30 → 28 → 26 一路压小。
 *  - #155：恢复只装上了一部分插件（未生效项是刻意非致命的 `warning`）时，分区仍被整块算成 applied，
 *    下一轮推送把「已知不完整」的本机状态推回远端 —— 21 个插件的远端被压成 18，来回横跳。
 *    判据与状态维护在 `unlanded.ts`；本模块只负责把它并进减集。
 *
 * 四条不变量：
 *  1. 过滤只在一处发生（`resolvePushTargets`），push 与 previewPush 共用同一出口 ⇒ **同一份 opts 下**
 *     预览必等于实际。跨入口的口径差只可能来自「调用方传没传 skipSections」（`undefined` = 手动不扣磁盘
 *     待裁决，空数组 = 连磁盘待裁决一起扣），契约 §7.3 有调用方对照表 —— 别再把它读成无条件不变量；
 *  2. **未落地（unlanded）是独立来源**：它不看 `skipSections` 传没传，也不看 `force` —— 手动推送、
 *     强推、自动同步三种入口都要扣（用已知不完整的本机状态覆盖远端正是 #155 的伤害本身）；
 *  3. `force: true` 清空的是**冲突类** held（`pendingMerge` 与调用方点名），不清 unlanded；
 *  4. 全被扣下 ⇒ 一个分区都不上行，基线与待裁决都不动；原因分两种，绝不混说：
 *     `skipped:'all-conflicted'`（还在等裁决）与 `skipped:'all-unlanded'`（上一轮没落地）。
 */
import { registerMessageCatalog } from '../core/engine-locale.js';
import { isCompanionSection, withCompanions } from './companion-sections.js';
export async function resolveHeldSections(opts, load, known) {
    const forced = opts.force === true;
    // force = 用户明确覆盖：冲突类的两个来源（点名 + 磁盘待裁决）一起让路；unlanded 不在其中。
    const named = forced ? new Set() : new Set(opts.skipSections ?? []);
    const conflicted = new Set();
    const unlanded = new Set();
    const applying = new Set();
    let stateReadFailed = false;
    // `known` 优先于 `load`：调用方已经把（收敛后的）状态拿在手上时，重读只会拿回更旧的盘面
    const read = known === undefined ? load : () => Promise.resolve(known);
    if (read !== undefined) {
        try {
            const state = await read();
            for (const id of state.unlandedSections ?? [])
                unlanded.add(id);
            // ADV-1：正在写盘的分区是**恒扣**来源 —— 与本轮 unlanded 同一条纪律（force / 手动都不放行）。
            for (const id of state.applyingSections ?? [])
                applying.add(id);
            // force / 手动推送（undefined）不扣**磁盘待裁决** —— 语义只属于冲突这一类，别扩展到 unlanded。
            if (!forced && opts.skipSections !== undefined) {
                for (const id of state.pendingMerge?.sections ?? [])
                    conflicted.add(id);
            }
        }
        catch {
            // 读不到就只扣点名分区（并把「读不到」交给调用方说清楚）
            stateReadFailed = true;
        }
    }
    const held = new Set([...named, ...conflicted, ...unlanded, ...applying]);
    const unlandedOnly = new Set();
    for (const id of unlanded) {
        if (!conflicted.has(id))
            unlandedOnly.add(id);
    }
    return { held, conflicted, unlanded, unlandedOnly, applying, stateReadFailed };
}
/**
 * 计算本轮推送目标并扣掉 `held` 里的分区（**唯一过滤点**）。
 * 未指定 sections = portable 全量 + 本次放行的可选分区；未知 id 交给 `onSkipNonPortable` 告警。
 */
export function resolvePushTargets(portable, optIn, sections, held, onSkipNonPortable, companions = []) {
    // 伴随分区（attachments）的唯一入口在 `companions`：它既不在 portable 也不在 optIn 里
    // （`portability: 'deviceSpecific'`，且永不进 `OPT_IN_SYNC_SECTIONS`），只能由 `withCompanions` 派生。
    const pool = new Map(portable.map((a) => [a.id, a]));
    for (const a of optIn)
        pool.set(a.id, a);
    for (const a of companions)
        pool.set(a.id, a);
    // 显式 sections 只裁剪**非伴随**分区：伴随 id 先从请求里剔除（它不参与用户勾选，也绝不因此告警），
    // 是否出现完全由派生决定（`withCompanions` 看 sessions 在不在请求里）。
    const explicit = sections === undefined || sections.length === 0
        ? undefined
        : sections.filter((id) => !isCompanionSection(id));
    const requested = explicit ?? [...portable, ...optIn].map((a) => a.id);
    const all = [];
    const seen = new Set();
    for (const id of requested) {
        const adapter = pool.get(id);
        if (adapter === undefined) {
            // 缺省分支的 id 全部来自池本身 ⇒ 只可能是显式请求里的未知分区。
            if (explicit !== undefined)
                onSkipNonPortable(id);
            continue;
        }
        if (seen.has(id))
            continue;
        seen.add(id);
        all.push(adapter);
    }
    // 伴随分区按**真正解析出来的**来源派生，而不是按请求字面量：请求里点名了 sessions 但池里没有它
    // （未放行 / 不可移植）⇒ 会话不进载荷，附件也就不许跟着进（D8 边界：mcp-only 时不得派生 attachments）。
    for (const id of withCompanions(all.map((a) => a.id))) {
        if (!isCompanionSection(id) || seen.has(id))
            continue;
        const adapter = pool.get(id);
        if (adapter === undefined)
            continue;
        seen.add(id);
        all.push(adapter);
    }
    const heldSet = held?.held;
    if (heldSet === undefined || heldSet.size === 0)
        return { targets: all, held: [], heldConflicted: [], heldUnlanded: [] };
    const conflictedSet = held?.conflicted ?? new Set();
    const unlandedSet = held?.unlanded ?? new Set();
    // ADV-1：正在写的分区也是「恒扣」，同样必须进 heldUnlanded（否则上传会静默抹掉远端那份）。
    const applyingSet = held?.applying ?? new Set();
    // 伴随分区跟着**来源**一起扣：来源被扣下时不导出伴随分区，否则「会话没推、附件却照推」会让载荷里
    // 只剩一个空的分区（远端那份随之消失）。判据不硬编码来源 id：把幸存的非伴随 id 再派生一次，
    // 派生不出来的伴随分区就不该上行。
    const survivors = all.filter((a) => !heldSet.has(a.id));
    const derivedFromSurvivors = new Set(withCompanions(survivors.filter((a) => !isCompanionSection(a.id)).map((a) => a.id)));
    const targets = survivors.filter((a) => !isCompanionSection(a.id) || derivedFromSurvivors.has(a.id));
    const keptIds = new Set(targets.map((a) => a.id));
    const heldIds = all.filter((a) => !keptIds.has(a.id)).map((a) => a.id);
    return {
        targets,
        held: heldIds,
        heldConflicted: heldIds.filter((id) => conflictedSet.has(id)),
        heldUnlanded: heldIds.filter((id) => unlandedSet.has(id) || applyingSet.has(id)),
    };
}
/**
 * 未落地分区会不会因为这次上传而从远端消失（issue #155 审计 AUD-S3-1）。
 *
 * 上传的快照只装 `targets`：被扣下的分区不在里面 ⇒ 远端最新快照里**这些分区的旧副本会一起消失**。
 * 冲突类 held 有隔离分支（沿用远端那份），未落地没有 —— 所以只要远端带着一个我们从未合并过的版本
 * （远端 hash ≠ 本机基线），就必须整轮拒绝，宁可多 hold，绝不抹掉远端数据。
 * 返回值为「会被抹掉」的分区（空 = 不拦）。
 */
export function unlandedDroppedByUpload(heldUnlanded, remoteSectionHashes, baseline) {
    return heldUnlanded.filter((sid) => {
        const remoteHash = remoteSectionHashes[sid];
        if (remoteHash === undefined)
            return false;
        return remoteHash !== baseline[sid]?.hash;
    });
}
/**
 * 导出失败的分区会不会因为这次上传而从远端消失（对抗测试第 3 轮 ADV-12）。
 *
 * 与 `unlandedDroppedByUpload` 同族、同一口径：**失败 ≠ 该分区没了**。本轮读不出/导不出某个分区时，
 * 载荷里就没有它；一旦远端最新快照里正好带着它，再上传一份不含它的快照 = 删掉对端那份备份。
 * 所以判据是「远端或本机基线有没有」：任一有 ⇒ 必须整轮拒绝（零远端写入、基线不动），修好权限后重试即可。
 * 两边都没有（比如首次推送）⇒ 不拦 —— 那时候上传不含它，本来就没有可抹掉的东西。
 *
 * 为什么要看本机基线：加密快照的远端分区清单不可见（`transport.ts` 里恒空），只问远端等于在加密通道上
 * 让这条守卫形同虚设；本机基线在加密/明文两种通道上都记着「上一轮推上去过哪些分区」。
 * 返回值为「会被抹掉」的分区（空 = 不拦）。
 */
export function exportFailedDroppedByUpload(failed, remoteSectionHashes, baselineSectionHashes = {}) {
    return failed.filter((sid) => remoteSectionHashes[sid] !== undefined || baselineSectionHashes[sid] !== undefined);
}
/**
 * 推送成功后的待裁决：只剔除**真正推上去**的分区（其余 sections 与 since 原样保留）。
 * 按 `pushed` 剔除而不是按「被扣下的分区」剔除：本轮不在候选里的分区（如未放行的可选分区）
 * 根本没推上去，它的待裁决必须留下，否则等于静默丢记录。
 * 一条都不剩 → `null`（这次推送已把本机版本推成远端最新，待裁决随之消解）；
 * 读不到状态 → `undefined`（recordBaseline 只在 `null` 时删字段 ⇒ 读失败保留原记录）。
 */
export async function pendingMergeAfterPush(load, pushed) {
    try {
        const prev = (await load()).pendingMerge;
        if (prev === undefined)
            return null;
        const kept = prev.sections.filter((s) => !pushed.includes(s));
        return kept.length === 0 ? null : { ...prev, sections: kept };
    }
    catch {
        return undefined;
    }
}
export const HELD_REASON_KEYS = {
    push: { conflicted: 'sync.pushSkipConflicted', unlanded: 'sync.pushSkipUnlanded', named: 'sync.pushSkipNamed' },
    preview: { conflicted: 'sync.pushAllConflicted', unlanded: 'sync.pushAllUnlanded', named: 'sync.pushAllNamed' },
};
/**
 * 「整轮扣下」按**来源**分派的唯一实现（审计 AUD-S3R2-4/-5）：文案键 push 与 previewPush 各一套，
 * 分派规则只此一份 —— 否则两个入口迟早在「混合局面列谁的分区」上再次分叉（issue #146「预览必等于实际」）。
 *
 * 规则：哪一侧非空就只说哪一侧，且 `sections` 只列自己那一侧（点名与冲突重叠时不许把对方写进别人的句子）；
 * 两侧都空 ⇒ 纯点名（`skipSections` 命中全部候选），必须说「被点名跳过」，绝不许冒用「仍待裁决」。
 */
export function explainFullyHeld(held, heldConflicted, heldUnlanded, keys, msg) {
    const warnings = [];
    if (heldConflicted.length > 0)
        warnings.push(msg(keys.conflicted, { sections: heldConflicted.join(', ') }));
    if (heldUnlanded.length > 0)
        warnings.push(msg(keys.unlanded, { sections: heldUnlanded.join(', ') }));
    if (warnings.length === 0)
        warnings.push(msg(keys.named, { sections: held.join(', ') }));
    // 只有「零冲突类」才报 all-unlanded；混合与纯点名沿用 all-conflicted（客户端只有这两档，见 sync-view）。
    const skipped = heldConflicted.length === 0 && heldUnlanded.length > 0 ? 'all-unlanded' : 'all-conflicted';
    return { skipped, message: warnings.join('; '), warnings };
}
/**
 * issue #158：本轮载荷会不会把远端当前那份原样带进来 —— 沿用官方计划 G-35 把「缺的从远端补齐」从会话分区
 * 推广到全部可沿用分区（`preserveRemoteSections`），隔离轮（`buildConflictIsolatedSnapshot`）同样会把远端
 * 快照里缺的分区整份填回，连带被扣下的未落地分区一起带进载荷。那种轮次里「上传抹掉远端那份」这个前提
 * 不成立，守卫没有可拦的东西。
 *
 * 这是 `carryOverFromRemoteId` 的**两个来源之一**：另一个是隔离轮本身（`conflictsIntoIsolatingRound`，
 * 前置闸门报冲突且 `pendingMerge` 正指向最新快照时，`buildConflictIsolatedSnapshot` 会把远端缺的分区整份
 * 填回，未落地分区也在其中）。`push` 与 `previewPush` 都必须把两个来源按同一方式并起来，各写一段就是
 * issue #146 的翻版 —— 预览说「会拦」、实推放行。
 *
 * 返回非空 = 这一轮该从这份远端快照沿用；`undefined` = 不看这一来源（另一来源见下）。
 */
export function remoteCarryOverSnapshotId(input) {
    const meta = input.latestMeta;
    if (!input.narrowed || input.encrypted || meta === undefined)
        return undefined;
    if (input.heldConflicted.length === 0)
        return undefined;
    // 只看「远端那份与本机基线不同」：即便如此，基线推进到最新混合快照也不代表远端没有别人的变更 ——
    // 只要远端带着被扣下分区的另一版，本轮就得把那份沿用进来，否则又退回「压小远端」。
    const diverged = input.heldConflicted.some((sid) => meta.sections[sid] !== undefined && meta.sections[sid] !== input.baseline[sid]?.hash);
    return diverged ? meta.id : undefined;
}
/**
 * issue #158：前置闸门报冲突时，本轮是否改走隔离轮（`carryOverFromRemoteId` 的第二个来源）。
 *
 * 判据只此一份 —— `push` 与 `previewPush` 都吃它。预览原来看不出这一路（它不跑前置闸门），于是
 * 「`heldConflicted` 的远端 hash 恰好等于基线」时预览报「会被未落地守卫拦下」而实推走隔离轮放行，
 * 与 issue #146 同一种谎报。预览现在用同一个 `resolvePushBase` 求 `precheckConflicted`，两处结论必然相同。
 */
export function conflictsIntoIsolatingRound(input) {
    // AUD-S3-1：只认冲突类 held（把 unlanded 算进来会让「零待裁决」也隔离并上传）
    return input.precheckConflicted && input.narrowed && !input.encrypted && input.heldConflicted.length > 0
        && input.latestMeta !== undefined && input.pendingMergeRemoteId === input.latestMeta.id;
}
/**
 * issue #158：未落地守卫（`remoteDropGuard({ reason: 'unlanded' })`）的两个出口。
 *
 *  1. `force: true` —— 用户明确要求「本机覆盖远端」；被覆盖的那份仍在远端历史快照里，可手动拉回，
 *     且 `pushStructuralFacts` 已对不可读的远端（加密）显式告警（`sync.pushForceOverEncryptedRemote`）。
 *  2. `carriedOver` —— 本轮载荷本来就把远端那份带进来了（隔离沿用），没有「被抹掉」可言。
 *
 * 除此之外一律拦（fail-closed）。**不能**拿「有冲突类分区」当出口：前置检测通过的那一轮并不走隔离，
 * 载荷里照样没有未落地分区，按冲突放行等于把守卫悄悄关掉 —— 判据必须是「真的带进来了」。
 */
export function unlandedGuardExempt(input) {
    return input.force === true || input.carriedOver;
}
/**
 * 状态读不出的**结构化**错误码（ADV-5）：push 与 previewPush 必须同码同文案。
 *
 * 事故形态：`resolveHeldSections` 的 `catch{}` 承诺「读不到状态 ⇒ 只扣点名」，但引擎紧接着又
 * `await loadState()` 吃到同一个被 `memoAsync` 记忆化的 reject —— 于是 push 抛裸 `SyntaxError`
 * （fail-closed 只是碰巧：增量 0），同一个盘面下 preview 却报 `ok:true, skipped:null`。
 * 修法：读失败在 `resolveHeldSections` 里变成 `stateReadFailed` 这一条**事实**，由调用方一次性
 * 翻成同一个错误码 + 同一句文案（两边都零远端写入），绝不再抛裸异常、也绝不一边 ok 一边抛。
 */
export const STATE_READ_FAILED = 'state-read-failed';
/** 四个入口共用的那一句文案（同键 ⇒ 逐字相同，测试逐字比对）。 */
export function stateReadFailureMessage(msg) {
    return msg('sync.stateReadFailedRemedy');
}
/** push 的结构化失败结果（零远端写入、零基线变化）。 */
export function pushStateReadFailure(msg) {
    const message = stateReadFailureMessage(msg);
    return { ok: false, errorCode: STATE_READ_FAILED, snapshotId: '', sections: [], warnings: [message], message };
}
/** pull 的结构化失败结果（ADV2-B-1）：与 push 同码同文案，零远端调用。 */
export function pullStateReadFailure(msg) {
    const message = stateReadFailureMessage(msg);
    return { ok: false, errorCode: STATE_READ_FAILED, snapshotId: '', changes: [], needsReview: false, message };
}
/** merge 的结构化失败结果（ADV2-B-1）：`plan.ok === false`，调用方据此**不**进入远端流程。 */
export function mergeStateReadFailure(msg) {
    const message = stateReadFailureMessage(msg);
    return { ok: false, errorCode: STATE_READ_FAILED, sections: [], warnings: [message], message };
}
/** previewMerge 的结构化失败结果：merge 的 `ok:false` 原样翻成预览视图（零分区、零计数）。 */
export function previewMergeStateReadFailure(msg) {
    return {
        ok: false,
        errorCode: STATE_READ_FAILED,
        snapshotId: '',
        hasAncestor: false,
        sections: [],
        summary: { auto: 0, review: 0, conflicts: 0, skipped: 0 },
        message: stateReadFailureMessage(msg),
    };
}
/**
 * previewPush 的结构化失败结果：与 push 同码同文案，只多带它已有的两个回显字段。
 *
 * ADV2-B-2：**不写 `remoteSnapshotCount`**。读失败时「远端有几个快照」是**未知**，写 0 就是把
 * 未知冒充成「确知为空」（界面会显示「首次推送」）。运行时省掉该键；类型上仍是 `number`，
 * 因为客户端 `sync-view.ts` 把它当必填数字读（`src/client/**` 不在本票改动面）。
 */
export function previewStateReadFailure(msg, meta) {
    const preview = {
        ok: false,
        errorCode: STATE_READ_FAILED,
        sections: [],
        remoteSnapshotCount: 0, // 占位：下一行在运行时删掉，序列化结果里没有这个键
        encrypted: meta.encrypted,
        credentialsIncluded: meta.credentialsIncluded,
        message: stateReadFailureMessage(msg),
    };
    Reflect.deleteProperty(preview, 'remoteSnapshotCount');
    return preview;
}
const zh = {
    'sync.pushSkipNamed': '已跳过本轮推送：{sections} 由本轮调用方点名跳过（未上传、未改动基线）',
    'sync.pushAllNamed': '没有可推送的分区：{sections} 由本轮调用方点名跳过（未上传、未改动基线）',
    // 冻结键（引擎指纹表钉住的历史文案）：运行时已不再使用，保留是因为改它会动已提交的逐字断言
    'sync.pushStateReadFailed': '读不到同步状态（sync-state.json 损坏或被截断）：本轮既不推送也不改动基线，请先修复或移走该文件再重试',
    // ADV2-B-3：补救指引必须**不丢状态**。旧文案让人「移走该文件」，照做就把 unlandedSections /
    // pendingMerge 一起丢掉（实测 PROBE-B-3-REMEDY：unlanded 的 plugins 立刻被上传）。
    'sync.stateReadFailedRemedy': '读不到同步状态（sync-state.json 损坏或被截断）：本轮既不推送也不改动基线，也未发起任何远端调用。修复只动 applyingSections 这一个键：文件还能解析成 JSON 就只删掉该键，不要整份删除文件 —— unlandedSections 与 pendingMerge 会跟着一起丢；状态文件恢复可读后，下次成功同步会自动收敛残留标记',
};
const en = {
    'sync.pushSkipNamed': 'Push skipped for this round: the caller named {sections} to be skipped (nothing uploaded, baseline untouched)',
    'sync.pushAllNamed': 'Nothing to push: the caller named {sections} to be skipped (nothing uploaded, baseline untouched)',
    'sync.pushStateReadFailed': 'The sync state could not be read (sync-state.json is corrupt or truncated): nothing is pushed and the baseline is left untouched — fix or move that file away, then retry',
    'sync.stateReadFailedRemedy': 'The sync state could not be read (sync-state.json is corrupt or truncated): nothing is pushed, the baseline is left untouched, and no remote call was made. Repair only the applyingSections key: if the file still parses as JSON, delete just that key and do not delete the whole file, which would also drop unlandedSections and pendingMerge. Once the state file is readable again, the next successful sync converges the residue marker automatically',
};
registerMessageCatalog({ id: 'sync-push-skip', zh, en });
//# sourceMappingURL=push-skip.js.map