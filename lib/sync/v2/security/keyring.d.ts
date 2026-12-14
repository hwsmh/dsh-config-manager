import type { SealedBlob, SnapshotCipher } from '../contracts.ts';
import { NonceLedger } from './sealed-blob.ts';
/** 密钥描述符（可安全落盘/进报告：不含材料）。 */
export interface KeyDescriptor {
    keyId: string;
    keyVersion: number;
}
/** 密钥材料来源：只有「按槽位名读原始值」一件事，宿主侧接 DSH credentials。 */
export interface KeyMaterialSource {
    /**
     * 读取槽位原始值；槽位不存在返回 `undefined`。
     *
     * 实现方应直接调用宿主 `credentials.resolve(ref)`：值只在内存中停留，
     * 不得缓存到日志、磁盘或响应。本模块只消费返回值，不负责写槽位。
     */
    resolveKey(ref: string): Promise<string | undefined>;
}
/** 可持久化的密钥环状态（**只含描述符，绝不含材料**）。 */
export interface KeyringState {
    active: KeyDescriptor;
    keys: KeyDescriptor[];
}
/** 缺省 keyId（首次初始化时使用）。 */
export declare const DEFAULT_KEY_ID: 'DEFAULT';
/** DSH credentials 槽位名前缀（POSIX env-var 形态，满足 `CredentialRef` 品牌要求）。 */
export declare const KEY_SLOT_PREFIX: 'DSH_CONFIG_MANAGER_SYNC_KEY';
/**
 * 归一 keyId：大写、非字母数字压成 `_`、去首尾下划线。
 *
 * 为什么归一：槽位名必须是 `/^[A-Z_][A-Z0-9_]*$/`；同时把 `k1` / `K1` 视为同一个 key，
 * 避免大小写差异造出两个「同名不同槽」的版本链。
 */
export declare function normalizeKeyId(raw: string): string;
/** 某版本的 DSH credentials 槽位名，形如 `DSH_CONFIG_MANAGER_SYNC_KEY_DEFAULT_V1`。 */
export declare function keySlotRef(keyId: string, keyVersion: number): string;
/** 生成一个新的 32B 密钥材料（首次初始化 / 轮换用）。 */
export declare function generateKeyMaterial(): Uint8Array;
/**
 * 把密钥材料编码成可写入 credentials 槽位的字符串（小写 hex）。
 *
 * **返回值是秘密**：只允许直接交给 `credentials.set(ref, value)`，
 * 不得进入 `sync-*.json`、日志、错误、报告或浏览器响应。
 */
export declare function encodeKeyMaterialForStorage(material: Uint8Array): string;
/**
 * 解析槽位原始值 → 32B 密钥材料。
 *
 * 支持三种写法（都要求解码后正好 32B）：
 * - 64 个 hex 字符（`encodeKeyMaterialForStorage` 的产物）；
 * - `hex:` 前缀；
 * - `base64:` 前缀（32B → 44 字符）。
 */
export declare function decodeKeyMaterial(raw: string): Uint8Array;
/**
 * 密钥环。通过 `Keyring.create()` 异步加载（材料来自 `KeyMaterialSource`）。
 */
export declare class Keyring implements SnapshotCipher {
    private readonly source;
    private readonly ledger;
    private readonly keys;
    private active;
    private constructor();
    /**
     * 从描述符清单加载密钥环。
     *
     * @param descriptors 持久化状态里的密钥列表（顺序即「最近登记在最后」）
     * @param options.active 显式 active；缺省取列表最后一条
     * @param options.nonceLedger 注入 nonce 台账（测试用）
     */
    static create(source: KeyMaterialSource, descriptors: readonly KeyDescriptor[], options?: {
        active?: KeyDescriptor;
        nonceLedger?: NonceLedger;
    }): Promise<Keyring>;
    /** 当前 active 密钥描述符（不含材料）。 */
    get activeKey(): KeyDescriptor;
    /** 已登记的密钥描述符（按 keyId / version 排序；不含材料）。 */
    listKeys(): KeyDescriptor[];
    /** 可安全落盘/进报告的状态：只有描述符。 */
    stateForPersistence(): KeyringState;
    /**
     * 轮换到新版本：登记材料（显式给出或从槽位读）并把 active 指向它。
     * 旧版本保留在环里，旧密文继续可解。
     */
    rotate(next: {
        keyId: string;
        keyVersion: number;
        material?: Uint8Array;
    }): Promise<void>;
    /**
     * 登记一个密钥版本（内部/轮换共用）。
     *
     * 材料优先级：显式 `material` > 槽位 `resolveKey()`。两者都没有 → `unknown-key`。
     */
    private register;
    /** 用 active 密钥密封；`keyId` 必须与 active 一致（见文件头第 3 条）。 */
    seal(keyId: string, plaintext: Uint8Array, aad?: string): Promise<SealedBlob>;
    /** 用 blob 声明的 keyId + keyVersion 解密；找不到即抛，绝不换版本重试。 */
    open(blob: SealedBlob): Promise<Uint8Array>;
    /** 按期望 objectPath 解密（AAD 换位防护），见 `openSealedForObject`。 */
    openForObject(blob: SealedBlob, objectPath: string): Promise<Uint8Array>;
}
