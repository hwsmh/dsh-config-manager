/** 适配层的显式失败：带码 + ASCII 细节，调用方不必解析 message。 */
export class SyncV2SourceError extends Error {
    code;
    constructor(code, detail) {
        super(`sync-v2-sources:${code}: ${detail}`);
        this.name = 'SyncV2SourceError';
        this.code = code;
    }
}
/* ════════════════════════════════════════════════════════════════
 * 文件级差异：五分类（计划 §10 A7）
 * ════════════════════════════════════════════════════════════════ */
const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/;
function assertHashShape(hash, where) {
    if (!HASH_SHAPE.test(hash)) {
        throw new SyncV2SourceError('diff-undetermined', `${where} has an unusable hash`);
    }
}
/**
 * 五分类的**唯一实现**（计划 §10 A7 只给了名字，语义在这里定死并接受测试钉住）。
 *
 * | 本机 | 远端 | 判定 |
 * |---|---|---|
 * | 有=同 | 有=同 | 基线无 → `new`（这一版是新增且已一致）；基线有 → `both` |
 * | 有≠ | 有≠ | 一方等于基线（单侧改动，可收敛）→ `both`；否则 → `conflict` |
 * | 有 | 无 | 基线无 → `new`（本机新增）；等于基线 → `local-only`（远端删了）；否则 `conflict`（删改相撞） |
 * | 无 | 有 | 对称：`new` / `remote-only` / `conflict` |
 * | 无 | 无 | 两侧都没有 → **不出条目**（基线有也意味着双方都删了，没有可执行差异）|
 *
 * 为什么 `both` 敢包含「不同」：五类里没有「单侧改动」这一格，而把它算进 `conflict`
 * 会让仪表盘的冲突数虚高（每个远端更新都变成冲突）。`both` = 「两侧都持有、且不是真冲突」，
 * 真正的双方改写才是 `conflict`。
 */
export function classifyObjectFacts(facts) {
    const { localHash, remoteHash, baselineHash } = facts;
    if (localHash !== undefined && remoteHash !== undefined) {
        if (localHash === remoteHash)
            return baselineHash === undefined ? 'new' : 'both';
        if (baselineHash === undefined)
            return 'conflict';
        if (localHash === baselineHash || remoteHash === baselineHash)
            return 'both';
        return 'conflict';
    }
    if (localHash !== undefined) {
        if (baselineHash === undefined)
            return 'new';
        return localHash === baselineHash ? 'local-only' : 'conflict';
    }
    if (remoteHash !== undefined) {
        if (baselineHash === undefined)
            return 'new';
        return remoteHash === baselineHash ? 'remote-only' : 'conflict';
    }
    return null;
}
function indexObjects(entries, side) {
    const out = new Map();
    for (const entry of entries) {
        if (typeof entry.path !== 'string' || entry.path === '') {
            throw new SyncV2SourceError('diff-undetermined', `${side} has an object without a path`);
        }
        assertHashShape(entry.hash, `${side}:${entry.path}`);
        const seen = out.get(entry.path);
        if (seen !== undefined && seen !== entry.hash) {
            throw new SyncV2SourceError('diff-duplicate-path', `${entry.path} appears twice in ${side}`);
        }
        out.set(entry.path, entry.hash);
    }
    return out;
}
/**
 * manifest → 对象条目（**带码校验**，绝不把坏形状当成「没有对象」）。
 *
 * `Object.values(undefined)` 会抛 TypeError —— 那不是可诊断的失败；而 `objects` 是数组/字符串时
 * `Object.values` 会交出一堆非条目。两种都必须在读入这一层变成带码错误（F8）。
 */
function manifestObjects(manifest) {
    if (manifest === null)
        return [];
    const objects = manifest.objects;
    if (typeof objects !== 'object' || objects === null || Array.isArray(objects)) {
        throw new SyncV2SourceError('diff-undetermined', 'manifest.objects is not a path-keyed map');
    }
    return Object.values(objects);
}
/**
 * 三方对象事实 → 差异条目（按 path 升序，path 唯一 —— UI 侧对重复 path 直接抛）。
 *
 * 未知（R-04）：`local` / `remote` / `baseline` 中任何一侧无法给出「有或没有 + hash」时，
 * 该路径必须被**点名**抛错，绝不当成 `both` 或干脆不出现。冻结契约里没有 `unknown` 这一格，
 * 所以「单列」只能落在错误明细里 —— 这是契约能表达的诚实上限。
 */
