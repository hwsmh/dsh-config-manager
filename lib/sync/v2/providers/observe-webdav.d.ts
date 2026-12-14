/**
 * WebDAV 通道的远端对象观测。
 *
 * 复用 `WebDavProvider`：PROPFIND 已经是三态（404/410 = `missing`、坏 multistatus = `corrupt`），
 * GET 读清单。观测只做装配。
 *
 * 能力位如实交代：`WebDavProvider` 用 `If-Match` 做对象级 CAS，所以 `conditional-write`
 * 在这里是**真的有**（与 git 相反）。
 */
import type { ObjectPath, ProviderCapability, SealedBlob } from '../contracts.ts';
import type { WebDavProviderOptions } from './webdav-provider.ts';
import type { CapabilityAwareObserver } from './observe.ts';
export interface WebDavObserverOptions extends WebDavProviderOptions {
    readonly manifestKey?: ObjectPath;
    readonly objectsPrefix?: string;
    readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
    readonly timeoutMs?: number;
}
export declare function createWebDavObserver(options: WebDavObserverOptions): CapabilityAwareObserver;
/** 观测能力位的静态版本；与实例派生结果同源（测试交叉验证两者一致）。 */
export declare function webDavObserverCapabilities(): ProviderCapability[];
