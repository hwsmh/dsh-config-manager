/**
 * 加密对象的完整性复核：hash + 解密双校验（WS-D，brief 第 4 条 / R-02）。
 *
 * 为什么必须是「双校验」而不是只比 hash：
 * - `contentHashOfCiphertext` 只覆盖密文字节（R-02 的字面要求），nonce / AAD 被单独
 *   改动时 hash 可能不变；
 * - 只解密不 hash 又会让「密文被替换成另一条合法密文」在版本比较里无声通过。
 *   两个都做，才满足「篡改密文必须显式 corrupt，不得静默降级」。
 *
 * `IntegrityVerdict` 四态来自冻结契约（`ok / mismatch / missing / unsupported`）：
 * - `missing`：调用方明确给出 `null` / `undefined`（对象确实不存在）；
 * - `mismatch`：存在但完整性不成立（hash 不符、GCM 拒绝、密钥缺失、封装损坏）。
 *   这就是「corrupt」的契约内表达 —— 不把损坏折成 missing；
 * - `unsupported`：本模块不返回（我们总能校验）。它属于 provider 能力面
 *   （`SyncProvider.checkIntegrity` 没有校验能力时用），不要在这里借用。
 */
import type { ContentHash, IntegrityVerdict, RemoteObjectRef, SealedBlob, SnapshotCipher } from '../contracts.ts';
/**
 * 哈希只有两个域：**明文域**（对象身份）与**密文域**（远端存储的字节）。
 *
 * 这不是命名洁癖 —— `executor.ts` 拿 `ref.hash` 当「远端当前状态」，而 `writeGuarded` 的
 * 期望值来自 `read()` 回来的字节摘要。一旦 `ref.hash` 是密文摘要、`read()` 返回明文，
 * 每次比较都失败：BUG-14 里「永远冲突」就是这么来的（R4-01）。
 */
export type HashDomain = 'plaintext' | 'ciphertext';
/**
 * 引用上的域标记：`ciphertext` = 密文摘要，`chunked` = 分块指针字节摘要（物理域的一种）。
 * 两者都不是对象身份，只是「远端那坨字节变了没有」的旁证。
 */
export type RefHashDomain = HashDomain | 'chunked';
/** 带域标记的摘要值：域是值的一部分，跨域比较永远不判 ok。 */
export interface DomainHash {
    readonly domain: HashDomain;
    readonly hash: ContentHash;
}
/**
 * 双域对象引用（BUG-14 / R4-01 / INV-09）。
 *
 * - `hash`：`hashDomain` 所声明域里的摘要。**只有 `hashDomain === 'plaintext'` 时它才是对象身份。**
 * - `logicalHash`：明文域摘要，拿到就一定等于 `read()` 回来字节的摘要。
 * - `physicalHash`：物理域摘要（密文 / 指针 JSON），只用于 R-02 观测与排障。
 */
export interface DomainHashRef extends RemoteObjectRef {
    readonly hashDomain?: RefHashDomain;
    readonly logicalHash?: ContentHash;
    readonly physicalHash?: ContentHash;
}
/** 明文域摘要值。 */
export declare function plaintextHash(hash: ContentHash): DomainHash;
/** 密文域摘要值。 */
export declare function ciphertextHash(hash: ContentHash): DomainHash;
/** 直接对字节算明文域摘要（对象身份的唯一算法）。 */
export declare function plaintextHashOfBytes(bytes: Uint8Array): DomainHash;
/**
 * 按域比较两个摘要：先看域，再看值。
 *
 * 跨域即使字符串碰巧相等也不判 ok —— 「碰巧相等」是不可依赖的巧合，靠它放行等于没有校验。
 */
export declare function compareDomainHash(expected: DomainHash, actual: DomainHash): SealedIntegrityResult;
/** 要求两侧同域；跨域是调用方的实现错误（bug），用传输层的稳定 code 暴露而不是静默比较。 */
export declare function assertSameHashDomain(expected: DomainHash, actual: DomainHash, label: string): void;
/**
 * 构造「只含物理域」的引用（列表用）：`hash`/`size` 一律不填，物理摘要走 `physicalHash`。
 *
 * 幂等：已降级的引用再降一次不会把 `hash` 复活，也优先复用已有的 `physicalHash`。
 */
export declare function physicalRef(ref: RemoteObjectRef, hashDomain: Exclude<RefHashDomain, 'plaintext'>): DomainHashRef;
/**
 * 构造「`hash` 是密文摘要、明文摘要另标」的引用（加密层写回值，R-02 要求 `hash` 记密文）。
 */
export declare function ciphertextPrimaryRef(ref: RemoteObjectRef, logical: {
    hash: ContentHash;
    size?: number;
}): DomainHashRef;
/**
 * 构造「`hash` 就是明文摘要」的引用（明文通道、分块层写回值）。
 *
 * `hashDomain` 仍记录物理侧是什么（分块写回标 `chunked`），因为 `physicalHash` 描述的是
 * 指针字节；读者只要认 `hash` 就永远在明文域。
 */
export declare function plaintextPrimaryRef(ref: RemoteObjectRef, logical: {
    hash: ContentHash;
    size?: number;
    hashDomain?: RefHashDomain;
}): DomainHashRef;
/** 完整性失败的可解释成因（进 UI 诊断与日志，不参与冻结契约）。 */
export type SealedIntegrityReason = 'hash-mismatch' | 'hash-domain-mismatch' | 'auth-failed' | 'unknown-key' | 'malformed' | 'aad-mismatch' | 'unsupported-format';
/** 复核结果：`verdict` 是契约态，`reason` 只在非 ok 时出现。 */
export interface SealedIntegrityResult {
    verdict: IntegrityVerdict;
    reason?: SealedIntegrityReason;
}
/**
 * 复核一条密文对象。
 *
 * @param cipher   只用 `open`（`Keyring` / `SnapshotCipher` 均可）
 * @param blob     `null` / `undefined` = 调用方确认对象不存在
 * @param expected 期望的密文内容 hash（R-02：由密文字节算）
 * @param objectPath 可选：给出后额外核对 AAD 绑定的对象路径（换位防护）
 */
export declare function verifySealedIntegrity(cipher: Pick<SnapshotCipher, 'open'>, blob: SealedBlob | null | undefined, expected: ContentHash, objectPath?: string): Promise<SealedIntegrityResult>;
/**
 * 复核并要求通过：非 `ok` 一律抛（显式 corrupt）。
 *
 * 调用方在「必须安全」的路径（提交前 verifying、撤销前校验）使用它，
 * 而不是自己 `if (verdict !== 'ok')` 拼分支 —— 后者容易漏掉 missing 与其他成因。
 */
export declare function assertSealedIntegrity(result: SealedIntegrityResult): void;
