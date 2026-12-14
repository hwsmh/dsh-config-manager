import { WebDavProvider } from './webdav-provider.js';
import { SYNC_V2_MANIFEST_KEY, observerCapabilitiesOf, observeRemote } from './observe.js';
export function createWebDavObserver(options) {
    const provider = new WebDavProvider(options);
    const capabilities = observerCapabilitiesOf(provider);
    let connected = false;
    return {
        capabilities: () => [...capabilities],
        async observe() {
            if (!connected) {
                // 只预取凭据，不发请求：真正的可达性由三态观测自己证明。
                await provider.connect();
                connected = true;
            }
            return observeRemote({
                source: provider,
                capabilities,
                manifestKey: options.manifestKey ?? SYNC_V2_MANIFEST_KEY,
                objectsPrefix: options.objectsPrefix ?? '',
                ...(options.openSealed === undefined ? {} : { openSealed: options.openSealed }),
                ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            });
        },
    };
}
/** 观测能力位的静态版本；与实例派生结果同源（测试交叉验证两者一致）。 */
export function webDavObserverCapabilities() {
    return ['list', 'read', 'conditional-write', 'object-version'];
}
//# sourceMappingURL=observe-webdav.js.map