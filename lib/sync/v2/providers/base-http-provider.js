import { DEFAULT_SYNC_TIMEOUT_MS } from '../../transport.js';
import { defaultProviderHttp } from './http.js';
/** HTTP provider 抽象基类。 */
export class BaseHttpProvider {
    id;
    capabilities;
    http;
    timeoutMs;
    signal;
    constructor(capabilities, options) {
        this.id = options.id;
        this.capabilities = new Set(capabilities);
        this.http = options.request ?? defaultProviderHttp;
        this.timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
        this.signal = options.signal;
    }
    /**
     * 绑定 / 解绑取消信号。
     *
     * 为什么不放在方法参数上：§6.2 的 9 个方法签名已冻结，加参数就是改契约。
     * 协调层在开始一轮同步时 `setSignal(controller.signal)`，结束 `setSignal(undefined)`。
     */
    setSignal(signal) {
        this.signal = signal;
    }
    /** 当前取消信号（子类拼请求时透传）。 */
    get activeSignal() {
        return this.signal;
    }
    /** 统一请求出口：默认超时 + 当前取消信号。 */
    async req(method, url, init = {}) {
        const signal = init.signal ?? this.signal;
        const request = {
            method,
            url,
            timeoutMs: init.timeoutMs ?? this.timeoutMs,
        };
        if (init.headers !== undefined)
            request.headers = init.headers;
        if (init.body !== undefined)
            request.body = init.body;
        if (signal !== undefined)
            request.signal = signal;
        return this.http(request);
    }
}
//# sourceMappingURL=base-http-provider.js.map