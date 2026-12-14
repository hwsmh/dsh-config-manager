/**
 * Sync 2.0 包装栈唯一装配点（BUG-14 算法侧）。
 *
 * 为什么必须有这一层：加密层与分块层此前在 `engine/runtime.ts` 与 `engine/host-diff.ts` 里
 * 各拼一遍，拼法还不一样 —— 一处把分块套在加密外却共用 `chunks/`，另一处（`observeRemote` /
 * `createHostRemoteReader`）干脆只包了加密、没包分块，于是 `chunks/*` 泄露到清单里、
 * >16 MiB 的对象也读不回来。层序与分块命名空间从此只在这里决定。
 *
 * ## 层序（由外到内）：`chunked → encrypted → provider`
 *
 * 先分块、再逐块加密，而不是「先把整个对象封成一个 SealedBlob 再切块」：
 * - 前者内存峰值只有 `chunkSizeBytes`（默认 16 MiB）；
 * - 后者要先把整个对象读进内存做 GCM 封装，必然撞 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB），
 *   Phase 4 存在的理由（突破单对象上限）当场消失。
 *
 * 「块名泄露明文」不靠层序解决，靠块名与内容解耦：块名是不透明随机十六进制，明文块哈希只出现
 * 在指针内容里，而指针在加密通道下本身是被密封的。
 *
 * ## 对外只承诺一个哈希域：明文域
 *
 * - `write()` 返回的 `hash` **恒为明文摘要**（加密层的密文摘要降到 `physicalHash` 做旁证）；
 *   这样 `writeGuarded` 的 `assertExpectedCurrent`（`read()` 后算摘要）才比得上；
 * - `list()` / `listDetailed()` **恒不给 `hash`**（物理摘要冒充不了身份），要身份哈希就
 *   `logicalHashOf()` / `readLogical()` —— 两者都与 `read()` 严格同域；
 * - 判不了的对象（密文解不开）列表照给、`hash` 留空、`logicalHashOf()` 显式抛，
 *   绝不编造（R-02 口径）。
 */
import crypto from 'node:crypto';
import { objectListCorrupt, objectListMissing } from '../providers/errors.js';
import { SYNC_V2_CHUNKS_PREFIX, wrapChunkedProvider, } from '../providers/chunked-provider.js';
import { hashBytes } from '../core/handlers/conflict.js';
import { wrapEncryptedProvider } from './encrypted-provider.js';
/** 密钥域派生域前缀（固定版本，改它等于让所有旧块不可达）。 */
const CHUNK_DOMAIN_SALT = 'dcm-sync-v2-chunk-domain-v1';
/**
 * 默认密钥域：由通道身份（`provider.id`）与观测前缀派生。
 *
 * 同一通道同一前缀必须稳定（否则每次重算都写到新命名空间、旧块全成孤儿），
 * 不同通道或不同前缀必须不同（否则两个档案会覆盖同一批块 —— BUG-14 的跨配置覆盖）。
 */
export function defaultChunkKeyDomainId(provider, objectsPrefix) {
    const digest = crypto
        .createHash('sha256')
        .update(`${CHUNK_DOMAIN_SALT}:${provider.id}\u0000${objectsPrefix}`)
        .digest('hex')
        .slice(0, 8);
    return `${provider.id}#${digest}`;
}
/** 把包装器给出的写回值改写成栈口径：`hash` 恒为明文摘要，物理摘要留在 `physicalHash`。 */
function asStackWritten(ref) {
    const annotated = ref;
    const logical = annotated.logicalHash ?? annotated.hash;
    if (logical === undefined)
        return ref;
    const isPlaintextDomain = annotated.hashDomain === undefined || annotated.hashDomain === 'plaintext';
    const physical = annotated.physicalHash ?? (isPlaintextDomain ? undefined : annotated.hash);
    const out = {
        ...annotated,
        hashDomain: 'plaintext',
        hash: logical,
        logicalHash: logical,
    };
    const withPhysical = physical === undefined ? out : { ...out, physicalHash: physical };
    return withPhysical;
}
/**
 * 装配包装栈 —— **唯一**决定层序与 chunk 命名空间的地方。
 *
 * 两个调用点（`makeSyncV2Runtime` 造执行器用的 provider、`createHostRemoteReader` 造远端读源，
 * 以及观测器）都应改成调它，而不是各自 `wrapEncryptedProvider` / `wrapChunkedProvider`。
 */
export function composeProviderStack(inner, options = {}) {
    const encrypted = options.encryption !== undefined;
    const chunkingOption = options.chunking;
    const chunked = chunkingOption === true
        || (typeof chunkingOption === 'object' && chunkingOption !== null);
    const chunking = typeof chunkingOption === 'object' && chunkingOption !== null
        ? chunkingOption
        : {};
    const keyDomainId = chunking.keyDomainId
        ?? defaultChunkKeyDomainId(inner, options.objectsPrefix ?? '');
    let provider = inner;
    if (options.encryption !== undefined) {
        provider = wrapEncryptedProvider(provider, options.encryption.cipher, options.encryption.keyId);
    }
    let namespace = null;
    if (chunked) {
        const wrapped = wrapChunkedProvider(provider, {
            keyDomain: { id: keyDomainId },
            ...(chunking.chunkSizeBytes === undefined ? {} : { chunkSizeBytes: chunking.chunkSizeBytes }),
        });
        provider = wrapped;
        namespace = wrapped;
    }
    const base = provider;
    const readLogical = async (ref) => {
        const bytes = await base.read(ref);
        return { bytes, hash: hashBytes(bytes) };
    };
    const stackProvider = {
        get id() {
            return base.id;
        },
        get kind() {
            return base.kind;
        },
        get capabilities() {
            return base.capabilities;
        },
        async connect() {
            await base.connect();
        },
        async test() {
            return await base.test();
        },
        async list(prefix) {
            const outcome = await base.listDetailed(prefix);
            if (outcome.kind === 'ok')
                return outcome.objects;
            if (outcome.kind === 'missing')
                throw objectListMissing(base.id, prefix);
            throw objectListCorrupt(base.id, prefix, `${outcome.reason}: ${outcome.detail}`);
        },
        async listDetailed(prefix) {
            return await base.listDetailed(prefix);
        },
        async read(ref) {
            return await base.read(ref);
        },
        async write(key, body, opts) {
            return asStackWritten(await base.write(key, body, opts));
        },
        async remove(key, opts) {
            await base.remove(key, opts);
        },
        async getVersion(key) {
            return await base.getVersion(key);
        },
        async checkIntegrity(ref, expected) {
            return await base.checkIntegrity(ref, expected);
        },
    };
    return {
        provider: stackProvider,
        encrypted,
        chunked,
        chunksPrefix: namespace?.chunksPrefix ?? SYNC_V2_CHUNKS_PREFIX,
        chunkKeyPrefix: namespace?.chunkKeyPrefix ?? null,
        keyDomainId,
        logicalHashOf: async (ref) => (await readLogical(ref)).hash,
        readLogical,
    };
}
//# sourceMappingURL=provider-stack.js.map