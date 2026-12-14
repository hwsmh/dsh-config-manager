import { GitProvider } from './git-provider.js';
import { SYNC_V2_MANIFEST_KEY, observerCapabilitiesOf, observeRemote } from './observe.js';
/**
 * 造一个 git 观测器。
 *
 * `connect()` 在第一次 `observe()` 时惰性执行（校验工作树/分支），失败照原样抛出：
 * 那是**配置错误**，不是「远端没有清单」，不该被折叠成 `missing`。
 */
export function createGitObserver(options) {
    const provider = new GitProvider(options);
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
/** 观测能力位的静态版本（不需要实例时用，例如渲染层列出「这个通道能做什么」）。 */
export function gitObserverCapabilities() {
    return ['list', 'read', 'object-version'];
}
//# sourceMappingURL=observe-git.js.map