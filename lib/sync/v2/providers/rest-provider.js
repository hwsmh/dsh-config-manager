import { hashBytes } from '../core/handlers/conflict.js';
import { isSyncTransportError, SyncTransportError } from '../../transport.js';
import { BaseHttpProvider } from './base-http-provider.js';
import { objectListCorrupt, objectListMissing, providerConflict, unsupportedCapability } from './errors.js';
import { buildQuery, encodeKeyPath, headerValue, httpFailure, isSuccessStatus } from './http.js';
import { stripEtagQuotes } from './xml.js';
import { isDefiniteMissingStatus, listCorrupt, listOk } from './listing.js';
/** 通用 REST provider。 */
export class RestProvider extends BaseHttpProvider {
    kind = 'rest';
    baseUrl;
    listUrl;
    extraHeaders;
    versionHeader;
    credentials;
    token;
    constructor(options) {
        const capabilities = ['read', 'write', 'delete', 'object-version'];
        const baseUrl = normalizeRestBaseUrl(options.baseUrl);
        if (options.listUrl !== undefined && options.listUrl.trim() !== '')
            capabilities.push('list');
        if (options.conditionalWrite === true)
            capabilities.push('conditional-write');
        super(capabilities, { ...options, id: options.id ?? `rest:${baseUrl}` });
        this.baseUrl = baseUrl;
        this.listUrl = options.listUrl === undefined || options.listUrl.trim() === ''
            ? undefined
            : options.listUrl.trim();
        this.extraHeaders = { ...(options.headers ?? {}) };
        this.versionHeader = options.versionHeader ?? 'etag';
        this.credentials = options.credentials;
    }
    /** 建立会话：可选预取 token。 */
    async connect() {
        if (this.credentials === undefined)
            return;
        const token = await this.credentials.getToken();
        this.token = token !== undefined && token.trim() !== '' ? token : undefined;
    }
    /**
     * 自检：有列表端点就打列表端点；否则 `HEAD` 集合根。
     * 405 视为「端点可达但 HEAD 不被允许」，不算失败（如实写进 message）。
     */
    async test() {
        const target = this.listUrl ?? this.baseUrl;
        try {
            const res = await this.req(this.listUrl === undefined ? 'HEAD' : 'GET', target, {
                headers: this.headers(),
            });
            if (isSuccessStatus(res.status)) {
                return { ok: true, message: `REST endpoint reachable: ${target}`, capabilities: this.capabilities };
            }
            if (res.status === 405) {
                return {
                    ok: true,
                    message: `REST endpoint reachable: ${target} (HEAD not allowed; list capability unknown)`,
                    capabilities: this.capabilities,
                };
            }
            if (isDefiniteMissingStatus(res.status)) {
                return {
                    ok: false,
                    message: `REST endpoint not found: ${target}`,
                    hint: 'check baseUrl / listUrl, or whether the endpoint needs a path prefix',
                    capabilities: this.capabilities,
                };
            }
            return {
                ok: false,
                message: `REST self-check failed: HTTP ${res.status}`,
                capabilities: this.capabilities,
            };
        }
        catch (err) {
            return {
                ok: false,
                message: `REST self-check failed: ${describeError(err)}`,
                capabilities: this.capabilities,
            };
        }
    }
    /** 三态列表（需要 listUrl；没配就按「不支持」处理，不是返回空数组）。 */
    async listDetailed(prefix) {
        if (!this.capabilities.has('list') || this.listUrl === undefined) {
            throw unsupportedCapability(this.id, 'list', 'listUrl is not configured');
        }
        const url = this.listUrlWithPrefix(prefix);
        const res = await this.req('GET', url, { headers: this.headers() });
        if (isDefiniteMissingStatus(res.status))
            return { kind: 'missing' };
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `list ${prefix}`, res);
        let parsed;
        try {
            parsed = JSON.parse(new TextDecoder('utf-8').decode(res.body));
        }
        catch (err) {
            return listCorrupt('malformed-json', err instanceof Error ? err.message : String(err));
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return listCorrupt('payload-not-object', 'list response is not a JSON object');
        }
        const payload = parsed;
        const entries = Array.isArray(payload.objects)
            ? payload.objects
            : Array.isArray(payload.keys)
                ? payload.keys
                : undefined;
        if (entries === undefined) {
            return listCorrupt('objects-missing', 'list response has neither an objects nor a keys array');
        }
        const objects = [];
        for (const raw of entries) {
            const ref = normalizeListEntry(raw);
            if (typeof ref === 'string')
                return listCorrupt('entry-invalid', ref);
            objects.push(ref);
        }
        return listOk(objects);
    }
    /** 冻结契约入口。 */
    async list(prefix) {
        const outcome = await this.listDetailed(prefix);
        if (outcome.kind === 'ok')
            return outcome.objects;
        if (outcome.kind === 'missing')
            throw objectListMissing(this.id, prefix);
        throw objectListCorrupt(this.id, prefix, `${outcome.reason}: ${outcome.detail}`);
    }
    /** 读对象。 */
    async read(ref) {
        const res = await this.req('GET', this.objectUrl(ref.key), { headers: this.headers() });
        if (isDefiniteMissingStatus(res.status)) {
            throw new SyncTransportError(`provider ${this.id}  object not found: ${ref.key}`, {
                kind: 'notfound',
                retryable: false,
            });
        }
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `read ${ref.key}`, res);
        return res.body;
    }
    /** 写对象：条件头只在端点声明支持时才发。 */
    async write(key, body, opts) {
        const headers = this.headers();
        if (this.capabilities.has('conditional-write')) {
            if (opts?.ifMatch !== undefined)
                headers['if-match'] = quoteEtags(opts.ifMatch);
            if (opts?.ifNoneMatch !== undefined)
                headers['if-none-match'] = opts.ifNoneMatch;
        }
        // 端点不支持条件写时忽略条件头（并发保护交给 write-guard 的降级路径）。
        const res = await this.req('PUT', this.objectUrl(key), { headers, body });
        if (res.status === 412 || res.status === 409 || res.status === 423) {
            throw providerConflict(this.id, key, `conditional write failed (HTTP ${res.status})`);
        }
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `write ${key}`, res);
        const ref = { key, size: body.byteLength };
        const version = this.versionOf(res.headers);
        if (version !== undefined)
            ref.version = version;
        return ref;
    }
    /** 删对象：条件删不支持时拒绝（删除不可逆，不收假的 ifMatch）。 */
    async remove(key, opts) {
        if (opts?.ifMatch !== undefined && !this.capabilities.has('conditional-write')) {
            throw unsupportedCapability(this.id, 'conditional-write', `refusing an unconditional delete: ${key}`);
        }
        const headers = this.headers();
        if (opts?.ifMatch !== undefined)
            headers['if-match'] = quoteEtags(opts.ifMatch);
        const res = await this.req('DELETE', this.objectUrl(key), { headers });
        if (res.status === 412 || res.status === 409 || res.status === 423) {
            throw providerConflict(this.id, key, `conditional delete failed (HTTP ${res.status})`);
        }
        if (isDefiniteMissingStatus(res.status))
            return; // 已不存在：幂等
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `delete ${key}`, res);
    }
    /** 版本：HEAD 的版本头。 */
    async getVersion(key) {
        const res = await this.req('HEAD', this.objectUrl(key), { headers: this.headers() });
        if (isDefiniteMissingStatus(res.status))
            return undefined;
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `read version of ${key}`, res);
        const version = this.versionOf(res.headers);
        return version;
    }
    /**
     * 版本令牌归一：去掉 ETag 的 `W/` 与引号。
     *
     * 存下来的是**不带引号**的令牌（与 s3 / webdav 一致），发条件头时由 `quoteEtags()` 重新加引号；
     * 否则同一个版本在「读出来」和「写回去」两个方向会不一致，看起来像每次都变。
     */
    versionOf(headers) {
        const raw = headerValue(headers, this.versionHeader);
        if (raw === undefined)
            return undefined;
        const token = stripEtagQuotes(raw);
        return token === '' ? undefined : token;
    }
    /** 端到端复核（R-02）。 */
    async checkIntegrity(ref, expected) {
        let bytes;
        try {
            bytes = await this.read(ref);
        }
        catch (err) {
            if (isSyncTransportError(err) && err.kind === 'notfound')
                return 'missing';
            throw err;
        }
        return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
    }
    /** 对象 URL。 */
    objectUrl(key) {
        return `${this.baseUrl}/${encodeKeyPath(key)}`;
    }
    /** 列表 URL（追加 prefix 查询参数）。 */
    listUrlWithPrefix(prefix) {
        const base = this.listUrl ?? '';
        if (prefix === '')
            return base;
        const query = buildQuery([['prefix', prefix]]);
        const separator = base.includes('?') ? '&' : '?';
        return `${base}${separator}${query}`;
    }
    /** 请求头（认证 + 自定义 + JSON 接受）。 */
    headers() {
        const headers = { Accept: 'application/json', ...this.extraHeaders };
        if (this.token !== undefined)
            headers.Authorization = `Bearer ${this.token}`;
        return headers;
    }
}
/** 归一 baseUrl：必须是 http(s)，去掉尾斜杠。 */
function normalizeRestBaseUrl(raw) {
    const trimmed = raw.trim();
    let parsed;
    try {
        parsed = new URL(trimmed);
    }
    catch {
        throw new SyncTransportError(`invalid REST baseUrl: ${raw}`, {
            kind: 'config',
            retryable: false,
            code: 'rest-base-url-invalid',
        });
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new SyncTransportError(`REST baseUrl supports only http/https: ${raw}`, {
            kind: 'config',
            retryable: false,
            code: 'rest-base-url-invalid',
        });
    }
    return trimmed.replace(/\/+$/, '');
}
/** 列表条目归一：字符串 = 错误说明。 */
function normalizeListEntry(raw) {
    if (typeof raw === 'string') {
        return raw === '' ? 'list entry is an empty string' : { key: raw };
    }
    if (typeof raw !== 'object' || raw === null)
        return 'list entry is neither an object nor a string';
    const entry = raw;
    const key = entry.key;
    if (typeof key !== 'string' || key === '')
        return 'list entry has no key';
    const ref = { key };
    if (typeof entry.size === 'number')
        ref.size = entry.size;
    if (typeof entry.version === 'string' && entry.version !== '')
        ref.version = entry.version;
    if (typeof entry.hash === 'string' && entry.hash !== '')
        ref.hash = entry.hash;
    return ref;
}
/** ETag 归一：'*' 不加引号，其余按强 ETag 处理。 */
function quoteEtags(value) {
    if (value === '*')
        return value;
    if (value.startsWith('"') || value.startsWith('W/'))
        return value;
    return `"${value}"`;
}
/** 错误文案归一。 */
function describeError(err) {
    if (isSyncTransportError(err))
        return `${err.message} (${err.kind})`;
    return err instanceof Error ? err.message : String(err);
}
//# sourceMappingURL=rest-provider.js.map