export function computeDiffEntries(input) {
    const local = indexObjects(input.local, 'local');
    const remote = indexObjects(input.remote, 'remote');
    const baseline = input.baseline === null ? null : indexObjects(input.baseline, 'baseline');
    const paths = new Set([...local.keys(), ...remote.keys()]);
    if (baseline !== null)
        for (const path of baseline.keys())
            paths.add(path);
    const entries = [];
    for (const path of paths) {
        const facts = {
            path,
            ...(local.has(path) ? { localHash: local.get(path) } : {}),
            ...(remote.has(path) ? { remoteHash: remote.get(path) } : {}),
            ...(baseline !== null && baseline.has(path)
                ? { baselineHash: baseline.get(path) }
                : {}),
        };
        const cls = classifyObjectFacts(facts);
        if (cls === null)
            continue;
        entries.push({ path, class: cls });
    }
    entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    return entries;
}
/* ════════════════════════════════════════════════════════════════
 * 撤销：账本 → 可执行 UndoPlan
 * ════════════════════════════════════════════════════════════════ */
/**
 * 同一路径在一个 tx 内被写多次时，撤销只回滚到**最早一条的 before**、校验**最晚一条的 after**。
 *
 * 坏 record（既无 `beforeHash` 也无 `afterHash`）不再让整份账本不可用：它按路径记进
 * `conflicted`，由 `buildUndoPlan` 单独进 `skipped: 'conflict'`（F3）—— 一条坏记录不该
 * 让同 tx 里其它可撤销的路径一起消失。
 */
function collapseByPath(records) {
    const facts = new Map();
    const conflicted = new Set();
    for (const record of records) {
        if (typeof record.path !== 'string' || record.path === '') {
            throw new SyncV2SourceError('undo-ledger-invalid', 'change record without path');
        }
        if (record.beforeHash === undefined && record.afterHash === undefined) {
            conflicted.add(record.path);
            continue;
        }
        const current = facts.get(record.path);
        if (current === undefined) {
            facts.set(record.path, {
                ...(record.beforeHash === undefined ? {} : { before: record.beforeHash }),
                ...(record.afterHash === undefined ? {} : { after: record.afterHash }),
                firstSeq: record.seq,
                lastSeq: record.seq,
            });
            continue;
        }
        if (record.seq < current.firstSeq) {
            current.firstSeq = record.seq;
            if (record.beforeHash === undefined)
                delete current.before;
            else
                current.before = record.beforeHash;
        }
        if (record.seq > current.lastSeq) {
            current.lastSeq = record.seq;
            if (record.afterHash === undefined)
                delete current.after;
            else
                current.after = record.afterHash;
        }
    }
    return { facts, conflicted };
}
/**
 * 单路径撤销判定（纯函数，无 IO）。
 *
 * 硬规则（契约 `UndoPlan` 注释）：当前 hash 必须仍等于该 tx 的 `afterHash`，否则不撤销。
 * 删除型事务（只有 `beforeHash`）走 `recreate`：写前条件写作 `expectedCurrentHash: null`，
 * 即「要求该路径当前不存在」—— 该位置已经又长出别的内容时不覆盖，进 `moved-on`（F2）。
 */
export function decideUndoPath(path, facts, currentHash) {
    const { before, after } = facts;
    if (after === undefined) {
        if (before === undefined) {
            throw new SyncV2SourceError('undo-ledger-invalid', `${path} has neither beforeHash nor afterHash`);
        }
        // 该 tx 是**删除**（`ChangeRecord.source === 'delete'`，无 afterHash），撤销 = 重建。
        if (currentHash !== undefined)
            return { kind: 'skip', path, reason: 'moved-on' };
        return { kind: 'recreate', path, targetHash: before };
    }
    if (currentHash === undefined) {
        return { kind: 'skip', path, reason: 'missing' };
    }
    if (currentHash !== after) {
        return { kind: 'skip', path, reason: 'moved-on' };
    }
    if (before === undefined) {
        // 该 tx 是「新建」，撤销 = 删除。
        return { kind: 'delete', path, expectedCurrentHash: after };
    }
    return { kind: 'restore', path, expectedCurrentHash: after, targetHash: before };
}
/**
 * 账本 + 当前 hash + 内容读入器 → `UndoPlan`。
 *
 * `restores[].bytes` 缺失 = 内容已不在本地（例如被 GC），该路径进 `skipped`：
 * 给一个没有字节的 restore 是假的可执行面，界面上的「撤销」会变成静默失败。
 * 原因按语义分开：普通回滚缺字节 = `missing`（目标内容不在本地）；重建缺字节 = `not-recreatable`
 * （这一版本身没了，撤不了 —— 不是「文件丢了」）。
 */
