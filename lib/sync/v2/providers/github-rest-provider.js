import { hashBytes } from '../core/handlers/conflict.js';
import { isSyncTransportError, SyncTransportError } from '../../transport.js';
import { BaseHttpProvider } from './base-http-provider.js';
import { objectListCorrupt, objectListMissing, providerConflict } from './errors.js';
import { encodeKeyPath, encodeText, fromBase64, httpFailure, isSuccessStatus, toBase64, } from './http.js';
import { isDefiniteMissingStatus, listOk } from './listing.js';
/** GitHub 默认 API 基地址。 */
export const GITHUB_DEFAULT_API_BASE_URL = 'https://api.github.com';
const CAPABILITIES = [
    'list',
    'read',
    'write',
    'delete',
    'conditional-write',
    'object-version',
];
/** GitHub Contents provider。 */
export class GitHubRestProvider extends BaseHttpProvider {
    kind = 'github-rest';
    owner;
    repo;
    credentials;
    apiBaseUrl;
    pathPrefix;
    branch;
    commitMessage;
    token;
    constructor(options) {
        super(CAPABILITIES, { ...options, id: options.id ?? `github-rest:${options.owner}/${options.repo}` });
        this.owner = options.owner.trim();
        this.repo = options.repo.trim();
        if (this.owner === '' || this.repo === '') {
            throw new SyncTransportError('invalid GitHub repo config: owner / repo must not be empty', {
                kind: 'config',
                retryable: false,
                code: 'github-repo-invalid',
            });
        }
        this.credentials = options.credentials;
        this.apiBaseUrl = (options.apiBaseUrl ?? GITHUB_DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '');
        this.pathPrefix = (options.pathPrefix ?? 'dsh-sync-v2/objects')
            .trim()
            .replace(/^\/+/, '')
            .replace(/\/+$/, '');
        this.branch = options.branch === undefined || options.branch.trim() === ''
            ? undefined
            : options.branch.trim();
        this.commitMessage = options.commitMessage ?? 'dsh-config-manager sync v2';
    }
    /** 建立会话：预取 token。 */
    async connect() {
        const token = await this.credentials.getToken();
        if (token.trim() === '') {
            throw new SyncTransportError('GitHub credential missing: token is empty', {
                kind: 'auth',
                retryable: false,
            });
        }
        this.token = token;
    }
    /** 自检：GET 仓库元数据。 */
    async test() {
        try {
            const res = await this.req('GET', this.repoUrl(), { headers: this.authHeaders() });
            if (isSuccessStatus(res.status)) {
                return {
                    ok: true,
                    message: `GitHub repo usable: ${this.owner}/${this.repo}`,
                    capabilities: this.capabilities,
                };
            }
            if (res.status === 401) {
                return {
                    ok: false,
                    message: 'GitHub auth failed (401)',
                    hint: 'check that the token is valid and not expired',
                    capabilities: this.capabilities,
                };
            }
            if (isDefiniteMissingStatus(res.status)) {
                return {
                    ok: false,
                    message: `GitHub repo missing or not accessible: ${this.owner}/${this.repo}`,
                    hint: 'check the repo name and grant the token repo (or public_repo) scope',
                    capabilities: this.capabilities,
                };
            }
            return {
                ok: false,
                message: `GitHub self-check failed: HTTP ${res.status}`,
                capabilities: this.capabilities,
            };
        }
        catch (err) {
            return {
                ok: false,
                message: `GitHub self-check failed: ${describeError(err)}`,
                capabilities: this.capabilities,
            };
        }
    }
    /**
     * 三态列表。
     *
     * 注意 git 的事实约束：**空目录不存在**。因此 404 在这里无法区分
     * 「目录为空」与「目录不存在」——两者都按 `missing` 报（这是 git 的语义决定的，
     * 不是我们把读不出当不存在）。上层据此走「首次同步」，与真实情况一致。
     */
    async listDetailed(prefix) {
        const dirPath = this.dirPathOf(prefix);
        const res = await this.req('GET', this.contentsUrl(dirPath), { headers: this.authHeaders() });
        if (isDefiniteMissingStatus(res.status))
            return { kind: 'missing' };
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `list ${prefix}`, res);
        let parsed;
        try {
            parsed = JSON.parse(new TextDecoder('utf-8').decode(res.body));
        }
        catch (err) {
            return {
                kind: 'corrupt',
                reason: 'malformed-json',
                detail: err instanceof Error ? err.message : String(err),
            };
        }
        if (!Array.isArray(parsed)) {
            // 该路径指向单个文件而不是目录：形状不符，报 corrupt（不猜成空目录）。
            return {
                kind: 'corrupt',
                reason: 'prefix-is-not-directory',
                detail: `path ${dirPath} did not return a directory listing`,
            };
        }
        const objects = [];
        for (const raw of parsed) {
            if (typeof raw !== 'object' || raw === null) {
                return { kind: 'corrupt', reason: 'entry-invalid', detail: 'directory entry is not an object' };
            }
            const entry = raw;
            if (entry.type !== 'file')
                continue;
            if (typeof entry.path !== 'string') {
                return { kind: 'corrupt', reason: 'entry-path-missing', detail: 'directory entry has no path' };
            }
            const key = this.toLogicalKey(entry.path);
            if (key === undefined)
                continue;
            const ref = { key };
            if (typeof entry.size === 'number')
                ref.size = entry.size;
            if (typeof entry.sha === 'string' && entry.sha !== '')
                ref.version = entry.sha;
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
    /** 读对象：走 raw media type（>1MB 的文件用 JSON 形态会拿到空 content）。 */
    async read(ref) {
        const res = await this.req('GET', this.contentsUrl(this.filePathOf(ref.key)), {
            headers: { ...this.authHeaders(), Accept: 'application/vnd.github.raw' },
        });
        if (isDefiniteMissingStatus(res.status))
            throw objectMissing(this.id, ref.key);
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `read ${ref.key}`, res);
        return res.body;
    }
    /**
     * 写对象。
     *
     * `ifMatch`（version = blob sha）→ 放进 body 的 `sha` 字段：GitHub 会在 sha 不匹配时
     * 返回 409/422，这就是真正的 CAS；`ifNoneMatch === '*'` → 不带 sha（要求文件不存在）。
     */
    async write(key, body, opts) {
        const payload = {
            message: `${this.commitMessage}: ${key}`,
            content: toBase64(body),
        };
        if (this.branch !== undefined)
            payload.branch = this.branch;
        if (opts?.ifMatch !== undefined)
            payload.sha = opts.ifMatch;
        // ifNoneMatch === '*'：刻意不填 sha（等价「必须不存在」）；其它值无法表达，
        // 但这个分支不会出现（write-guard 只用 '*'）。
        const res = await this.req('PUT', this.contentsUrl(this.filePathOf(key)), {
            headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
            body: encodeText(JSON.stringify(payload)),
        });
        if (res.status === 409 || res.status === 422 || res.status === 412) {
            throw providerConflict(this.id, key, `conditional write failed (HTTP ${res.status}): sha mismatch or file already exists`);
        }
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `write ${key}`, res);
        const ref = { key, size: body.byteLength };
        const sha = parseWriteSha(decodeJson(res.body));
        if (sha !== undefined)
            ref.version = sha;
        return ref;
    }
    /** 删对象：Content API 必须带 sha（这就是它的条件删）。 */
    async remove(key, opts) {
        const path = this.filePathOf(key);
        let sha = opts?.ifMatch;
        if (sha === undefined) {
            const current = await this.readMeta(path);
            if (current === undefined)
                return; // 已不存在：幂等
            sha = current.sha;
        }
        if (sha === undefined) {
            throw providerConflict(this.id, key, 'cannot obtain the file sha; refusing an unconditional delete');
        }
        const payload = {
            message: `${this.commitMessage}: delete ${key}`,
            sha,
        };
        if (this.branch !== undefined)
            payload.branch = this.branch;
        const res = await this.req('DELETE', this.contentsUrl(path), {
            headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
            body: encodeText(JSON.stringify(payload)),
        });
        if (res.status === 409 || res.status === 422 || res.status === 412) {
            throw providerConflict(this.id, key, `conditional delete failed (HTTP ${res.status}): sha mismatch`);
        }
        if (isDefiniteMissingStatus(res.status))
            return;
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `delete ${key}`, res);
    }
    /** 版本 = blob sha。 */
    async getVersion(key) {
        const meta = await this.readMeta(this.filePathOf(key));
        return meta?.sha;
    }
    /** 端到端复核（R-02）。 */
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
    /** 读文件元数据（sha/size）；404 → undefined。 */
    async readMeta(path) {
        const res = await this.req('GET', this.contentsUrl(path), { headers: this.authHeaders() });
        if (isDefiniteMissingStatus(res.status))
            return undefined;
        if (!isSuccessStatus(res.status))
            throw httpFailure(this.id, `read metadata of ${path}`, res);
        const parsed = decodeJson(res.body);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
            return undefined;
        return parsed;
    }
    /** 仓库 URL。 */
    repoUrl() {
        return `${this.apiBaseUrl}/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
    }
    /** contents URL（path 可为空 = 仓库根）。 */
    contentsUrl(path) {
        const base = `${this.repoUrl()}/contents`;
        const url = path === '' ? base : `${base}/${encodeKeyPath(path)}`;
        return this.branch === undefined
            ? url
            : `${url}?ref=${encodeURIComponent(this.branch)}`;
    }
    /** 逻辑 key → 仓库内文件路径。 */
    filePathOf(key) {
        return this.pathPrefix === '' ? key : `${this.pathPrefix}/${key}`;
    }
    /** 逻辑前缀 → 目录路径。 */
    dirPathOf(prefix) {
        if (prefix === '')
            return this.pathPrefix;
        const cleaned = prefix.replace(/\/+$/, '');
        return this.pathPrefix === '' ? cleaned : `${this.pathPrefix}/${cleaned}`;
    }
    /** 仓库内路径 → 逻辑 key；不在对象根下返回 undefined。 */
    toLogicalKey(repoPath) {
        if (this.pathPrefix === '')
            return repoPath;
        const prefix = `${this.pathPrefix}/`;
        if (!repoPath.startsWith(prefix))
            return undefined;
        const rest = repoPath.slice(prefix.length);
        return rest === '' ? undefined : rest;
    }
    /** 认证头。 */
    authHeaders() {
        if (this.token === undefined)
            return { Accept: 'application/vnd.github+json' };
        return {
            Authorization: `Bearer ${this.token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
        };
    }
}
/** 安全解析 JSON（失败返回 undefined）。 */
function decodeJson(bytes) {
    try {
        return JSON.parse(new TextDecoder('utf-8').decode(bytes));
    }
    catch {
        return undefined;
    }
}
/** 从写入响应里取新 blob sha。 */
function parseWriteSha(parsed) {
    if (typeof parsed !== 'object' || parsed === null)
        return undefined;
    const content = parsed.content;
    if (typeof content !== 'object' || content === null)
        return undefined;
    const sha = content.sha;
    return typeof sha === 'string' && sha !== '' ? sha : undefined;
}
/** 对象不存在。 */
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
/** fromBase64 未被本文件使用（写入走 content 字段，读走 raw media type）。 */
void fromBase64;
//# sourceMappingURL=github-rest-provider.js.map