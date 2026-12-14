/**
 * A9 的 host 侧恢复执行器（WS-H）：把本机某个对象回退到指定 hash 的字节。
 *
 * ## 锁：本层**不** acquire，直通执行
 *
 * 锁由 `src/routes/sync-v2.ts:467` 的 `withMutationGate('sync-v2-restore', …)` 持有——整个
 * restore handler（含 `port.restoreVersion` 调用）都跑在 `runWithMutationLock` 的 fn 里。
 * `MutationLockContext` 无法跨层塞进冻结的端口签名 `restoreVersion(path, hash)`；若本层再
 * acquire 会 double-acquire，而死锁；`env-lock.ts:254-255` 的 parentContext 复用需要 token
 * 在手，本层拿不到。所以这里注入的是**直通**：
 * `withMutationGate: async (_operation, run) => run()` —— 它是「上层已锁，本层只执行」，
 * 不是假装上锁。路由之外若有人直接调 `restoreVersion`，必须自己在调用点持锁。
 *
 * ## 写路径
 *
 * `readObjectBytes`（本机快照）取字节 → 写临时 blob → 组**单动作** `RestorePlan`
 * （`fileRestore`）→ `executeRestorePlan`（复用 v1 的 `savePreRestore` + `writeHome` 原子写）
 * → 读回算 sha256 校验；失败回写旧字节。范围限制见 `docs/known-issues/known-limits.md`。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { SECTION_JSON_PATHS } from '../../../schema/section-registry.js';
import { hashBytes } from '../core/handlers/conflict.js';
import { createSyncV2Ledger } from '../state/ledger.js';
import { applyJsonSectionPayload } from './executor.js';
import { createHostRemoteReader } from './host-diff.js';
import { createSyncV2LocalReaders } from './local-readers.js';
import { SyncV2SourceError } from './sources.js';
import { executeRestorePlan, makeRestoreExecutor } from '../../../core/restore/exec.js';
import { canonicalJsonBytes } from './section-scan.js';
const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/;
function sha256Hex(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
function jsonSectionOf(path) {
    for (const [sectionId, rel] of Object.entries(SECTION_JSON_PATHS)) {
        if (rel === path)
            return sectionId;
    }
    return null;
}
function assertSafePath(path) {
    if (path === ''
        || path.startsWith('/')
        || path.includes('\\')
        || /^[A-Za-z]:/.test(path)
        || path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
        throw new SyncV2SourceError('version-record-invalid', `unsafe object path: ${path}`);
    }
}
/**
 * 构造 host 恢复执行器。依赖收窄到 `fs` 四个方法 + 三个路径字段，不 import
 * `ConfigManagerHostContext`；`makeRestoreExecutor` 需要的其余宿主字段在 fileRestore 分支
 * 不会被执行到（只走 exists/savePreRestore/writeHome）。
 */
