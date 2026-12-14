import { SyncV2SourceError } from './sources.js';
const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/;
function assertHash(hash, where) {
    if (!HASH_SHAPE.test(hash)) {
        throw new SyncV2SourceError('diff-undetermined', `${where} has an unusable hash`);
    }
    return hash;
}
function indexEntries(entries, side) {
    const out = new Map();
    for (const entry of entries) {
        if (typeof entry.path !== 'string' || entry.path === '') {
            throw new SyncV2SourceError('diff-undetermined', `${side} has an object without a path`);
        }
        assertHash(entry.hash, `${side}:${entry.path}`);
        const seen = out.get(entry.path);
        if (seen !== undefined && seen !== entry.hash) {
            throw new SyncV2SourceError('diff-duplicate-path', `${entry.path} appears twice in ${side}`);
        }
        out.set(entry.path, entry.hash);
    }
    return out;
}
/**
 * 远端对象清单 → path → hash。
 *
 * `RemoteObjectRef.key` 就是对象路径（观测前缀缺省是根，`observe.ts` 的 `objectsPrefix` 决定）。
 * **没有 `hash` 的对象不进这张表**，而是登记成「判不了」：拿 `undefined` 参与比较会被
 * 静默算成「不同」或「相同」，两种都会产出一条可执行差异（R-04 的同类缺陷）。
 */
function indexRemoteRefs(refs, manifest) {
    const hashes = new Map();
    const undecidable = new Set();
    for (const ref of refs) {
        const path = ref.key;
        if (typeof path !== 'string' || path === '') {
            throw new SyncV2SourceError('diff-undetermined', 'remote has an object without a key');
        }
        // BUG-18：双域哈希隔离——物理域（ciphertext / chunked）摘要绝不与本机明文摘要直接比对。
        // 优先取 logicalHash；物理域 ref 在 manifest.objects 有明文摘要时取之，否则判 unknown。
        const domainRef = ref;
        let resolvedHash;
        if (domainRef.logicalHash !== undefined) {
            resolvedHash = domainRef.logicalHash;
        }
        else if (domainRef.hashDomain === 'ciphertext' || domainRef.hashDomain === 'chunked') {
            resolvedHash = manifest?.objects[path]?.hash;
        }
        else {
            resolvedHash = ref.hash;
        }
        if (resolvedHash === undefined) {
            undecidable.add(path);
            continue;
        }
        assertHash(resolvedHash, `remote:${path}`);
        const seen = hashes.get(path);
        if (seen !== undefined && seen !== resolvedHash) {
            throw new SyncV2SourceError('diff-duplicate-path', `${path} appears twice in remote`);
        }
        hashes.set(path, resolvedHash);
    }
    return { hashes, undecidable };
}
function remoteRefsOf(observation) {
    const refs = observation.objects;
    if (refs === undefined)
        return [];
    if (!Array.isArray(refs)) {
        throw new SyncV2SourceError('diff-undetermined', 'remote objects is not an array');
    }
    return refs;
}
/**
 * 六类差异的**唯一实现**（表见文件头）。
 *
 * 与 `sources.ts` 的 `classifyObjectFacts` 的分工：那一份回答「五类可执行差异」（合并/同步
 * 计划用，`new` 表示首次出现），本函数回答「六类视图差异」（界面要看 `local-only` /
 * `remote-only` / `unknown` 这些桶），所以不复用 —— 同一路径在两份口径下会得到不同的类名，
 * 复用一个函数就等于某一侧说谎。
 */