export async function buildUndoPlan(input) {
    if (input.records.length === 0)
        return null;
    const collapsed = collapseByPath(input.records);
    const plan = { txId: input.txId, restores: [], deletions: [], skipped: [] };
    const paths = [...new Set([...collapsed.facts.keys(), ...collapsed.conflicted])].sort();
    for (const path of paths) {
        if (collapsed.conflicted.has(path)) {
            plan.skipped.push({ path, reason: 'conflict' });
            continue;
        }
        const facts = collapsed.facts.get(path);
        const decision = decideUndoPath(path, facts, input.currentHashes[path]);
        if (decision.kind === 'skip') {
            plan.skipped.push({ path, reason: decision.reason });
            continue;
        }
        if (decision.kind === 'delete') {
            plan.deletions.push({ path, expectedCurrentHash: decision.expectedCurrentHash });
            continue;
        }
        const bytes = await input.readObjectBytes(path, decision.targetHash);
        if (bytes === null) {
            plan.skipped.push({ path, reason: decision.kind === 'recreate' ? 'not-recreatable' : 'missing' });
            continue;
        }
        plan.restores.push({
            path,
            expectedCurrentHash: decision.kind === 'recreate' ? null : decision.expectedCurrentHash,
            bytes,
        });
    }
    return plan;
}
/* ════════════════════════════════════════════════════════════════
 * 设备：排序是数据面的责任
 * ════════════════════════════════════════════════════════════════ */
function trimOrEmpty(value) {
    return typeof value === 'string' ? value.trim() : '';
}
function compareDevices(left, right) {
    if (left.isCurrent !== right.isCurrent)
        return left.isCurrent ? -1 : 1;
    const leftSeen = left.lastSeenAt === null ? null : Date.parse(left.lastSeenAt);
    const rightSeen = right.lastSeenAt === null ? null : Date.parse(right.lastSeenAt);
    const leftValid = leftSeen !== null && Number.isFinite(leftSeen);
    const rightValid = rightSeen !== null && Number.isFinite(rightSeen);
    if (leftValid && rightValid) {
        if (leftSeen !== rightSeen)
            return rightSeen - leftSeen;
    }
    else if (leftValid !== rightValid) {
        // 读得到时间戳的排在「不知道」之前：null 垫底（read-models 的既定口径）。
        return leftValid ? -1 : 1;
    }
    return left.deviceId < right.deviceId ? -1 : left.deviceId > right.deviceId ? 1 : 0;
}
/** 原始设备记录 → 视图设备（保留「不知道」：名字空就是空，时间 null 就是 null）。 */
export function projectDeviceRecords(records, localDeviceId) {
    const seen = new Set();
    const rows = [];
    for (const record of records) {
        if (typeof record.deviceId !== 'string' || record.deviceId === '') {
            throw new SyncV2SourceError('device-record-invalid', 'device record without deviceId');
        }
        if (seen.has(record.deviceId)) {
            throw new SyncV2SourceError('device-record-invalid', `${record.deviceId} appears twice`);
        }
        seen.add(record.deviceId);
        const rawSeen = record.lastSeenAt ?? null;
        // 读不出来的时间戳不能变成「刚见过」，也不能变成 epoch；降成 null 让 UI 说「不知道」。
        const lastSeenAt = rawSeen !== null && Number.isFinite(Date.parse(rawSeen)) ? rawSeen : null;
        rows.push({
            deviceId: record.deviceId,
            deviceName: trimOrEmpty(record.deviceName),
            lastSeenAt,
            isCurrent: record.deviceId === localDeviceId,
        });
    }
    rows.sort(compareDevices);
    return rows;
}
/* ════════════════════════════════════════════════════════════════
 * 装配
 * ════════════════════════════════════════════════════════════════ */
