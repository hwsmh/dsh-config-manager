import type { ContentHash, SealedBlob } from '../contracts.ts';
/** `SealedBlob.format` 的唯一取值（契约冻结）。 */
export declare const SEALED_FORMAT: 'dcm-sync-sealed';
/** `SealedBlob.formatVersion` 的唯一取值（契约冻结；升级必须走 captain 裁决）。 */
export declare const SEALED_FORMAT_VERSION: 1;
/** AES-256 密钥长度。 */
export declare const AES_KEY_BYTES = 32;
/** GCM 推荐 nonce 长度；契约要求「每对象唯一，绝不复用」。 */
export declare const GCM_NONCE_BYTES = 12;
/** GCM authentication tag 长度（附在 ciphertext 末尾）。 */
export declare const GCM_TAG_BYTES = 16;
/** nonce 唯一性台账缺省容量：4096 条足够覆盖一次大批量提交，且内存有界。 */
export declare const NONCE_LEDGER_CAPACITY = 4096;
/** 解密前的两道大小检查：先看 base64 字符数（不解码），再看解码后的字节数。 */
/**
 * open 侧的上限判定：先按 base64 字符数（不解码、不分配），解码后再按真实字节数。
 *
 * 导出仅供测试直接钉住两条分支；正常路径由 `parseSealedBlob` 在两处调用，
 * 测试与实现走同一个函数，不存在「测的是另一套逻辑」。
 */
export declare function assertCiphertextWithinLimit(b64Chars: number, decodedBytes?: number): void;
/**
 * AAD 的规范前缀：`dcm-sync-sealed|v=1|path=`。
 *
 * 把 format 与 formatVersion 编进 AAD 的目的是「换版本即解不开」：
 * 攻击者把 `formatVersion` 改成 2 但不动密文时，前缀比对与 GCM 校验至少有一道会失败。
 * objectPath 允许任意字符（含 `|` 与空格），前缀之后整体视为路径，不再二次切分。
 */
export declare const SEALED_AAD_PREFIX: "dcm-sync-sealed|v=1|path=";
/** 构造写进 `blob.aad` 的规范 AAD 串。 */
export declare function buildSealedAad(objectPath?: string): string;
/**
 * 解析 AAD 串；形状不对返回 `null`（调用方负责抛 `malformed`）。
 *
 * 只认本实现写出的前缀，因此「外部随手塞一个 aad」不会被当成合法绑定。
 */
export declare function parseSealedAad(aad: string): {
    objectPath: string;
} | null;
/** 密钥材料校验：长度必须正好 32B。 */
export declare function assertKeyMaterial(key: Uint8Array): void;
/**
 * nonce 唯一性台账（进程内、有界）。
 *
 * 为什么需要它：12B 随机 nonce 的碰撞概率极低，但「极低」不等于「不可能」；
 * 更现实的风险是随机源被替换/被 mock 后重复产出同一串。GCM 下 nonce 重用会同时
 * 泄露明文异或与认证密钥，属于必须显式失败的错误，不能靠概率兜底。
 */
export declare class NonceLedger {
    private readonly seen;
    private readonly capacity;
    /** @param capacity 台账容量；必须是正整数（0 会退化成「不检查」，不允许）。 */
    constructor(capacity?: number);
    /** 登记一个 nonce；重复即抛 `nonce-reuse`。 */
    claim(nonce: Uint8Array): void;
}
/** `sealWithKey` 的可注入项（测试用；生产路径由 `Keyring` 传入自己的台账）。 */
export interface SealOptions {
    /** 12B nonce 来源；缺省 `crypto.randomBytes(12)`。 */
    nonceFactory?: () => Uint8Array;
    /** nonce 唯一性台账；缺省不登记（纯函数路径，仅用于单测非唯一性行为）。 */
    ledger?: NonceLedger;
}
/**
 * 用给定密钥密封明文。
 *
 * @param key       32B AES 密钥（只在本函数内使用）
 * @param descriptor keyId + keyVersion（写进 blob，供 `open` 选钥）
 * @param plaintext 明文
 * @param objectPath AAD 绑定的对象路径（契约 `aad` 参数的语义；AAD 另含 formatVersion）
 */
export declare function sealWithKey(key: Uint8Array, descriptor: {
    keyId: string;
    keyVersion: number;
}, plaintext: Uint8Array, objectPath?: string, options?: SealOptions): SealedBlob;
/**
 * 用给定密钥解密。
 *
 * 校验顺序：形状 → format/version → AAD 前缀 → GCM。任何一步失败都抛，
 * 绝不返回半截明文（契约要求）。
 */
export declare function openWithKey(key: Uint8Array, blob: SealedBlob): Uint8Array;
/**
 * 按期望 objectPath 解密：先核对 AAD 里记录的路径，再解密。
 *
 * 这是「AAD 必须含 objectPath」真正生效的地方：只把 AAD 存进 blob 并不阻止
 * 对象级换位（A 的 blob 被放到 B 路径），必须由调用方给出「我现在读的是哪个对象」。
 */
export declare function openSealedForObject(key: Uint8Array, blob: SealedBlob, expectedObjectPath: string): Uint8Array;
/**
 * R-02：加密对象的 `ContentHash` 由**密文字节**计算。
 *
 * 输入 = base64 解码后的 `ciphertext`（含 GCM tag），不含 nonce/AAD 文本。
 * 设计选择与代价（写进报告，供协调层引用）：
 * - 同一明文每次 seal 都会得到不同 nonce ⇒ 不同密文 ⇒ **不同 hash ⇒ 视为变更**。
 *   这是刻意的：密文身份 = 对象身份，避免出现「明文相同但密文不同」的两种表示被当成同一对象；
 * - 收益：加密对象仍然是「有内容 hash 的对象」，前沿/基线/骤降检查（R-01）与
 *   `object-version` 语义照常成立，不再出现 v1 加密通道 `sections={}` 那种整体失灵；
 * - nonce/AAD 被单独篡改时 hash 可能不变，但 GCM 校验会拒绝（`openWithKey` 抛 `auth-failed`），
 *   所以 `verifySealedIntegrity` 必须做「hash + 解密」双校验，不能只比 hash。
 */
export declare function contentHashOfCiphertext(blob: SealedBlob): ContentHash;
