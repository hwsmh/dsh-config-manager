/**
 * WS-E 测试夹具 —— **仅供测试**，任何实现文件都不得 import 本文件。
 *
 * 为什么单独放一个文件：`ManifestV2.sections` 是 `Record<SectionId, …>`（19 个键全必填），
 * 每个用例手写会淹没真正的断言。安全门与编排层只读「对象数 / 分区数 / 是否标记加密」
 * 三个维度，所以夹具只暴露这三个旋钮，其余字段给稳定常量。
 *
 * 这里的数据不是"模拟状态"：它们代表 Provider 真实返回值的形状，测试断言的是
 * 编排层对这些形状的**判定**，而不是在生产路径上伪造结果。
 */
import type { ManifestV2, ProviderCapability, SyncProvider, ContentHash } from '../contracts.ts';
/** 稳定可读的假摘要（形状与 `ContentHash` 一致：`sha256:` + 64 hex）。 */
export declare function hashOf(seed: number): ContentHash;
export interface ManifestKnobs {
    /** 对象数，缺省 10。 */
    objects?: number;
    /** 分区数（取 `SECTION_IDS` 前 N 个），缺省 8。 */
    sections?: number;
    /** 分区是否全部标记为加密，缺省 false。 */
    encrypted?: boolean;
}
export declare function makeManifest(knobs?: ManifestKnobs): ManifestV2;
/** 一个满足 `SyncProvider` 契约的替身：只有能力位与方法存在性，没有网络。 */
export declare function makeProvider(id: string, capabilities: readonly ProviderCapability[]): SyncProvider;
