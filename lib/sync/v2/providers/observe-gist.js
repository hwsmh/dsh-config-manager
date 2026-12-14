import { GistProvider } from './gist-provider.js';
export function createGistObserver(options) {
    // 仍然构造 provider：让「gistId 不合法 / 令牌缺失」这类**配置错误**在装配期就暴露，
    // 而不是等用户点了同步才报。
    const provider = new GistProvider(options);
    return {
        capabilities: () => gistObserverCapabilities(provider.capabilities.has('conditional-write')),
        async observe() {
            return { status: 'corrupt', reason: 'unsupported' };
        },
    };
}
/**
 * 观测能力位的静态版本。
 *
 * @param conditionalWrite 底层 provider 是否声明了条件写（gist 恒为 false；参数保留是为了
 *                         一旦 gist 侧将来真的拿到 CAS，这里不必改形状）
 */
export function gistObserverCapabilities(conditionalWrite) {
    // 只保留 `read`：能按名字取一个对象，但**列不出**可信清单。
    return conditionalWrite ? ['read', 'conditional-write'] : ['read'];
}
//# sourceMappingURL=observe-gist.js.map