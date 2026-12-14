/**
 * v2 引擎五源里**本机能取到真数据**的那一部分读入器（只被 `assemble.ts` 使用）。
 *
 * 为什么需要这一层：端口（`port.ts`）与五源装配（`sources.ts`）都只认「读入器」，不认磁盘。
 * 而「哪些数据现在真能读到」是本次接线必须当场回答的问题（R-04：未知不得装成「没有」）。
 * 结论写在下面每个函数的注释里，一句话：**磁盘上确实存在的才接，取不到的留给 `capability-missing`**。
 *
 * 只读：本文件只 `readdir`/`readFile`/`loadSyncState`，不写任何文件、不碰 HOME、不发起网络请求。
 * 写路径（`versions.restore`）需要 home 根与 mutation gate，装配点拿不到 ⇒ 按 F9 由
 * `sources.ts` 如实报 `version-restore-unavailable`，而不是在这里造一个假恢复器。
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SNAPSHOT_MANIFEST_FILE } from '../../layout.js';
import { loadSyncState } from '../../sync-state.js';
import { resolveHomeBase } from '../migrate/home-base.js';
import { asContentHash, joinObjectPath } from '../migrate/manifest-build.js';
import { readSnapshotFacts } from '../migrate/v1-snapshots.js';
import { SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS } from '../../../schema/section-registry.js';
import { SyncV2SourceError } from './sources.js';
/**
 * 「活跃设备」的时间窗口：**v1 没有这个口径，v2 首定**（计划 §6.4 只要求给出活跃数，
 * 没说多久算活跃）。取 7 天 = 一周内上线过就算活跃；改这一处即可整体调整，口径变更
 * 由功能队长 ratify 后写进计划，别在调用点各写一个。
 */
