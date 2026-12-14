import { SyncTransportError } from '../../transport.js';
import { hashBytes } from '../core/handlers/conflict.js';
import { SealedBlobError, isSealedBlobError } from './errors.js';
import { contentHashOfCiphertext, parseSealedAad } from './sealed-blob.js';
/** 明文域摘要值。 */
export function plaintextHash(hash) {
    return { domain: 'plaintext', hash };
}
/** 密文域摘要值。 */
export function ciphertextHash(hash) {
    return { domain: 'ciphertext', hash };
}
/** 直接对字节算明文域摘要（对象身份的唯一算法）。 */
export function plaintextHashOfBytes(bytes) {
    return plaintextHash(hashBytes(bytes));
}
/**
 * 按域比较两个摘要：先看域，再看值。
 *
 * 跨域即使字符串碰巧相等也不判 ok —— 「碰巧相等」是不可依赖的巧合，靠它放行等于没有校验。
 */
export function compareDomainHash(expected, actual) {
    if (expected.domain !== actual.domain) {
        return { verdict: 'mismatch', reason: 'hash-domain-mismatch' };
    }
    if (expected.hash !== actual.hash)
        return { verdict: 'mismatch', reason: 'hash-mismatch' };
    return { verdict: 'ok' };
}
/** 要求两侧同域；跨域是调用方的实现错误（bug），用传输层的稳定 code 暴露而不是静默比较。 */
export function assertSameHashDomain(expected, actual, label) {
    if (expected.domain === actual.domain)
        return;
    throw new SyncTransportError(`hash domain mismatch for ${label}: expected ${expected.domain}, got ${actual.domain}`, { kind: 'protocol', retryable: false, code: 'hash-domain-mismatch' });
}
/**
 * 构造「只含物理域」的引用（列表用）：`hash`/`size` 一律不填，物理摘要走 `physicalHash`。
 *
 * 幂等：已降级的引用再降一次不会把 `hash` 复活，也优先复用已有的 `physicalHash`。
 */
export function physicalRef(ref, hashDomain) {
    const annotated = ref;
    const physical = annotated.physicalHash ?? annotated.hash;
    const out = { key: ref.key, hashDomain };
    if (ref.version !== undefined)
        out.version = ref.version;
    if (physical !== undefined)
        out.physicalHash = physical;
    return out;
}
/**
 * 构造「`hash` 是密文摘要、明文摘要另标」的引用（加密层写回值，R-02 要求 `hash` 记密文）。
 */
export function ciphertextPrimaryRef(ref, logical) {
    const base = physicalRef(ref, 'ciphertext');
    return {
        ...base,
        logicalHash: logical.hash,
        ...(logical.size === undefined ? {} : { size: logical.size }),
    };
}
/**
 * 构造「`hash` 就是明文摘要」的引用（明文通道、分块层写回值）。
 *
 * `hashDomain` 仍记录物理侧是什么（分块写回标 `chunked`），因为 `physicalHash` 描述的是
 * 指针字节；读者只要认 `hash` 就永远在明文域。
 */
export function plaintextPrimaryRef(ref, logical) {
    const base = physicalRef(ref, logical.hashDomain === 'ciphertext' ? 'ciphertext' : 'chunked');
    return {
        ...base,
        hashDomain: logical.hashDomain ?? 'plaintext',
        hash: logical.hash,
        logicalHash: logical.hash,
        ...(logical.size === undefined ? {} : { size: logical.size }),
    };
}
/** `SealedErrorCode` → 完整性成因（不认识的内部错误归到 malformed，绝不吞成 ok）。 */
function toReason(code) {
    switch (code) {
        case 'hash-mismatch':
            return 'hash-mismatch';
        case 'auth-failed':
            return 'auth-failed';
        case 'unknown-key':
            return 'unknown-key';
        case 'aad-mismatch':
            return 'aad-mismatch';
        case 'unsupported-format':
            return 'unsupported-format';
        case 'object-too-large':
            // 完整性复核遇到超限对象：它不能被按现有方式校验，归 malformed（非 ok），
            // 不能因为「太大」就当作通过。
            return 'malformed';
        default:
            return 'malformed';
    }
}
/** 成因 → 抛错时使用的 code。 */
const REASON_TO_CODE = {
    'hash-mismatch': 'hash-mismatch',
    // 跨域不是「密文坏了」，但对外必须是显式失败；密封层没有 domain 码，归到 hash-mismatch，
    // 成因仍从 `reason` 完整保留（报告与日志读的是 reason）。
    'hash-domain-mismatch': 'hash-mismatch',
    'auth-failed': 'auth-failed',
    'unknown-key': 'unknown-key',
    malformed: 'malformed',
    'aad-mismatch': 'aad-mismatch',
    'unsupported-format': 'unsupported-format',
};
/**
 * 复核一条密文对象。
 *
 * @param cipher   只用 `open`（`Keyring` / `SnapshotCipher` 均可）
 * @param blob     `null` / `undefined` = 调用方确认对象不存在
 * @param expected 期望的密文内容 hash（R-02：由密文字节算）
 * @param objectPath 可选：给出后额外核对 AAD 绑定的对象路径（换位防护）
 */
export async function verifySealedIntegrity(cipher, blob, expected, objectPath) {
    if (blob === null || blob === undefined)
        return { verdict: 'missing' };
    let actual;
    try {
        actual = contentHashOfCiphertext(blob);
    }
    catch (err) {
        if (isSealedBlobError(err))
            return { verdict: 'mismatch', reason: toReason(err.code) };
        throw err;
    }
    if (actual !== expected)
        return { verdict: 'mismatch', reason: 'hash-mismatch' };
    if (objectPath !== undefined) {
        const parsed = blob.aad === undefined ? null : parseSealedAad(blob.aad);
        if (parsed === null)
            return { verdict: 'mismatch', reason: 'malformed' };
        if (parsed.objectPath !== objectPath)
            return { verdict: 'mismatch', reason: 'aad-mismatch' };
    }
    try {
        await cipher.open(blob);
        return { verdict: 'ok' };
    }
    catch (err) {
        if (isSealedBlobError(err))
            return { verdict: 'mismatch', reason: toReason(err.code) };
        // 非密封层异常（实现 bug / IO 错误）不得被折成 mismatch —— 那是假状态。
        throw err;
    }
}
/**
 * 复核并要求通过：非 `ok` 一律抛（显式 corrupt）。
 *
 * 调用方在「必须安全」的路径（提交前 verifying、撤销前校验）使用它，
 * 而不是自己 `if (verdict !== 'ok')` 拼分支 —— 后者容易漏掉 missing 与其他成因。
 */
export function assertSealedIntegrity(result) {
    if (result.verdict === 'ok')
        return;
    if (result.verdict === 'missing') {
        throw new SealedBlobError('missing-blob', 'object missing, cannot verify integrity');
    }
    const reason = result.reason ?? 'malformed';
    throw new SealedBlobError(REASON_TO_CODE[reason], `integrity verification failed: ${reason}`);
}
//# sourceMappingURL=integrity.js.map