function projectConflict(facts) {
    if (typeof facts.path !== 'string' || facts.path === '') {
        throw new SyncV2SourceError('conflict-record-invalid', 'conflict record without path');
    }
    const reason = facts.reason;
    const allowed = [
        'both-modified-same-region',
        'delete-vs-modify',
        'both-renamed-differently',
        'type-changed',
        'unparseable',
        'binary-conflict',
    ];
    if (!allowed.includes(reason)) {
        // 未知原因 = 上层用了契约外的枚举 ⇒ 抛，绝不默认成某一类（那会让「未裁决」伪装成已分类）。
        throw new SyncV2SourceError('conflict-record-invalid', `${facts.path} has reason ${String(reason)}`);
    }
    return {
        path: facts.path,
        reason,
        ancestor: facts.ancestor,
        local: facts.local,
        remote: facts.remote,
    };
}
/**
 * 装配五个源。
 *
 * 每个源的产出条件写在 build* 函数的守卫里：读入器不齐 ⇒ 返回 `undefined` ⇒ 端口
 * `requireSource` 抛 `capability-missing`。这正是「缺源如实报缺」，不是「假装可用」。
 */
export function createSyncV2Sources(input) {
    const diff = buildDiffSource(input);
    const devices = buildDeviceSource(input);
    const conflicts = buildConflictSource(input);
    const versions = buildVersionSource(input);
    const undo = buildUndoSource(input);
    return {
        ...(diff === undefined ? {} : { diff }),
        ...(devices === undefined ? {} : { devices }),
        ...(conflicts === undefined ? {} : { conflicts }),
        ...(versions === undefined ? {} : { versions }),
        ...(undo === undefined ? {} : { undo }),
    };
}
function buildDiffSource(input) {
    // 注入优先：`diff-source.ts` 的实现在扫描 / 观测 / 基线三件事上都比这里的组合更完整
    // （含 `corrupt` 与 `missing` 两种现场的六类判定），两条并存时不许各算一半。
    if (input.diffSource !== undefined)
        return input.diffSource;
    const { readBaseline, observeRemote } = input;
    if (readBaseline === undefined || observeRemote === undefined)
        return undefined;
    // 同一 groupId 的 observe 结果给 preview 复用：端口是「先 observe 过门、再 preview」，
    // 两次各读一遍会读到不同的远端瞬间（中间远端可能变了），差异就会自相矛盾。
    // F7：限制缓存条数，防常驻进程多 group 观测无限累积内存。
    const MAX_OBSERVED_GROUPS = 8;
    const observed = new Map();
    const keyOf = (groupId) => groupId ?? '';
    return {
        async observe(groupId) {
            const facts = await readBaseline();
            const remote = await observeRemote(groupId);
            const key = keyOf(groupId);
            observed.delete(key);
            observed.set(key, { facts, remote });
            if (observed.size > MAX_OBSERVED_GROUPS) {
                const oldest = observed.keys().next().value;
                if (oldest !== undefined)
                    observed.delete(oldest);
            }
            const view = {
                baseline: facts.baseline,
                remote: remote.remote,
                encrypted: remote.encrypted,
                ...(remote.maxDropRatio === undefined ? {} : { maxDropRatio: remote.maxDropRatio }),
            };
            return view;
        },
        async preview(groupId) {
            const cached = observed.get(keyOf(groupId));
            if (cached === undefined) {
                // F4：cache-miss **不得**自读远端。自读只看得懂 `status`，会把安全门（骤降/加密）整段
                // 绕过去 —— 端口是 `observe` → 安全门 → `preview`，任何直接调 preview 的路径都必须先 observe。
                throw new SyncV2SourceError('diff-undetermined', `preview(${keyOf(groupId)}) called before observe`);
            }
            if (cached.remote.remote.status !== 'ok') {
                // `missing` / `corrupt` 不是「没有差异」：安全门已经在端口侧拦过一次，这里是第二道，
                // 防止有人绕开端口直接调 preview 时把「远端读不出」算成「没有远端对象」。
                throw new SyncV2SourceError('diff-undetermined', `remote status is ${cached.remote.remote.status}`);
            }
            return computeDiffEntries({
                local: cached.facts.local,
                remote: manifestObjects(cached.remote.remote.manifest),
                baseline: cached.facts.baseline === null ? null : manifestObjects(cached.facts.baseline),
            });
        },
    };
}
function buildDeviceSource(input) {
    const { readDeviceRecords, countActiveDevices } = input;
    if (readDeviceRecords === undefined || countActiveDevices === undefined)
        return undefined;
    const declared = input.localDeviceId;
    return {
        async list() {
            const records = await readDeviceRecords();
            // 惰性身份在 `list()` 里解析：此时 `readDeviceRecords` 已经把身份读进读入器的缓存，
            // 同步取值就能拿到，不需要在装配期做同步 IO。
            const localDeviceId = typeof declared === 'function' ? declared() : declared;
            return projectDeviceRecords(records, localDeviceId);
        },
        async activeCount() {
            const count = await countActiveDevices();
            if (!Number.isInteger(count) || count < 0) {
                throw new SyncV2SourceError('device-record-invalid', `activeCount returned ${String(count)}`);
            }
            return count;
        },
    };
}
function buildConflictSource(input) {
    const { readConflict } = input;
    if (readConflict === undefined)
        return undefined;
    return {
        async get(path) {
            const facts = await readConflict(path);
            // `null` = 该路径没有**未裁决**冲突（不是「读不到」）。读不到必须抛，由读入器决定抛什么。
            return facts === null ? null : projectConflict(facts);
        },
    };
}
function buildVersionSource(input) {
    const { resolveVersion, restoreVersion, withMutationGate, readCurrentHashes } = input;
    // F9：**读侧不该被写门拦**。只要有 `resolveVersion` 就有 versions 源；缺门/缺恢复器时
    // `restore` 自己报 `version-restore-unavailable`，而不是让整个能力凭空消失。
    if (resolveVersion === undefined)
        return undefined;
    return {
        async resolve(path, hash) {
            const known = await resolveVersion(path, hash);
            if (typeof known !== 'boolean') {
                throw new SyncV2SourceError('version-record-invalid', `resolveVersion returned ${String(known)}`);
            }
            return known;
        },
        /**
         * 恢复某一版。第三参是可选的写前条件（F1）：`expected.current === null` 表示
         * 「要求该路径当前不存在」（撤销一次删除时重建对象），否则要求当前 hash 精确等于它。
         * 条件不满足即拒写 —— 绝不静默覆盖预览之后才发生的本机改动。
         */
        async restore(path, hash, expected) {
            if (restoreVersion === undefined || withMutationGate === undefined) {
                throw new SyncV2SourceError('version-restore-unavailable', 'restore requires restoreVersion and withMutationGate');
            }
            return withMutationGate('sync-v2-restore-version', async () => {
                if (expected !== undefined) {
                    if (readCurrentHashes === undefined) {
                        // 验不了条件就不写：这是 fail-closed，不是「条件通不过」。
                        throw new SyncV2SourceError('version-precondition-failed', `cannot verify precondition for ${path}: no current-hash reader`);
                    }
                    const currentHashes = await readCurrentHashes();
                    const current = currentHashes[path] ?? null;
                    if (current !== expected.current) {
                        throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expected.current ?? 'absent'}, found ${current ?? 'absent'}`);
                    }
                }
                const result = await restoreVersion(path, hash);
                if (result.path !== path || result.hash !== hash) {
                    // 恢复到了别的版本 = 比失败更坏：用户以为撤回了这一版。宁可抛。
                    throw new SyncV2SourceError('version-record-invalid', `restoreVersion returned ${result.path}@${result.hash}`);
                }
                return result;
            });
        },
    };
}
function buildUndoSource(input) {
    const { readChangeRecords, readCurrentHashes, readObjectBytes } = input;
    if (readChangeRecords === undefined || readCurrentHashes === undefined || readObjectBytes === undefined) {
        return undefined;
    }
    return {
        async plan(txId) {
            const records = await readChangeRecords(txId);
            const currentHashes = await readCurrentHashes();
            return buildUndoPlan({ txId, records, currentHashes, readObjectBytes });
        },
    };
}
//# sourceMappingURL=sources.js.map