export const SYNC_V2_DEVICE_ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** 本机快照目录名（与 `src/index.ts` 传给 v1 的 `localSnapshotsDir` 同源）。 */
export const SYNC_V2_LOCAL_SNAPSHOTS_DIR = 'snapshots';
const SHA256_PREFIXED = /^sha256:[0-9a-f]{64}$/;
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isENOENT(error) {
    return error?.code === 'ENOENT';
}
/** 只接受能解析成 ISO 时间点的字符串；解析不了就是「不知道」（`null`），不是 epoch 0。 */
function asIsoTimestamp(raw) {
    if (typeof raw !== 'string' || raw === '')
        return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
function asNonEmptyString(raw) {
    return typeof raw === 'string' && raw !== '' ? raw : null;
}
/**
 * 列出本机快照目录并只解析 manifest 的头部字段。
 *
 * 只读 `manifest.json`（明文摘要），**不读分区内容**：设备视图不该为了「谁推过」去解包整份快照。
 *
 * 读不出 manifest 的目录怎么处理：`readSnapshotFacts` 会把 `missing/corrupt/foreign` 如实标出来，
 * 但设备视图没有「未知设备」这一栏，把一份读不出的快照静默跳过就等于伪造了「这台从没推过」。
 * 所以这里只跳过**根本没有 manifest 的目录**（`.gitkeep` 之类不是快照），有 manifest 却解析失败
 * 就抛错，由端点如实报 `device-source-failed`。
 */
async function readSnapshotSummaries(root) {
    let names;
    try {
        const entries = await readdir(root, { withFileTypes: true });
        names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    }
    catch (error) {
        if (isENOENT(error))
            return [];
        throw error;
    }
    const out = [];
    for (const name of names) {
        const dir = join(root, name);
        let bytes;
        try {
            bytes = await readFile(join(dir, SNAPSHOT_MANIFEST_FILE), 'utf8');
        }
        catch (error) {
            if (isENOENT(error))
                continue;
            throw new Error(`sync-v2-sources:device-record-invalid: snapshot ${name} manifest unreadable: ${String(error.code ?? error)}`);
        }
        let parsed;
        try {
            parsed = JSON.parse(bytes);
        }
        catch {
            throw new Error(`sync-v2-sources:device-record-invalid: snapshot ${name} manifest is not valid JSON`);
        }
        if (!isPlainObject(parsed)) {
            throw new Error(`sync-v2-sources:device-record-invalid: snapshot ${name} manifest is not an object`);
        }
        const manifest = isPlainObject(parsed['manifest']) ? parsed['manifest'] : {};
        out.push({
            dir,
            id: asNonEmptyString(parsed['id']) ?? name,
            createdAt: asIsoTimestamp(parsed['createdAt']),
            // 旧快照没有设备字段是**记录缺失**（manifest 注释明写「缺省 undefined = 旧快照 / 未记录」），
            // 不是「读不到」：这类快照只是贡献不了设备行，不构成未知。
            deviceId: asNonEmptyString(manifest['deviceId']),
            deviceName: asNonEmptyString(manifest['deviceName']),
        });
    }
    return out;
}
/** 同 id 多条时取更晚的 lastSeenAt（ISO 字符串可直接比较；无法比较则保留已有值）。 */
function laterOf(a, b) {
    if (a === null)
        return b;
    if (b === null)
        return a;
    return Date.parse(b) > Date.parse(a) ? b : a;
}
/**
 * 本机读入器。
 *
 * 设备：`snapshots/*\/manifest.json` 的 `deviceId/deviceName/createdAt` + `sync-state.json` 的本机身份。
 * ——这是「这台机器见过的设备」，**不是全场设备名单**：远端其他机器的快照只有被这台拉下来过才会出现。
 * 这一点在报告里如实写明；等远端对象观测（WS-D/E）落地后换成远端记录。
 *
 * 版本：`readSnapshotFacts` 派生的逐文件 `contentHash` 与 `defaultHomeBaseOf` 拼出的对象路径比对。
 * 只回答「本机有没有这一版」；能不能写回去不在这里判断（写门在 sources.ts）。
 */
export function createSyncV2LocalReaders(options) {
    const { syncDir } = options;
    const now = options.now ?? (() => Date.now());
    const snapshotsRoot = options.snapshotsDir ?? join(syncDir, SYNC_V2_LOCAL_SNAPSHOTS_DIR);
    /** 身份只读一次：同一进程内 `sync-state.json` 不会中途换 deviceId（换设备是换档案）；读失败时清缓存允许后续恢复。 */
    let identityOnce = null;
    const identity = () => {
        identityOnce ??= loadSyncState(syncDir).then((state) => ({
            deviceId: asNonEmptyString(state.deviceId) ?? undefined,
            deviceName: asNonEmptyString(state.deviceName) ?? undefined,
        }), (error) => {
            identityOnce = null;
            throw error;
        });
        return identityOnce;
    };
    let cachedDeviceId;
    let deviceIdResolved = false;
    const readDeviceRecords = async () => {
        const [summaries, self] = await Promise.all([readSnapshotSummaries(snapshotsRoot), identity()]);
        cachedDeviceId = self.deviceId;
        deviceIdResolved = true;
        const merged = new Map();
        const upsert = (deviceId, deviceName, lastSeenAt) => {
            const existing = merged.get(deviceId);
            if (existing === undefined) {
                merged.set(deviceId, { deviceId, deviceName, lastSeenAt });
                return;
            }
            // 名字取最近一次有名字的记录（晚记录没带名字不得把已知名字抹掉）。
            const nextName = deviceName ?? existing.deviceName;
            merged.set(deviceId, { deviceId, deviceName: nextName, lastSeenAt: laterOf(existing.lastSeenAt, lastSeenAt) });
        };
        for (const summary of summaries) {
            if (summary.deviceId === null)
                continue;
            upsert(summary.deviceId, summary.deviceName, summary.createdAt);
        }
        if (self.deviceId !== undefined) {
            // 本机此刻就在运行：lastSeenAt 用「现在」，不是「上一次推送时间」。
            upsert(self.deviceId, self.deviceName ?? null, new Date(now()).toISOString());
        }
        return [...merged.values()].map((row) => ({
            deviceId: row.deviceId,
            deviceName: row.deviceName,
            lastSeenAt: row.lastSeenAt,
        }));
    };
    const countActiveDevices = async () => {
        const records = await readDeviceRecords();
        const cutoff = now() - SYNC_V2_DEVICE_ACTIVE_WINDOW_MS;
        const seen = new Set();
        for (const record of records) {
            if (record.deviceId === cachedDeviceId) {
                seen.add(record.deviceId);
                continue;
            }
            if (typeof record.lastSeenAt !== 'string')
                continue;
            const ms = Date.parse(record.lastSeenAt);
            if (Number.isFinite(ms) && ms >= cutoff)
                seen.add(record.deviceId);
        }
        return seen.size;
    };
    const currentDeviceId = () => {
        // 装配期是同步的，身份只能异步读：优先用已读到的值；还没读过就返回 undefined
        // （`sources.ts` 支持惰性取值，list() 时才问一次，那时 readDeviceRecords 已经跑过）。
        if (deviceIdResolved)
            return cachedDeviceId;
        void identity().then((self) => {
            cachedDeviceId = self.deviceId;
            deviceIdResolved = true;
        }, () => undefined);
        return undefined;
    };
    const jsonSectionOfPath = (path) => {
        for (const [sectionId, rel] of Object.entries(SECTION_JSON_PATHS)) {
            if (rel === path)
                return sectionId;
        }
        return null;
    };
    const readJsonFileFromSnapshot = async (snapshotDir, path, expectedHex) => {
        let bytes;
        try {
            bytes = new Uint8Array(await readFile(join(snapshotDir, path)));
        }
        catch (error) {
            if (isENOENT(error))
                return null;
            throw error;
        }
        return sha256HexOf(bytes) === expectedHex ? bytes : null;
    };
    const resolveVersion = async (path, hash) => {
        if (!SHA256_PREFIXED.test(hash)) {
            throw new Error(`sync-v2-sources:version-record-invalid: ${hash} is not a content hash`);
        }
        const summaries = await readSnapshotSummaries(snapshotsRoot);
        // 新的先看：常见情形是「刚才那一版」，命中即停。
        summaries.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id));
        const jsonSection = jsonSectionOfPath(path);
        const expectedHex = hash.slice('sha256:'.length);
        let undetermined = 0;
        let firstUndetermined = null;
        for (const summary of summaries) {
            const facts = await readSnapshotFacts(summary.dir);
            if (facts.status !== 'ok') {
                // `missing` = 刚扫到时目录已经没了（没信息）；其余（locked/corrupt/unreadable/foreign）
                // 都是「内容未知」——最后若没找到匹配，必须报未知，绝不能报「这版不存在」（R-04）。
                if (facts.status !== 'missing') {
                    undetermined += 1;
                    firstUndetermined ??= `${summary.id}: ${facts.status}`;
                }
                continue;
            }
            if (jsonSection !== null) {
                if (facts.encrypted) {
                    undetermined += 1;
                    firstUndetermined ??= `${summary.id}: encrypted`;
                    continue;
                }
                const matched = await readJsonFileFromSnapshot(summary.dir, path, expectedHex);
                if (matched !== null)
                    return true;
                continue;
            }
            for (const file of facts.files) {
                const base = resolveHomeBase(file.section);
                if (typeof base !== 'string')
                    continue;
                const normalized = asContentHash(file.contentHash);
                if (normalized === null)
                    continue;
                if (normalized !== hash)
                    continue;
                let objectPath;
                try {
                    objectPath = joinObjectPath(base, file.relativePath);
                }
                catch {
                    // 非安全相对路径 → 不可能是一个对象路径，跳过（不是「这版不存在」的结论依据）。
                    continue;
                }
                if (objectPath === path)
                    return true;
            }
        }
        if (undetermined > 0) {
            throw new Error(`sync-v2-sources:version-undetermined: ${undetermined} local snapshot(s) unreadable (${firstUndetermined ?? 'unknown'})`);
        }
        return false;
    };
    /**
     * 对象路径 → (文件类分区, 快照内相对路径)。
     *
     * 只认文件类分区：JSON 分区在快照里是整份 JSON，没有逐对象字节形态，返回 `null` 是
     * 「这个对象没有文件态」，不是「读不到」。基准目录来自 `resolveHomeBase`（唯一事实源），
     * 本文件不复制 `FILE_BASES`。
     */
    const locateObject = (path) => {
        if (path === '')
            return null;
        if (Object.values(SECTION_JSON_PATHS).includes(path))
            return null;
        // 先匹配显式非空基准目录（skills / .agent-presets / sessions / attachments / dsh-config-manager）
        for (const section of SECTION_IDS) {
            if (SECTION_FILE_PREFIXES[section] === undefined)
                continue;
            const base = resolveHomeBase(section);
            if (typeof base !== 'string' || base === '')
                continue;
            if (!path.startsWith(`${base}/`))
                continue;
            const relativePath = path.slice(base.length + 1);
            if (relativePath === '')
                continue;
            return { section, relativePath };
        }
        // home 根分区：AGENTS.md / CLAUDE.md 归 agentInstructions；其余嵌套或顶层路径归 pluginData（P1-10）
        if (path === 'AGENTS.md' || path === 'CLAUDE.md') {
            return { section: 'agentInstructions', relativePath: path };
        }
        return { section: 'pluginData', relativePath: path };
    };
    const objectPathOf = (section, relativePath) => {
        const base = resolveHomeBase(section);
        if (typeof base !== 'string')
            return null;
        try {
            return joinObjectPath(base, relativePath);
        }
        catch {
            return null;
        }
    };
    const sortedSnapshotSummaries = async () => {
        const summaries = await readSnapshotSummaries(snapshotsRoot);
        // 新的先看：常见情形是「刚才那一版」，命中即停；同刻按 id 稳定排序。
        summaries.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id));
        return summaries;
    };
    const sha256HexOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
    const readCurrentHashes = async () => {
        const summaries = await sortedSnapshotSummaries();
        if (summaries.length === 0) {
            throw new SyncV2SourceError('current-hashes-undetermined', 'no local snapshot to derive current hashes from');
        }
        let firstProblem = null;
        for (const summary of summaries) {
            const facts = await readSnapshotFacts(summary.dir);
            if (facts.status === 'missing')
                continue;
            if (facts.status !== 'ok' || facts.encrypted) {
                // 加密快照的 sectionFacts 恒空：拿它算「当前 hash」会得到一份假的「本机什么都没有」。
                firstProblem ??= `${summary.id}: ${facts.status === 'ok' ? 'encrypted' : facts.status}`;
                continue;
            }
            const hashes = {};
            for (const file of facts.files) {
                const objectPath = objectPathOf(file.section, file.relativePath);
                if (objectPath === null)
                    continue;
                const hash = asContentHash(file.contentHash);
                if (hash === null) {
                    throw new SyncV2SourceError('current-hashes-undetermined', `${summary.id}: ${file.section}/${file.relativePath} has no content hash`);
                }
                hashes[objectPath] = hash;
            }
            return hashes;
        }
        throw new SyncV2SourceError('current-hashes-undetermined', `all local snapshots unreadable (${firstProblem ?? 'unknown'})`);
    };
    const readConflict = async (path) => {
        const location = locateObject(path);
        // 不是文件类分区里的对象：它不会有对象级冲突记录，确知没有。
        if (location === null)
            return null;
        const state = await loadSyncState(syncDir);
        const pending = state.pendingMerge?.sections ?? [];
        if (pending.includes(location.section)) {
            // v1 只记到分区级（`pendingMerge.sections`），没有对象级三侧 hash。这里绝不拼一份
            // 「三侧都 null」的假三方；如实报「读不出」，由端口翻成 state-unreadable。
            throw new SyncV2SourceError('conflict-undetermined', `pending merge for section ${location.section} has no object-level triple`);
        }
        return null;
    };
    const readObjectBytes = async (path, hash) => {
        if (!SHA256_PREFIXED.test(hash)) {
            throw new SyncV2SourceError('object-bytes-undetermined', `${hash} is not a content hash`);
        }
        const expectedHex = hash.slice('sha256:'.length);
        const jsonSection = jsonSectionOfPath(path);
        if (jsonSection !== null) {
            const summaries = await sortedSnapshotSummaries();
            let firstProblem = null;
            for (const summary of summaries) {
                const facts = await readSnapshotFacts(summary.dir);
                if (facts.status === 'missing')
                    continue;
                if (facts.status !== 'ok' || facts.encrypted) {
                    firstProblem ??= `${summary.id}: ${facts.status === 'ok' ? 'encrypted' : facts.status}`;
                    continue;
                }
                const matched = await readJsonFileFromSnapshot(summary.dir, path, expectedHex);
                if (matched !== null)
                    return matched;
            }
            if (firstProblem !== null) {
                throw new SyncV2SourceError('object-bytes-undetermined', `local snapshots unreadable (${firstProblem})`);
            }
            return null;
        }
        const location = locateObject(path);
        if (location === null)
            return null;
        const prefix = SECTION_FILE_PREFIXES[location.section];
        if (prefix === undefined)
            return null;
        const summaries = await sortedSnapshotSummaries();
        let firstProblem = null;
        for (const summary of summaries) {
            const facts = await readSnapshotFacts(summary.dir);
            if (facts.status === 'missing')
                continue;
            if (facts.status !== 'ok' || facts.encrypted) {
                firstProblem ??= `${summary.id}: ${facts.status === 'ok' ? 'encrypted' : facts.status}`;
                continue;
            }
            const match = facts.files.find((file) => file.section === location.section
                && file.relativePath === location.relativePath
                && file.contentHash === expectedHex);
            if (match === undefined)
                continue;
            const bytes = new Uint8Array(await readFile(join(summary.dir, prefix, location.relativePath)));
            if (sha256HexOf(bytes) !== expectedHex) {
                // 声明 hash 匹配、实际字节不匹配：加密落盘或快照损坏。绝不把密文/坏字节交出去。
                throw new SyncV2SourceError('object-bytes-unusable', `${summary.id}: ${path} bytes do not match the declared hash`);
            }
            return bytes;
        }
        if (firstProblem !== null) {
            throw new SyncV2SourceError('object-bytes-undetermined', `local snapshots unreadable (${firstProblem})`);
        }
        return null;
    };
    return {
        readDeviceRecords,
        countActiveDevices,
        currentDeviceId,
        resolveVersion,
        readCurrentHashes,
        readConflict,
        readObjectBytes,
    };
}
//# sourceMappingURL=local-readers.js.map