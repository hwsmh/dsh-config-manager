/**
 * Sync 2.0 祖先版本仓（BUG-15）：`<syncDir>/v2/base-blobs/`。
 *
 * 职责：
 * - 保存每个对象最后一次双端收敛（pushed / pulled / merged / in-sync）时的内容字节，
 *   让后续双侧修改时三方合并拿得到真正的共同祖先（不再因 ledger 只存「被覆盖前字节」而永久冲突）。
 * - 通道开启加密时，磁盘上**只落密文**（`<64-hex>.sealed`，`SealedBlob` JSON，AAD 绑定 `base-blob:<hash>`），
 *   绝不把明文写盘（`docs/architecture/sync-rules.md`：「祖先副本只落密文」）。
 * - 读回必做 sha256 校验；磁盘位翻转或密文损坏抛 `SyncV2BaseBlobStoreError('base-blob-corrupt')`，
 *   绝不静默返回半截字节或假祖先。
 */
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../../../utils/atomic-write.js';
import { isENOENT } from '../../../utils/guards.js';
import { hashBytes } from '../core/handlers/conflict.js';
export const BASE_BLOBS_DIR_NAME = 'base-blobs';
const HASH_SHAPE = /^sha256:([0-9a-f]{64})$/;
const SEALED_EXT = '.sealed';
const DEFAULT_PRUNE_MIN_AGE_MS = 10 * 60 * 1000;
export class SyncV2BaseBlobStoreError extends Error {
    code;
    constructor(code, detail, options) {
        super(`sync-v2-base-blobs:${code}: ${detail}`, options);
        this.name = 'SyncV2BaseBlobStoreError';
        this.code = code;
    }
}
function hexOfHash(hash) {
    const match = HASH_SHAPE.exec(hash);
    if (match === null || match[1] === undefined) {
        throw new SyncV2BaseBlobStoreError('invalid-hash', `invalid content hash: ${hash}`);
    }
    return match[1];
}
function isSealedBlob(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    const rec = value;
    return (rec['format'] === 'dcm-sync-sealed'
        && rec['formatVersion'] === 1
        && typeof rec['keyId'] === 'string'
        && typeof rec['keyVersion'] === 'number'
        && typeof rec['nonce'] === 'string'
        && typeof rec['ciphertext'] === 'string');
}
export function createSyncV2BaseBlobStore(options) {
    const rootDir = join(options.syncDir, 'v2', BASE_BLOBS_DIR_NAME);
    const encryption = options.encryption;
    const now = options.now ?? Date.now;
    const filePathOf = (hash) => {
        const hex = hexOfHash(hash);
        return encryption === undefined ? join(rootDir, hex) : join(rootDir, `${hex}${SEALED_EXT}`);
    };
    return {
        async put(bytes, expectedHash) {
            const hash = hashBytes(bytes);
            if (expectedHash !== undefined && hash !== expectedHash) {
                throw new SyncV2BaseBlobStoreError('invalid-hash', `expected ${expectedHash} but bytes hashed to ${hash}`);
            }
            const target = filePathOf(hash);
            await mkdir(rootDir, { recursive: true });
            try {
                await stat(target);
                return hash;
            }
            catch (err) {
                if (!isENOENT(err))
                    throw err;
            }
            if (encryption === undefined) {
                await atomicWriteFile(target, bytes);
            }
            else {
                const sealed = await encryption.cipher.seal(encryption.keyId, bytes, `base-blob:${hash}`);
                await atomicWriteFile(target, JSON.stringify(sealed));
            }
            return hash;
        },
        async get(hash) {
            const target = filePathOf(hash);
            let raw;
            try {
                raw = await readFile(target);
            }
            catch (err) {
                if (isENOENT(err))
                    return null;
                throw err;
            }
            let plaintext;
            if (encryption === undefined) {
                plaintext = new Uint8Array(raw);
            }
            else {
                let parsed;
                try {
                    parsed = JSON.parse(raw.toString('utf8'));
                }
                catch (err) {
                    throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `sealed blob ${hash} is not valid JSON`, {
                        cause: err,
                    });
                }
                if (!isSealedBlob(parsed)) {
                    throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `sealed blob ${hash} has invalid shape`);
                }
                try {
                    plaintext = await encryption.cipher.open(parsed);
                }
                catch (err) {
                    throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `sealed blob ${hash} failed to decrypt`, {
                        cause: err,
                    });
                }
            }
            const actual = hashBytes(plaintext);
            if (actual !== hash) {
                throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `base blob ${hash} checksum mismatch (got ${actual})`);
            }
            return plaintext;
        },
        async has(hash) {
            const target = filePathOf(hash);
            try {
                await stat(target);
                return true;
            }
            catch (err) {
                if (isENOENT(err))
                    return false;
                throw err;
            }
        },
        async prune(keepHashes, pruneOptions) {
            let names;
            try {
                names = await readdir(rootDir);
            }
            catch (err) {
                if (isENOENT(err))
                    return 0;
                throw err;
            }
            const keepHex = new Set();
            for (const h of keepHashes) {
                const match = HASH_SHAPE.exec(h);
                if (match !== null && match[1] !== undefined)
                    keepHex.add(match[1]);
            }
            const minAgeMs = pruneOptions?.minAgeMs ?? DEFAULT_PRUNE_MIN_AGE_MS;
            const cutoff = now() - minAgeMs;
            let removed = 0;
            for (const name of names) {
                const hex = name.endsWith(SEALED_EXT) ? name.slice(0, -SEALED_EXT.length) : name;
                if (!/^[0-9a-f]{64}$/.test(hex))
                    continue;
                if (keepHex.has(hex))
                    continue;
                const fullPath = join(rootDir, name);
                try {
                    const info = await stat(fullPath);
                    if (info.mtimeMs > cutoff)
                        continue;
                    await unlink(fullPath);
                    removed += 1;
                }
                catch (err) {
                    if (!isENOENT(err))
                        throw err;
                }
            }
            return removed;
        },
    };
}
//# sourceMappingURL=base-blob-store.js.map