export function makeHostRestoreVersion(options) {
    const now = options.now ?? Date.now;
    const readers = createSyncV2LocalReaders({ syncDir: options.syncDir, ...(options.now === undefined ? {} : { now: options.now }) });
    const ledger = createSyncV2Ledger({ syncDir: options.syncDir });
    const adapterById = new Map();
    for (const adapter of options.adapters ?? [])
        adapterById.set(adapter.id, adapter);
    const remoteRead = options.readRemoteObjectBytes
        ?? (options.credentials !== undefined
            ? createHostRemoteReader({
                syncDir: options.syncDir,
                credentials: options.credentials,
                ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
            }).readObjectBytes
            : null);
    const fsOf = options.fsForPath ?? (() => options.fs);
    // 只给 fileRestore 分支用得到的那一小块；其余字段缺失不会在该分支被读取。
    const restoreHost = {
        fs: options.fs,
        homeDir: options.homeDir,
        profile: options.profile,
        msg: () => '',
    };
    async function resolveBytes(path, hash) {
        const local = await readers.readObjectBytes(path, hash);
        if (local !== null)
            return local;
        const fromLedger = await ledger.readBlob(hash);
        if (fromLedger !== null)
            return fromLedger;
        if (remoteRead !== null) {
            const fromRemote = await remoteRead(path, hash);
            if (fromRemote !== null) {
                if (sha256Hex(fromRemote) !== hash.slice('sha256:'.length)) {
                    throw new SyncV2SourceError('object-bytes-unusable', `${path}@${hash}: remote bytes checksum mismatch`);
                }
                return fromRemote;
            }
        }
        return null;
    }
    async function rollback(path, previous) {
        const fs = fsOf(path);
        if (previous === null) {
            await fs.remove(path);
            return;
        }
        await fs.writeFile(path, previous);
    }
    async function restoreJsonSection(section, path, hash, bytes) {
        const adapter = adapterById.get(section);
        if (adapter === undefined || options.host === undefined) {
            throw new SyncV2SourceError('restore-write-failed', `json section object cannot be restored without adapter/host: ${path}`);
        }
        const currentExported = await adapter.export(options.host, { includeSecrets: false });
        const currentBytes = currentExported.data === undefined ? null : canonicalJsonBytes(currentExported.data);
        const currentHash = currentBytes === null ? null : hashBytes(currentBytes);
        // 同时按原始字节与规范化 JSON 判定 noop（快照 JSON 与导出规范 JSON 可能仅空白不同）。
        let targetCanonicalHash = null;
        try {
            targetCanonicalHash = hashBytes(canonicalJsonBytes(JSON.parse(new TextDecoder().decode(bytes))));
        }
        catch {
            targetCanonicalHash = null;
        }
        if (currentHash !== null && (currentHash === hash || (targetCanonicalHash !== null && currentHash === targetCanonicalHash))) {
            return { path, hash, action: 'noop', safetyCopy: null };
        }
        const tokenId = `${now()}-${randomUUID()}`;
        const preDir = join(options.syncDir, 'v2', 'restore-tx', tokenId, 'pre-restore');
        let safetyCopy = null;
        if (currentBytes !== null) {
            await mkdir(preDir, { recursive: true });
            await writeFile(join(preDir, `${section}.json`), currentBytes);
            safetyCopy = { token: `pre-restore/${tokenId}`, createdAt: new Date(now()).toISOString() };
        }
        try {
            await applyJsonSectionPayload(adapter, options.host, section, bytes, currentHash);
        }
        catch (error) {
            throw new SyncV2SourceError('restore-write-failed', `${path}: ${error instanceof Error ? error.message : String(error)}`);
        }
        return { path, hash, action: 'restored', safetyCopy };
    }
    async function restoreVersion(path, hash) {
        assertSafePath(path);
        if (!HASH_SHAPE.test(hash)) {
            throw new SyncV2SourceError('version-record-invalid', `${hash} is not a content hash`);
        }
        const jsonSection = jsonSectionOf(path);
        if (jsonSection !== null && (adapterById.get(jsonSection) === undefined || options.host === undefined)) {
            throw new SyncV2SourceError('restore-write-failed', `json section object cannot be restored as raw file: ${path}`);
        }
        const bytes = await resolveBytes(path, hash);
        if (bytes === null) {
            // resolveVersion 已经说过「有这一版」，这里取不到就是不一致：如实报读不出，绝不写空。
            throw new SyncV2SourceError('object-bytes-undetermined', `${path}@${hash}`);
        }
        if (jsonSection !== null) {
            return await restoreJsonSection(jsonSection, path, hash, bytes);
        }
        // BUG-17：noop 判定必须读**该分区自己的根**；读 $DSH_HOME 会在 osHome 分区上恒判「不存在」，
        // 于是每轮都把对象重写一遍（并留下 pre-restore 安全副本），看似成功其实写错位置。
        const targetFs = fsOf(path);
        const existed = await targetFs.exists(path);
        const previous = existed ? new Uint8Array(await targetFs.readFile(path)) : null;
        if (previous !== null && sha256Hex(previous) === hash.slice('sha256:'.length)) {
            return { path, hash, action: 'noop', safetyCopy: null };
        }
        // 事务目录持久化在 syncDir 下：pre-restore 反悔副本必须比临时目录活得久（token 要能用）。
        const txDir = join(options.syncDir, 'v2', 'restore-tx', `${now()}-${randomUUID()}`);
        await mkdir(join(txDir, 'blobs'), { recursive: true });
        const blobRel = 'blobs/object';
        await writeFile(join(txDir, blobRel), bytes);
        try {
            const executor = makeRestoreExecutor(txDir, { ...restoreHost, fs: fsOf(path) }, options.profile);
            const report = await executeRestorePlan({
                snapshotId: 'sync-v2-restore',
                createdAt: new Date(now()).toISOString(),
                sourceZip: '',
                actions: [{ kind: 'fileRestore', description: path, target: path, blobPath: blobRel }],
                summary: {
                    hostFileRestores: 0,
                    hostFileRemoves: 0,
                    pluginRemoves: 0,
                    pluginInstalls: 0,
                    fileRestores: 1,
                    fileRemoves: 0,
                    credentialHints: 0,
                    skips: 0,
                },
                pluginBaselineConfirmed: false,
            }, executor);
            if (report.failed.length > 0 || !report.restored.includes(path)) {
                await rollback(path, previous);
                throw new SyncV2SourceError('restore-write-failed', `${path}: ${report.failed.map((entry) => entry.reason).join('; ') || 'not-restored'}`);
            }
            const written = new Uint8Array(await targetFs.readFile(path));
            if (sha256Hex(written) !== hash.slice('sha256:'.length)) {
                await rollback(path, previous);
                throw new SyncV2SourceError('restore-verify-failed', `${path}: hash mismatch after write`);
            }
            const preDir = report.preRestoreDir;
            return {
                path,
                hash,
                action: 'restored',
                safetyCopy: preDir === undefined || preDir === null
                    ? null
                    : { token: `pre-restore/${basename(preDir)}`, createdAt: new Date(now()).toISOString() },
            };
        }
        finally {
            // 只清临时 blob 目录；pre-restore 目录随 tx 保留（safetyCopy 的 token 指向它）。
            await rm(join(txDir, 'blobs'), { recursive: true, force: true }).catch(() => undefined);
        }
    }
    async function removeLocalObject(path, expectedHash) {
        assertSafePath(path);
        if (!HASH_SHAPE.test(expectedHash)) {
            throw new SyncV2SourceError('version-record-invalid', `${expectedHash} is not a content hash`);
        }
        if (jsonSectionOf(path) !== null) {
            throw new SyncV2SourceError('restore-write-failed', `json section object cannot be deleted as raw file: ${path}`);
        }
        // BUG-17：删除前的存在/内容复核同样必须读该分区自己的根。
        const targetFs = fsOf(path);
        const exists = await targetFs.exists(path);
        if (!exists) {
            throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expectedHash}, found absent`);
        }
        const current = new Uint8Array(await targetFs.readFile(path));
        const currentHash = `sha256:${sha256Hex(current)}`;
        if (currentHash !== expectedHash) {
            throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expectedHash}, found ${currentHash}`);
        }
        // 删除前留安全副本，避免不可逆丢失。
        const tokenId = `${now()}-${randomUUID()}`;
        const preDir = join(options.syncDir, 'v2', 'restore-tx', tokenId, 'pre-restore');
        await mkdir(preDir, { recursive: true });
        await writeFile(join(preDir, basename(path)), current);
        await targetFs.remove(path);
    }
    return {
        restoreVersion,
        removeLocalObject,
        // 见文件头：锁由路由层持有，本层只执行，不 acquire。
        withMutationGate: async (_operation, run) => await run(),
    };
}
/** 测试用：把一段字节写成某个 home-relative 路径（仅便利函数，不参与生产）。 */
export async function writeHomeFileForTest(homeDir, relPath, bytes) {
    const abs = join(homeDir, relPath);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, bytes);
}
/** 测试用：读回 home-relative 文件（不存在返回 null）。 */
export async function readHomeFileForTest(homeDir, relPath) {
    try {
        return new Uint8Array(await readFile(join(homeDir, relPath)));
    }
    catch {
        return null;
    }
}
/** 测试用：mkdtemp 包装（保持 node:os 依赖只在本文件）。 */
export async function makeTempDirForTest(prefix) {
    return await mkdtemp(join(tmpdir(), prefix));
}
//# sourceMappingURL=host-restore.js.map