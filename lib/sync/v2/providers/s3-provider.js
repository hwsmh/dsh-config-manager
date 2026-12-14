import { hashBytes } from '../core/handlers/conflict.js';
import { isSyncTransportError, SyncTransportError } from '../../transport.js';
import { canonicalObjectPath, objectUrl, resolveS3Target, } from '../../s3/s3-providers.js';
import { signRequest } from '../../s3/sigv4.js';
import { BaseHttpProvider } from './base-http-provider.js';
import { objectListCorrupt, objectListMissing, providerConflict, unsupportedCapability, } from './errors.js';
import { decodeText, headerValue, httpFailure, isSuccessStatus, } from './http.js';
import { isDefiniteMissingStatus, listOk } from './listing.js';
import { parseS3ErrorCode, parseS3ListPage, stripEtagQuotes } from './xml.js';
/** 分页上限：超过即报错，绝不静默截断（截断会让上层误判对象删除）。 */
const MAX_LIST_PAGES = 200;
/** S3 单页最多 1000 个键（协议上限）。 */
const LIST_PAGE_SIZE = 1000;
/** S3 兼容 provider。 */
export class S3Provider extends BaseHttpProvider {
    kind = 's3';
    target;
    accessKeyId;
    credentials;
    now;
    secret;
    constructor(options) {
        const resolved = resolveS3Target({
            provider: options.provider,
            bucket: options.bucket,
            ...(options.endpoint !== undefined ? { endpoint: options.endpoint } : {}),
            ...(options.region !== undefined ? { region: options.region } : {}),
            ...(options.prefix !== undefined ? { prefix: options.prefix } : {}),
            ...(options.pathStyle !== undefined ? { pathStyle: options.pathStyle } : {}),
            ...(options.dialectId !== undefined ? { dialectId: options.dialectId } : {}),
        });
        if (!resolved.ok) {
            // 配置问题归 kind:'config'（v1 同一口径：可本机一步修好，不升级成全局故障）。
            throw new SyncTransportError(`invalid S3 config: ${resolved.code}`, {
                kind: 'config',
                retryable: false,
                code: resolved.code,
            });
        }
        const capabilities = ['list', 'read', 'write', 'delete', 'object-version'];
        if (resolved.target.conditionalWrite === 'etag')
            capabilities.push('conditional-write');
        super(capabilities, {
            ...options,
            id: options.id ?? `s3:${resolved.target.bucket}/${resolved.target.prefix}`,
        });
        this.target = resolved.target;
        this.accessKeyId = options.accessKeyId;
        this.credentials = options.credentials;
        this.now = options.now ?? (() => new Date());
    }
    /** 变体是否支持对象级 etag 条件写（对外暴露给协调层做提示，不改变能力集）。 */
    get supportsConditionalWrite() {
        return this.target.conditionalWrite === 'etag';
    }
    /** 建立会话：预取 secret（只读一次，之后请求复用）。 */
    async connect() {
        const secret = await this.credentials.getSecretAccessKey();
        if (secret === '') {
            throw new SyncTransportError('S3 credential missing: SecretAccessKey is empty', {
                kind: 'auth',
                retryable: false,
            });
        }
        this.secret = secret;
    }
    /** 连通性自检：列 1 个键（能同时验证签名与 ListBucket 权限）。 */
    async test() {
        try {
            const url = this.buildListUrl('', undefined, 1);
            const res = await this.send('GET', url, { objectKey: '' });
            if (isSuccessStatus(res.status)) {
                return {
                    ok: true,
                    message: `S3 usable: ${this.target.bucket}/${this.target.prefix}`,
                    capabilities: this.capabilities,
                };
            }
            const code = parseS3ErrorCode(decodeText(res.body));
            const hint = code === 'SignatureDoesNotMatch'
                ? 'check that AccessKey / SecretKey match the region and endpoint'
                : code === 'NoSuchBucket'
                    ? 'check the bucket name and endpoint'
                    : code === 'AccessDenied'
                        ? 'check that the key has ListBucket / GetObject / PutObject on the bucket'
                        : undefined;
            return {
                ok: false,
                message: `S3 self-check failed: HTTP ${res.status}${code === undefined ? '' : ` (${code})`}`,
                ...(hint !== undefined ? { hint } : {}),
                capabilities: this.capabilities,
            };
        }
        catch (err) {
            return {
                ok: false,
                message: `S3 self-check failed: ${describeError(err)}`,
                capabilities: this.capabilities,
            };
        }
    }
    /** 三态列表（分页走 continuation-token，超过上限报错不截断）。 */
    async listDetailed(prefix) {
        const objects = [];
        let token;
        for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
            const url = this.buildListUrl(prefix, token, LIST_PAGE_SIZE);
            const res = await this.send('GET', url, { objectKey: '' });
            if (isDefiniteMissingStatus(res.status))
                return { kind: 'missing' };
            if (!isSuccessStatus(res.status)) {
                const code = parseS3ErrorCode(decodeText(res.body));
                if (code === 'NoSuchBucket')
                    return { kind: 'missing' };
                throw httpFailure(this.id, `list ${prefix === '' ? '<root>' : prefix}`, res);
            }
            const parsed = parseS3ListPage(decodeText(res.body));
            if (parsed === undefined) {
                return {
                    kind: 'corrupt',
                    reason: 'malformed-list-result',
                    detail: `ListObjectsV2 response has no <ListBucketResult> (HTTP ${res.status})`,
                };
            }
            for (const entry of parsed.entries) {
                const logical = this.toLogicalKey(entry.key);
                if (logical === undefined)
                    continue;
                const ref = { key: logical };
                if (entry.size !== undefined)
                    ref.size = entry.size;
                if (entry.etag !== undefined && entry.etag !== '')
                    ref.version = entry.etag;
                objects.push(ref);
            }
            if (!parsed.isTruncated)
                return listOk(objects);
            if (parsed.nextToken === undefined) {
                return {
                    kind: 'corrupt',
                    reason: 'truncated-without-token',
                    detail: 'response says IsTruncated=true but has no NextContinuationToken',
                };
            }
            token = parsed.nextToken;
        }
        throw objectListCorrupt(this.id, prefix, `pagination exceeded ${MAX_LIST_PAGES} pages (remote key count looks abnormal; refusing to truncate silently)`);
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
        const objectKey = this.toObjectKey(ref.key);
        const res = await this.send('GET', objectUrl(this.target, objectKey), { objectKey });
        if (isDefiniteMissingStatus(res.status))
            throw objectMissing(this.id, ref.key);
        if (!isSuccessStatus(res.status)) {
            // 桶整个不存在时 S3 对 GET 也回 400 `NoSuchBucket`（不是 404）。它和 `NoSuchKey`
            // 是同一档「对象不存在」—— 桶都没有，对象当然没有；不映射成 notfound 会让观测把
            // 「远端空」报告成「清单读不懂」。其余 4xx（AuthenticationRequired / AccessDenied …）
            // 一律保持 client，绝不因为一段错误码文本就把权限问题当不存在。
            if (res.status === 400 && parseS3ErrorCode(decodeText(res.body)) === 'NoSuchBucket') {
                throw objectMissing(this.id, ref.key);
            }
            throw httpFailure(this.id, `read ${ref.key}`, res);
        }
        return res.body;
    }
    /**
     * 写对象。
     *
     * etag 方言 → `if-match` / `if-none-match`；forbid-overwrite 方言只能表达后者，
     * 收到 `ifMatch` 必须报能力边界（否则就是无条件覆盖 = R-06 的假成功）。
     */
    async write(key, body, opts) {
        const objectKey = this.toObjectKey(key);
        const headers = {
            'content-type': 'application/octet-stream',
            'content-length': String(body.byteLength),
            ...this.conditionalHeaders(opts),
        };
        const res = await this.send('PUT', objectUrl(this.target, objectKey), {
            objectKey,
            body,
            headers,
        });
        if (res.status === 412 || res.status === 409) {
            throw providerConflict(this.id, key, `conditional write assertion failed (HTTP ${res.status})`);
        }
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `write ${key}`, res);
        const ref = { key, size: body.byteLength };
        const etag = headerValue(res.headers, 'etag');
        if (etag !== undefined && etag !== '')
            ref.version = stripEtagQuotes(etag);
        return ref;
    }
    /** 删对象；404 幂等。`ifMatch` 只在 etag 方言下真实执行，否则报能力边界。 */
    async remove(key, opts) {
        const objectKey = this.toObjectKey(key);
        const headers = {};
        if (opts?.ifMatch !== undefined) {
            if (this.target.conditionalWrite !== 'etag') {
                throw unsupportedCapability(this.id, 'conditional-write', `${this.target.provider}  DELETE cannot express must match a version`);
            }
            headers['if-match'] = quoteIfMatch(opts.ifMatch);
        }
        const res = await this.send('DELETE', objectUrl(this.target, objectKey), {
            objectKey,
            headers,
        });
        if (res.status === 412)
            throw providerConflict(this.id, key, 'If-Match assertion failed');
        if (isDefiniteMissingStatus(res.status))
            return;
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `delete ${key}`, res);
    }
    /** 版本 = ETag（裸值）；无 ETag / 404 → undefined。 */
    async getVersion(key) {
        const objectKey = this.toObjectKey(key);
        const res = await this.send('HEAD', objectUrl(this.target, objectKey), { objectKey });
        if (isDefiniteMissingStatus(res.status))
            return undefined;
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `read version of ${key}`, res);
        const etag = headerValue(res.headers, 'etag');
        if (etag === undefined)
            return undefined;
        const bare = stripEtagQuotes(etag);
        return bare === '' ? undefined : bare;
    }
    /** 端到端复核（R-02）：hash 对存储字节算，密文同样适用。 */
    async checkIntegrity(ref, expected) {
        if (!this.capabilities.has('read'))
            return 'unsupported';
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
    /** 逻辑 key → 桶内对象键（叠加配置的前缀）。 */
    toObjectKey(key) {
        return key === '' ? this.target.prefix : `${this.target.prefix}/${key}`;
    }
    /** 桶内对象键 → 逻辑 key；不在本前缀下的键不属于本 provider。 */
    toLogicalKey(objectKey) {
        const prefix = `${this.target.prefix}/`;
        if (!objectKey.startsWith(prefix))
            return undefined;
        const rest = objectKey.slice(prefix.length);
        return rest === '' ? undefined : rest;
    }
    /** 构造 ListObjectsV2 URL（query 顺序固定，签名与请求用同一个字符串）。 */
    buildListUrl(prefix, token, maxKeys) {
        const base = objectUrl(this.target, '');
        const url = new URL(base);
        const listPrefix = prefix === '' ? `${this.target.prefix}/` : `${this.target.prefix}/${prefix}`;
        url.searchParams.set('list-type', '2');
        url.searchParams.set('prefix', listPrefix);
        url.searchParams.set('max-keys', String(maxKeys));
        if (token !== undefined)
            url.searchParams.set('continuation-token', token);
        return url.toString();
    }
    /** 条件头：etag 方言全支持；forbid-overwrite 只支持「必须不存在」。 */
    conditionalHeaders(opts) {
        if (opts === undefined)
            return {};
        const headers = {};
        if (this.target.conditionalWrite === 'etag') {
            if (opts.ifMatch !== undefined)
                headers['if-match'] = quoteIfMatch(opts.ifMatch);
            if (opts.ifNoneMatch !== undefined) {
                headers['if-none-match'] = opts.ifNoneMatch === '*' ? '*' : quoteIfMatch(opts.ifNoneMatch);
            }
            return headers;
        }
        if (opts.ifMatch !== undefined) {
            throw unsupportedCapability(this.id, 'conditional-write', `${this.target.provider} can only express must not overwrite, not must match a version`);
        }
        if (opts.ifNoneMatch !== undefined)
            headers['x-oss-forbid-overwrite'] = 'true';
        return headers;
    }
    /** 签名 + 发送；网络错误归一（超时 → timeout，其余按文本分类）。 */
    async send(method, url, opts) {
        const secret = this.secret ?? (await this.credentials.getSecretAccessKey());
        if (secret === '') {
            throw new SyncTransportError('S3 credential missing: SecretAccessKey is empty', {
                kind: 'auth',
                retryable: false,
            });
        }
        this.secret = secret;
        const headers = { ...(opts.headers ?? {}) };
        const canonicalPath = this.target.dialect.id === 'oss4'
            ? canonicalObjectPath(this.target, opts.objectKey)
            : undefined;
        const signed = signRequest({
            method,
            url,
            headers,
            body: opts.body ?? new Uint8Array(0),
            accessKeyId: this.accessKeyId,
            secretAccessKey: secret,
            region: this.target.region,
            service: this.target.service,
            dialect: this.target.dialect,
            now: this.now(),
            ...(canonicalPath !== undefined ? { canonicalPath } : {}),
        });
        const init = { headers: signed.headers };
        if (opts.body !== undefined)
            init.body = opts.body;
        return this.req(method, url, init);
    }
}
/** If-Match 的 entity-tag 语法要求引号；`*` 除外。 */
function quoteIfMatch(value) {
    const v = value.trim();
    if (v === '*')
        return v;
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"'))
        return v;
    return `"${v}"`;
}
/** 对象不存在（notfound 分类）。 */
function objectMissing(providerId, key) {
    return new SyncTransportError(`provider ${providerId}  object not found: ${key}`, {
        kind: 'notfound',
        retryable: false,
    });
}
/** 错误文案归一。 */
function describeError(err) {
    if (isSyncTransportError(err))
        return `${err.message} (${err.kind})`;
    return err instanceof Error ? err.message : String(err);
}
//# sourceMappingURL=s3-provider.js.map