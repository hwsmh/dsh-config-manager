import { S3Provider } from './s3-provider.js';
import { SYNC_V2_MANIFEST_KEY, observerCapabilitiesOf, observeRemote } from './observe.js';
export function createS3Observer(options) {
    const provider = new S3Provider(options);
    // 派生：etag 方言拿到 conditional-write，forbid-overwrite 方言拿不到。
    const capabilities = observerCapabilitiesOf(provider);
    let connected = false;
    return {
        capabilities: () => [...capabilities],
        async observe() {
            if (!connected) {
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
/**
 * 观测能力位的静态版本。
 *
 * @param conditionalWrite 该方言是否真的有对象级条件写（etag 方言 true、forbid-overwrite false）
 */
export function s3ObserverCapabilities(conditionalWrite) {
    return conditionalWrite
        ? ['list', 'read', 'conditional-write', 'object-version']
        : ['list', 'read', 'object-version'];
}
//# sourceMappingURL=observe-s3.js.map