export function classifyRemoteDiff(input) {
    const local = indexEntries(input.local, 'local');
    const baseline = input.baseline === null ? new Map() : indexEntries(Object.entries(input.baseline.objects ?? {}).map(([path, entry]) => ({
        path: path,
        hash: entry.hash,
        size: entry.size,
        kind: entry.kind,
    })), 'baseline');
    const unreadable = new Set(input.unreadable);
    const remoteRefs = remoteRefsOf(input.remote);
    const remoteMissing = input.remote.status === 'missing';
    const remoteEmpty = remoteRefs.length === 0;
    const status = input.remote.status;
    if (status === 'ok' && input.remote.manifest === undefined) {
        // `ok` 却给不出清单 = 观测层自相矛盾；按 `manifest` 算会得到「远端零对象」的空差异。
        throw new SyncV2SourceError('diff-undetermined', 'remote status is ok but manifest is missing');
    }
    const { hashes: remote, undecidable } = indexRemoteRefs(remoteRefs, status === 'ok' ? input.remote.manifest : undefined);
    // 本机 `unreadable` 里的路径必须出行：它们确实在本机存在（只是读不出），
    // 不出现就等于「本机没有这个对象」—— 那正是 R-03 要禁止的结论。
    const paths = new Set([...local.keys(), ...remote.keys(), ...undecidable, ...unreadable]);
    const entries = [];
    for (const path of paths) {
        // 本机读不出的路径：无论远端有没有，都判不了（`unreadable` 优先于一切表内规则）。
        if (unreadable.has(path)) {
            entries.push({ path, class: 'unknown' });
            continue;
        }
        if (undecidable.has(path)) {
            entries.push({ path, class: 'unknown' });
            continue;
        }
        if (remoteMissing) {
            // 清单丢了但对象在：任何「本机有、远端没有」的结论都可能是错的，一条 local-only 都不许产。
            entries.push({ path, class: remoteEmpty ? 'local-only' : 'unknown' });
            continue;
        }
        if (status === 'corrupt' && remoteEmpty) {
            // 远端完全无法枚举：本机对象可能有远端副本，说成 `local-only` 就是猜。
            if (local.has(path))
                entries.push({ path, class: 'unknown' });
            continue;
        }
        const localHash = local.get(path);
        const remoteHash = remote.get(path);
        if (localHash !== undefined && remoteHash !== undefined) {
            if (localHash === remoteHash) {
                entries.push({ path, class: 'both' });
                continue;
            }
            if (status === 'corrupt') {
                // 清单解不开时基线不可信（它可能就是被这轮坏清单顶掉的）：两侧都改就报冲突。
                entries.push({ path, class: 'conflict' });
                continue;
            }
            const baselineHash = baseline.get(path);
            // BUG-18：「能定侧」= 任一侧未动（本机等于基线 OR 远端等于基线）⇒ 单侧改动、无冲突可收敛。
            if (baselineHash !== undefined && (localHash === baselineHash || remoteHash === baselineHash)) {
                entries.push({ path, class: 'both' });
                continue;
            }
            entries.push({ path, class: 'conflict' });
            continue;
        }
        const baselineHash = status === 'ok' ? baseline.get(path) : undefined;
        if (localHash !== undefined) {
            // BUG-18：基线存在且本机已改、远端消失 ⇒ delete-vs-modify 冲突，而非普通 local-only。
            entries.push({
                path,
                class: baselineHash !== undefined && localHash !== baselineHash ? 'conflict' : 'local-only',
            });
            continue;
        }
        if (remoteHash !== undefined) {
            // BUG-18：基线存在且远端已改、本机消失 ⇒ delete-vs-modify 冲突，而非普通 remote-only。
            entries.push({
                path,
                class: baselineHash !== undefined && remoteHash !== baselineHash ? 'conflict' : 'remote-only',
            });
        }
        // 两侧都没有：基线里有也意味着双方都删了，没有可执行差异 ⇒ 不产条目。
    }
    entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    return entries;
}
/**
 * 通道观测（`providers/observe.ts` 的富形状：带 `objects`）→ 端口视图里的窄形状。
 *
 * 端口 `SyncV2RemoteView.remote` 用的是 `coordinator/safety-gate.ts` 的联合类型
 * （安全门只关心 `status` / `manifest` / `reason`）。这里只做**投影**，不补默认值：
 * `ok` 缺清单属于观测自相矛盾，见 `projectRemoteView` 的前置校验。
 */
function toSafetyObservation(remote) {
    if (remote.status === 'ok') {
        if (remote.manifest === undefined) {
            throw new SyncV2SourceError('diff-undetermined', 'remote status is ok but manifest is missing');
        }
        return { status: 'ok', manifest: remote.manifest };
    }
    if (remote.status === 'missing')
        return { status: 'missing' };
    return { status: 'corrupt', reason: remote.reason ?? 'unparsable' };
}
const MAX_OBSERVED_GROUPS = 8;
export function createSyncV2DiffSource(deps) {
    // 同一 groupId 的观测给 `preview` 复用：端口是 `observe` → 安全门 → `preview`，
    // 两次各扫一遍会读到不同瞬间（本机或远端在中间变了），差异就会自相矛盾。
    // F7：限制缓存条数，防止常驻进程多 group 观测线性累积 MB 级清单。
    const observed = new Map();
    const keyOf = (groupId) => groupId ?? '';
    const remember = (key, value) => {
        observed.delete(key);
        observed.set(key, value);
        if (observed.size > MAX_OBSERVED_GROUPS) {
            const oldest = observed.keys().next().value;
            if (oldest !== undefined)
                observed.delete(oldest);
        }
    };
    return {
        async observe(groupId) {
            // 三份来源**互不依赖**：本机扫描（读盘 + 哈希）、远端观测（网络往返）、基线（读盘）。
            // 串行时「进同步页看四格计数」= 三者耗时之和；并发后 = 三者里最慢的那个
            // （实测口径：本机扫描与远端 manifest 观测各占数百毫秒，扣掉较小那份即净收益）。
            // 三份仍然**各自只取一次**：`preview` 复用这里缓存的那一份，不会读到两个瞬间的混排。
            const [local, remote, baseline] = await Promise.all([
                deps.scanLocal(groupId),
                deps.observeRemote(groupId),
                deps.baseline.read(groupId),
            ]);
            remember(keyOf(groupId), {
                local: Object.values(local.manifest.objects),
                unreadable: local.unreadable,
                remote,
                baseline,
            });
            const view = {
                baseline,
                remote: toSafetyObservation(remote),
                encrypted: deps.encrypted(groupId),
                ...(deps.maxDropRatio === undefined ? {} : { maxDropRatio: deps.maxDropRatio }),
            };
            return view;
        },
        async preview(groupId) {
            const cached = observed.get(keyOf(groupId));
            if (cached === undefined) {
                // 未 observe 就 preview：此时没有本机清单也没有远端观测，任何结果都是编的。
                throw new SyncV2SourceError('diff-undetermined', `preview(${keyOf(groupId)}) called before observe`);
            }
            return classifyRemoteDiff(cached);
        },
    };
}
//# sourceMappingURL=diff-source.js.map