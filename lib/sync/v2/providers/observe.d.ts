/**
 * 远端对象观测（Sync 2.0 · Wave 7）。
 *
 * 为什么需要它：v1 只知道分区级 `lastRemoteSections`，全仓没有一处能回答
 * 「远端现在有哪些对象、清单是否可信」。ADV-15 的根因正是这件事**没有可表达的结果类型**，
 * 只能靠抛异常 —— 于是「解不开密文清单」被折叠成「看起来像没有清单」，进而重建、进而覆盖。
 *
 * 本模块把观测固定成**三态数据**（`ok` / `corrupt` / `missing` + 原因码），并守住三条边界：
 * 1. 只有网络 / 认证 / 限流这类**可重试**故障才 `throw`（沿用 v1 `SyncTransportError` 的口径）；
 * 2. 远端没有清单 = `missing` + `not-found`；有清单但解不开 = `corrupt` + `unparsable`；
 *    有清单但是密文、密钥解不开 = `corrupt` + `sealed-unreadable` —— 这一档就是 ADV-15；
 * 3. 对象清单与清单可得性**解耦**：密文清单解不开时，`objects` 仍然是可信的真实清单
 *    （密文对象的 hash 由密文字节算，不依赖明文）。
 *
 * 与冻结契约的关系：`RemoteObservation` / `RemoteObserver` 的形状由功能队长逐字定死
 * （Wave 7 派活），本文件不增删字段；`CapabilityAwareObserver` 是**附加**接口，不改变前两者的形状。
 *
 * 依赖方向：只 import `../contracts.ts`（纯类型）、`../model/manifest.ts`（三态读取）、
 * `./listing.ts`（三态列表结论）与 v1 `transport.ts`（错误分类 / 超时口径）。
 */
import type { ManifestV2, ObjectPath, ProviderCapability, RemoteObjectRef, SealedBlob, SyncProvider } from '../contracts.ts';
import type { ObjectListOutcome } from './listing.ts';
export type RemoteObservationStatus = 'ok' | 'corrupt' | 'missing';
/** 三态的稳定原因码；`ok` 时不存在。 */
export type RemoteObservationReason = 'not-found' | 'unparsable' | 'sealed-unreadable' | 'unsupported' | 'v1-remote-active';
export interface RemoteObservation {
    readonly status: RemoteObservationStatus;
    /** `ok` 时必填 */
    readonly manifest?: ManifestV2;
    /** `ok` 时必填（远端实际对象清单） */
    readonly objects?: readonly RemoteObjectRef[];
    readonly reason?: RemoteObservationReason;
}
export interface RemoteObserver {
    observe(): Promise<RemoteObservation>;
}
/** 附加接口：同一批次还要如实交代能力位（不改上面两个冻结形状）。 */
export interface CapabilityAwareObserver extends RemoteObserver {
    capabilities(): ProviderCapability[];
}
/**
 * 远端清单对象的缺省键（相对观测根，POSIX）。
 *
 * 为什么是根下的 `manifest.json`：v2 的远端布局还没定案，而观测必须先能跑；
 * 接线层可以用 `manifestKey` 覆盖成任何布局，二者不冲突。
 */
export declare const SYNC_V2_MANIFEST_KEY: 'manifest.json';
/** `observe` 自身超时的错误码（映射到 `kind: 'timeout'`，即可重试）。 */
export declare const OBSERVE_TIMEOUT_CODE: 'observe-timeout';
/**
 * 观测所需的最小远端面。
 *
 * `listDetailed` 是 WS-C 给每个 provider 加的三态列表（ok / missing / corrupt）；
 * `read` 用冻结契约的签名，`{ key }` 就够（其余字段是可选的辅助信息）。
 */
export interface ObserveSource {
    readonly id: string;
    listDetailed(prefix: string): Promise<ObjectListOutcome>;
    read(ref: RemoteObjectRef): Promise<Uint8Array>;
}
export interface ObserveOptions {
    readonly source: ObserveSource;
    /** 观测根下的清单键，缺省 `SYNC_V2_MANIFEST_KEY` */
    readonly manifestKey?: ObjectPath;
    /** 对象前缀（相对观测根），缺省空串 = 观测根全部对象 */
    readonly objectsPrefix?: string;
    /** 能力位；缺 `list` / `read` 时不假装能观测 */
    readonly capabilities?: readonly ProviderCapability[];
    /** 密文清单解密（Keyring / SnapshotCipher 注入）；缺省视为「没有解密能力」 */
    readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
    /**
     * 可选交叉探测：当 v2 远端无清单且无对象时，检查同通道 v1 路径是否存在活跃快照。
     * 返回 `true` 时 reason 落 `v1-remote-active`，避免把正在用 v1 的远端误判成全新空仓。
     */
    readonly hasActiveV1Remote?: () => Promise<boolean>;
    /** 单次远端调用的上限，缺省 `DEFAULT_SYNC_TIMEOUT_MS` */
    readonly timeoutMs?: number;
}
/**
 * 从 provider 的真实能力集派生出「观测能力位」。
 *
 * 只暴露观测真正依赖的位（`list` / `read`）加上功能队长要求如实交代的
 * `conditional-write` / `object-version`；`write` / `delete` 与观测无关，故意不列。
 * 派生而不是手写，是为了让「provider 声明了什么」与「观测报了什么」不可能不一致。
 */
export declare function observerCapabilitiesOf(provider: Pick<SyncProvider, 'capabilities'>): ProviderCapability[];
/**
 * 识别「这份字节是密文清单」。
 *
 * 只做形状判定，不碰密钥也不解 base64：真正的解密交给注入的 `openSealed`。
 * 判定失败一律返回 `undefined`（让上层按「明文清单」去解析，从而得到 `unparsable`），
 * 这样 `dcm-sync-sealed` 的**版本演进**不会把旧密文误判成「根本没有密文」。
 */
export declare function detectSealedBlob(bytes: Uint8Array): SealedBlob | undefined;
/** 一次观测：三态收口，远端故障不逃逸成异常（除非可重试）。 */
export declare function observeRemote(options: ObserveOptions): Promise<RemoteObservation>;
