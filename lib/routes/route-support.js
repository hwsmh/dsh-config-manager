/**
 * 路由组共享的纯工具与请求体校验（route support）。
 *
 * 为什么单独一层：这些函数原先定义在 `src/index.ts`（宿主组合根），而
 * `src/routes/*.ts` 的组文件反向 import 组合根取值 —— 形成「入口 → routes → 组文件 → 入口」
 * 的运行时 import 环（13 文件 SCC）。把**不依赖组合根状态**的纯函数下沉到本模块后，
 * 依赖方向变成单向：`index.ts → routes/route-support.ts` 与 `routes/*.ts → route-support.ts`，
 * 组文件不再 import 组合根（`.dependency-cruiser.cjs` 的 `no-circular` 与
 * `dsh-package-placement` 有对应断言）。
 *
 * 新增约定：只放**纯函数 / 常量 / 小型执行器装配**，绝不放需要 ctx/host 装配时序的东西；
 * 本模块不得 import `../index.ts`（否则环又回来了）。
 */
import * as dshCredentials from '@deepseek-ai/dsh-credentials';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import { resolve } from 'node:path';
import * as yaml from 'js-yaml';
import { RouteError, errorMessage, writeJsonError, writeRouteError } from './kit.js';
import { zhMsg } from '../core/messages.js';
import { DshProfileError } from '../profiles/index.js';
import { GitHubApiError } from '../market/github-repos.js';
import { MANIFEST_FILE, parseManifest } from '../schema/manifest.js';
import { collectCredentialRefs } from '../security/credentials-yaml.js';
import { decryptCredentials, SecurityError } from '../security/index.js';
import { redact, redactValue } from '../security/redaction.js';
import { engineMsg } from '../core/engine-locale.js';
import { GIST_PROVIDER, cloudSecretRef, isS3CompatProvider, isWebDavConfig, normalizeGitSubdir, parseSyncChannel, validateCloudChannelInput, validateRepoUrl, validateWebDavUrl } from '../sync/sync-config.js';
import { DEFAULT_AUTOSYNC_AUTO_APPLY_TIER, DEFAULT_AUTOSYNC_CONFLICT_POLICY, DEFAULT_AUTOSYNC_REALTIME, DEFAULT_AUTOSYNC_REMOTE_CHECK_MS, lastRunFailureMessage, readAllAutosyncConfigs, readAutosyncConfig } from '../sync/autosync-config.js';
import { SYNC_CHANNELS } from '../sync/sync-config.js';
import { normalizeSessionsInclude } from '../sync/sync-selection.js';
import { loadSyncState } from '../sync/sync-state.js';
import { isSameOrChild } from '../utils/paths.js';
import { parseZip, BUNDLE_ZIP_LIMITS } from '../utils/zip.js';
/**
 * 同步凭据槽位名与 per-profile 作用域：**唯一声明处已迁到 `src/sync/sync-scope.ts`**
 * （那里也持有 `syncScopeFor` / `adoptLegacySyncScope`）。此文件只 re-export，
 * 保持 `src/index.ts` 与测试既有的 import 面与符号名不变（值不变，只是多了可选档案后缀）。
 */
import { SYNC_CREDENTIAL_REF, SYNC_WEBDAV_CREDENTIAL_REF, } from '../sync/sync-scope.js';
// 这两个名字本文件内也在用（`parseSyncBody` 拼槽位），所以走「本地绑定 + 导出」，
// 而不是 `export … from`：后者不创建本地绑定，`noUnusedLocals` 会把上面的 import 判成没用。
export { SYNC_CREDENTIAL_REF, SYNC_WEBDAV_CREDENTIAL_REF };
export { SYNC_DECRYPT_PASSWORD_REF_PREFIX, SYNC_ENCRYPT_PASSWORD_REF_PREFIX, scopedSyncRef, syncPasswordRef, syncScopeOrDefault, } from '../sync/sync-scope.js';
/* 路由基础设施（loopback 围栏 / writeJson / readJsonBody / queryParam / endpoint / 错误映射）
 * 已收敛到 src/routes/kit.ts —— 全仓只有那一份实现。 */
/**
 * 档案路由的错误响应：engine 的 DshProfileError 带 code（UI 据此映射本地化文案，
 * 不显示裸英文码）；其它异常按 500 处理。
 */
export function writeProfileError(res, error) {
    if (error instanceof DshProfileError) {
        const status = error.code === 'notFound' ? 404 : error.code === 'exists' ? 409 : 400;
        writeJsonError(res, status, error.message, error.code);
        return;
    }
    writeJsonError(res, 500, errorMessage(error));
}
/** Stream a raw request body to a file, enforcing a byte cap. */
export async function writeRequestBodyToFile(req, dest, maxBytes) {
    const sink = createWriteStream(dest);
    let size = 0;
    await new Promise((resolvePromise, reject) => {
        req.on('error', reject);
        sink.on('error', reject);
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > maxBytes) {
                sink.destroy();
                req.destroy();
                reject(new Error(`upload body exceeds ${maxBytes} bytes`));
            }
        });
        req.pipe(sink);
        sink.on('finish', () => resolvePromise());
    });
    return size;
}
/** Safe credential ref converter compatible across DSH 0.1.1 and 0.1.2-alpha.x */
const CREDENTIAL_REF_REGEX = /^[A-Z_][A-Z0-9_]*$/;
export function safeCredentialRef(ref) {
    const fn = dshCredentials.credentialRef;
    if (typeof fn === 'function') {
        return fn(ref);
    }
    if (!CREDENTIAL_REF_REGEX.test(ref)) {
        throw new TypeError(`credential ref "${ref}" must match ${String(CREDENTIAL_REF_REGEX)}`);
    }
    return ref;
}
export const credentialRef = safeCredentialRef;
/** Controlled staging roots guard. */
export function isControlledPath(target, roots) {
    const t = resolve(target);
    return roots.some((root) => isSameOrChild(t, resolve(root)));
}
/**
 * 导出/导入执行超时（ms）。正常导出秒级完成，本上限只兜底「宿主卡死」场景，
 * 让客户端拿到明确错误而不是永远停在进度条。
 *
 * 2026-11 整包上限 256 MiB → 2 GiB 后改为 15 分钟：真机 2 GiB 包导出 67–83 秒、导入
 * 70–92 秒、300 MiB 约 9 秒（见 docs/evidence/sessions-import-export.md），15 分钟留
 * ≈10 倍余量，同时仍是「卡死」的可判定上限。**必须**与客户端
 * `src/client/common/http.ts` 的 `LONG_REQUEST_TIMEOUT_MS` 保持同一值（tests/route-timeout-parity.test.ts 钉住），
 * 否则客户端先弃等、宿主还在写盘（ADV-2 时序）。
 */
export const ROUTE_TIMEOUT_MS = 15 * 60 * 1000;
/**
 * 只读导入（/analyze、/plan）的宿主墙钟。导入**执行**不设宿主超时：它由 runId + /runs/cancel
 * 驱动，加 withTimeout 只会重演 ADV-2 竞态（超时后引擎仍在写盘）。
 */
export function withImportReadTimeout(pending, msg) {
    return withTimeout(pending, ROUTE_TIMEOUT_MS, msg('host.importTimeout', { minutes: Math.round(ROUTE_TIMEOUT_MS / 60_000) }));
}
/**
 * 超时错误的**类型判据**（SYNC-LOCK-05）。
 *
 * 为什么要有这个类：此前 `withTimeout` 只抛一个普通 `Error(message)`，调用方只能拿 message
 * 字符串比对来认超时（`sync-v2.ts` 的 `TIMEOUT_MESSAGES` 白名单）。message 是给人看的文案，
 * 拿它当判据等于用状态标签当数据：改一次文案、或换个没进白名单的调用点，超时就会被误判成
 * 「读不出」（`state-unreadable`），而真相只是「读得慢」——两者的处置完全不同。
 *
 * **类型是判据，message 只是兼容**：`code` 取 `'ETIMEDOUT'`（与 Node 的同名 errno 一致），
 * 这样只认 `code` 的既有逻辑、以及内层 transport 冒上来的同类错误，在外层也能被认成超时。
 */
export class WithTimeoutError extends Error {
    /** 与 Node errno 同名：让「只认 code」的判据也能兜住它。 */
    code = 'ETIMEDOUT';
    constructor(message) {
        super(message);
        this.name = 'WithTimeoutError';
    }
}
/** 带超时的 Promise：超时以明确的 `WithTimeoutError` 拒绝（promise 自身由调用方负责，此处只计时）。 */
export async function withTimeout(promise, ms, message) {
    let timer;
    const timeout = new Promise((_resolve, reject) => {
        // 抛**带类型**的超时错误，不是普通 Error：调用方按类型 / `code` 认超时，
        // `message` 只保留给兼容与日志（既有 message 白名单仍认得它，但不再是唯一判据）。
        timer = setTimeout(() => reject(new WithTimeoutError(message)), ms);
    });
    try {
        return await Promise.race([promise, timeout]);
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
    }
}
/**
 * 等后台任务落地再删临时明文文件（配合 `withTimeout` 使用）。
 *
 * 为什么必须等：超时只放弃等待、后台导出还在跑，它内部的「写 tmp → rename」会在
 * 我们先删之后把文件**重新落回**（实测超时后 3 s 复活一个 304,508 B 的含明文包，
 * 串行超时还会累积到 tmp 保留期）。
 * 为什么要兜底：后台永远挂死时，不能把「超时」变成「永久等待」——`graceMs` 到点照删。
 */
export async function settleThenRemove(pending, filePath, graceMs = 2000) {
    let timer;
    const grace = new Promise((resolve) => {
        timer = setTimeout(resolve, graceMs);
    });
    try {
        await Promise.race([pending.catch(() => undefined), grace]);
    }
    finally {
        if (timer !== undefined)
            clearTimeout(timer);
    }
    await fs.rm(filePath, { force: true }).catch(() => undefined);
}
/** Decrypt an encrypted backup's credentials (in-memory only; undefined when not applicable). */
export async function tryDecryptCredentials(zipPath, password) {
    if (password === undefined || password === '')
        return undefined;
    const raw = await fs.readFile(zipPath);
    // 本插件备份包按 BUNDLE_ZIP_LIMITS 读（2 GiB）；外部来源 ZIP 的默认限额不在这里生效，
    // 因为本函数的唯一用途是解**自己导出的**加密备份（analyze/plan/execute 三处同一入口）。
    const archive = parseZip(raw, BUNDLE_ZIP_LIMITS);
    if (!archive.has(MANIFEST_FILE))
        return undefined;
    let manifest;
    try {
        manifest = parseManifest(archive.readEntryText(MANIFEST_FILE));
    }
    catch {
        return undefined;
    }
    if (!manifest.security.encrypted || manifest.security.encryption === null)
        return undefined;
    if (!archive.has('security/secrets.enc'))
        return undefined;
    const blob = archive.readEntry('security/secrets.enc');
    const plaintext = await decryptCredentials(blob, manifest.security.encryption, password);
    // e2e-F1：**解密成功**（GCM 已认证）之后的「没有可识别 ref」必须回**空 Map**，而不是 undefined ——
    // undefined 是「没有解密 / 不适用」的语义，会被 analyzer 的安全阀判成「未提供密码」而拒绝导入
    // （真机：导出机没有可导出的凭据值 → secrets.enc 明文 0 字节 → yaml.load('') 抛错 → undefined → 400）。
    // 与同步侧 `fromYaml`（src/security/credentials-yaml.ts，其测试断言 fromYaml('').size === 0）同口径。
    let parsed;
    try {
        parsed = plaintext.trim() === '' ? null : yaml.load(plaintext);
    }
    catch {
        parsed = null;
    }
    // 解析口径与同步引擎共用（security/credentials-yaml.ts）：顶层 refs 块（DSH v1 布局）
    // 与预发布扁平布局都认，records 等嵌套结构忽略（issue #39）。
    return collectCredentialRefs(parsed);
}
/** 解密错误 → 用户可读文本：BAD_PASSWORD 只报「密码错误」（不泄内部细节），其余原文 */
export function decryptErrorText(error, msg) {
    if (error instanceof SecurityError && error.code === 'BAD_PASSWORD') {
        return msg('import.encryptedPasswordWrong');
    }
    return error instanceof Error ? error.message : String(error);
}
/** 同步路由可预期的请求级错误（status 缺省 400；引擎/传输失败走 500）。
 * 继承 kit 的 RouteError → 错误→HTTP 映射全仓只有 writeRouteError 一份。 */
export class SyncRouteError extends RouteError {
    /** code：稳定机器码（如 cloud.endpointRequired），由 UI 映射进字典；缺省 = 无码。 */
    constructor(message, status = 400, code) {
        super(message, status, code);
        this.name = 'SyncRouteError';
    }
}
/** 同步路由错误出口：等价于 kit 的统一出口（SyncRouteError 是 RouteError 子类，status 保真）。 */
export function writeSyncRouteError(res, error) {
    writeRouteError(res, error);
}
export function buildRestoreBody(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { ok: false, error: 'invalid JSON body' };
    }
    const record = body;
    const snapshotId = record['snapshotId'];
    if (typeof snapshotId !== 'string' || snapshotId === '') {
        return { ok: false, error: 'snapshotId is required' };
    }
    if (snapshotId === '.' || snapshotId === '..' || snapshotId.includes('/') || snapshotId.includes('\\')) {
        return { ok: false, error: zhMsg('restore.invalidSnapshotId') };
    }
    // 预览-执行一致性（P3）：客户端把预览时拿到的计划指纹带回来；缺省 = 旧客户端，行为不变。
    const planFingerprint = record['planFingerprint'];
    return {
        ok: true,
        value: {
            snapshotId,
            dryRun: record['dryRun'] === true,
            ...(typeof planFingerprint === 'string' && planFingerprint !== '' ? { planFingerprint } : {}),
        },
    };
}
/* ------------------------------------------- snapshots/file-diff（git 风格预览） */
/** 只有这四类动作对应「文件内容变更」，可请求逐行差异。 */
const DIFFABLE_RESTORE_KINDS = ['hostFileRestore', 'fileRestore', 'hostFileRemove', 'fileRemove'];
/**
 * POST /snapshots/file-diff 请求体校验（纯函数）。
 * target / blobPath 只是候选路径：真正的越界拦截在 core 的 homeAbs / blobAbs 护栏
 * （本函数不做路径规范化，避免两处规则漂移）。
 */
export function buildFileDiffBody(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { ok: false, error: 'invalid JSON body' };
    }
    const record = body;
    const snapshotId = record['snapshotId'];
    if (typeof snapshotId !== 'string' || snapshotId === '') {
        return { ok: false, error: 'snapshotId is required' };
    }
    if (snapshotId === '.' || snapshotId === '..' || snapshotId.includes('/') || snapshotId.includes('\\')) {
        return { ok: false, error: zhMsg('restore.invalidSnapshotId') };
    }
    const kind = record['kind'];
    if (typeof kind !== 'string' || !DIFFABLE_RESTORE_KINDS.includes(kind)) {
        return { ok: false, error: 'kind must be one of hostFileRestore/fileRestore/hostFileRemove/fileRemove' };
    }
    const rawTarget = record['target'];
    const rawBlob = record['blobPath'];
    return {
        ok: true,
        value: {
            snapshotId,
            kind: kind,
            target: typeof rawTarget === 'string' && rawTarget !== '' ? rawTarget : undefined,
            blobPath: typeof rawBlob === 'string' && rawBlob !== '' ? rawBlob : undefined,
        },
    };
}
/**
 * 解析「一键上传/我的配置」请求体的 form 字段：仅 { name, description?, categories?, mode? }。
 * name 必填（非空字符串，trim 后取）；description 可选字符串；categories 可选字符串数组；
 * mode 可选 'migrate' | 'share'（F6 分享模式，非法值忽略→缺省 migrate）。非法 → null（调用方返回 400）。
 */
export function parseMeForm(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    const obj = raw;
    const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
    if (name === '')
        return null;
    const form = { name };
    // update 模式的可选显式 id（「更新」按钮预填；upload 时省略）
    const idRaw = obj['id'];
    if (typeof idRaw === 'string' && idRaw.trim() !== '')
        form.id = idRaw.trim();
    const description = obj['description'];
    if (typeof description === 'string' && description.trim() !== '')
        form.description = description.trim();
    const categoriesRaw = obj['categories'];
    if (Array.isArray(categoriesRaw)) {
        const categories = categoriesRaw.filter((c) => typeof c === 'string' && c.trim() !== '');
        if (categories.length > 0)
            form.categories = categories;
    }
    // F6 分享模式：仅接受字面量 'share' / 'migrate'（其余忽略 → 缺省 migrate），随 form 透传 MyRepoService
    if (obj['mode'] === 'share' || obj['mode'] === 'migrate')
        form.mode = obj['mode'];
    return form;
}
/**
 * GitHub 凭据「缺失或失效」判定（issue #29）：`no_token`（credentials 里从未配置 token）与
 * `unauthorized`（401，token 过期/被撤销）对用户都是同一个「未登录」，必须走同一分支——
 * 否则 `no_token` 会落到 500，UI 把「未登录」渲染成「登录状态读取失败」的误导性横幅。
 * 其余分类（network_error / rate_limited / server_error / validation_failed / fork_timeout…）
 * 是真实故障，仍按 500 暴露，绝不伪装成「未登录」。
 */
export function isGitHubAuthMissing(error) {
    return error instanceof GitHubApiError && (error.code === 'unauthorized' || error.code === 'no_token');
}
/**
 * 会话体检的「下一步」建议（**可复制命令**；给应用内修不了的那些损坏类别）。
 *
 * 为什么仍然需要这条出路：应用内修复（T8）只覆盖「重放重复行」这一**能从字节证明**的零损失类；
 * 其余类别（seq 空洞 / 不可解析行 / 容器非法 / 格式超前）必须离线进行（DSH 运行中改写会话会让
 * 它下次启动直接报 corrupt session log）。
 * 界面给不出的动作，就用可复制命令如实交代。
 */
export function sessionHealthNextSteps(rowCount, summary) {
    const commands = [];
    const notes = [];
    const blocking = (summary.bySeverity['blocksStartup'] ?? 0) + (summary.bySeverity['unloadable'] ?? 0);
    if (blocking > 0) {
        commands.push({ command: 'dsh-config-manager sessions repair', reason: 'preview-repair-plan' });
    }
    if (rowCount > 0) {
        // 修复必须在 DSH **停止**时进行（两个同类生态工具同结论；运行中改写会让它下次启动报 corrupt）
        commands.push({ command: 'dsh-config-manager sessions doctor --json', reason: 'offline-inspection' });
    }
    if (summary.deepUnverified > 0)
        notes.push('deep-unverified');
    return { commands, notes };
}
/**
 * 解析 push 请求体的分区选择（sections）——「高级/自定义导出」模式负载。
 * - 缺省 / 非数组 / 空数组 → undefined（= 全部 portable 推荐分区，即「默认/快速导出」模式）；
 * - 元素必须是 knownIds（已知 adapter id）中的非空字符串，非法 → SyncRouteError（不静默吞错）；
 * - 返回去重后的数组（保持原顺序；重复分区不做重复导出）。
 */
export function extractSyncSections(body, knownIds) {
    const raw = body['sections'];
    if (!Array.isArray(raw) || raw.length === 0)
        return undefined;
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        if (typeof item !== 'string' || item === '') {
            throw new SyncRouteError('sections must be an array of non-empty strings');
        }
        if (!knownIds.has(item)) {
            throw new SyncRouteError(`unknown sync section: ${item}`);
        }
        if (!seen.has(item)) {
            seen.add(item);
            out.push(item);
        }
    }
    return out;
}
/**
 * push 请求体的 sessions 选项（历史会话「最新 N 个」上限）。
 *
 * 语义：**只有显式提供该对象**，sessions 才被允许进入同步通道（engine 的 opt-in 判定）；
 * 形状非法（数组 / 标量 / 缺对象）→ undefined = 与其它 deviceSpecific 分区一样跳过并告警。
 * limit 非法（非整数 / 负数）→ 归一化为宿主缺省（5）；超大 → 钳制。
 */
export function extractSyncSessions(body) {
    const raw = body['sessions'];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const rec = raw;
    const limit = rec['limit'];
    const out = typeof limit === 'number' && Number.isInteger(limit) && limit >= 0
        ? { limit: Math.min(limit, 10000) }
        : {};
    // 显式勾选的会话单元（非空时优先于 limit；形状非法一律丢弃，不猜）
    const include = normalizeSessionsInclude(rec['include']);
    if (include.length > 0)
        out.include = include;
    return out;
}
/** 需要人工决策的 PlanItemKind（一键同步 needsReview 判定 + 逐项确认标记）。
 * 注意：'Install'（安装插件）不在此列 —— 同步拉取差异时插件按「自动安装」处理：
 * 默认采纳、不逐项展示、无需手动选择（product requirement）。
 * issue #35：'Warning' 必须**可见**——它承载「本次同步会剔除哪些无法满足的声明」这类
 * 改变配置语义的信息；此前非决策项默认自动采用且不展示，用户只看到「同步成功」。 */
export const REVIEW_KINDS = new Set([
    'Conflict', 'MissingSecret', 'MissingDependency', 'Error', 'PathMapping', 'Warning',
]);
/**
 * issue #35：会**改变工具链行为**的项 —— 只有 pnpm-workspace.yaml 在本次同步中
 * 移除了无法满足的 patchedDependencies 声明时，才带 detail。
 * 这类项此前属「非冲突项 → 自动采用且不展示」，用户即使已知风险也无法否决
 * （issue #35 正是这条自动采用把目标机 pnpm 弄坏的）。
 * 现在：进确认列表、可见、可取消；但**默认仍采用**（我们的 sanitize 结果严格更安全，
 * 默认不采用反而会静默丢掉 allowBuilds / 冷静期配置）。
 * 注意：与客户端 sync-view.ts 的同名判定必须保持一致（两侧刻意重复，避免跨端 import）。
 */
export function isToolchainChangeItem(item) {
    return item.itemId === 'plugins:pnpm-workspace' && item.detail !== undefined && item.detail !== '';
}
/** 出口脱敏：把任意展示值中的敏感字段与密钥形状替换掉，确保冲突预览绝不回传凭据明文。 */
function redactPreviewValue(value) {
    if (typeof value === 'string')
        return redact(value);
    return redactValue(value);
}
/** 把 ImportPlan 投影为逐项可确认的差异项（默认采用 Create/Update/Install；人工项默认不采用）。 */
export function planToConfirmItems(plan) {
    return plan.items.map((item) => {
        const manual = REVIEW_KINDS.has(item.kind);
        let conflict;
        if (item.kind === 'Conflict') {
            const c = item.conflict;
            const preview = item.conflictPreview;
            const local = preview?.local !== undefined ? preview.local : c?.local;
            const remote = preview?.remote !== undefined ? preview.remote : c?.remote;
            const ancestor = preview?.ancestor !== undefined ? preview.ancestor : c?.ancestor;
            const rawDiff = preview?.diff ?? c?.diff
                ?? (local === undefined && remote === undefined && ancestor === undefined && typeof item.detail === 'string' && item.detail.trim() !== ''
                    ? item.detail
                    : undefined);
            conflict = {
                path: c?.path ?? '$',
                kind: c?.kind === 'file' ? 'file' : c?.kind === 'section' ? 'section' : 'key',
                ...(local !== undefined ? { local: redactPreviewValue(local) } : {}),
                ...(remote !== undefined ? { remote: redactPreviewValue(remote) } : {}),
                ...(ancestor !== undefined ? { ancestor: redactPreviewValue(ancestor) } : {}),
                ...(rawDiff !== undefined ? { diff: redact(rawDiff) } : {}),
            };
        }
        return {
            itemId: item.id,
            adapter: item.adapter,
            kind: item.kind,
            description: item.description,
            detail: item.detail,
            severity: item.severity,
            defaultAdopt: !manual,
            adopt: !manual,
            ...(conflict !== undefined ? { conflict } : {}),
            ...(item.target !== undefined ? { target: item.target } : {}),
        };
    });
}
/** autosync interval 类型守卫 */
export function isAutosyncInterval(v) {
    return v === '5m' || v === '15m' || v === '30m' || v === '60m' || v === '6h' || v === '12h' || v === '24h';
}
/**
 * 状态回填用的「未落地分区」（`sync-state.json` 的 `unlandedSections`）。
 *
 * 只读 + 失败即空：status 是高频只读端点，状态文件缺失/损坏绝不能让整张卡片失败；
 * 也刻意不打印 —— 读不到是常态，日志留给调度器。读坏与「没有」在这里同义（都不上徽章）。
 * 判据与调度器默认实现同源：`loadSyncState(...).unlandedSections ?? []`（S2 可抽成公共函数）。
 *
 * issue #178：与轮数是**同一份盘面快照**，所以两件事一起读（`readUnlandedLedger`）——
 * 分两次读会在**两次读之间恰好落一轮**时得到自相矛盾的一对（集合里没有、轮数表里有）。
 */
/**
 * issue #178：各分区**连续未落地轮数**（`sync-state.json` 的 `unlandedRounds`）。
 *
 * **读不到 / 老文件没有这字段 ⇒ `undefined`（未知），绝不回落 `{}`**：面板据此判「基线是否过期」，
 * 回落空表等于把「说不准」报成「新鲜」——正是 #178 要消灭的谎报。同一个文件只读一次，
 * 与 `unlandedSections` 一起取（两件事实必须来自同一份盘面快照，否则交集会自相矛盾）。
 */
async function readUnlandedLedger(dir) {
    try {
        const state = await loadSyncState(dir);
        return { sections: [...(state.unlandedSections ?? [])], rounds: state.unlandedRounds };
    }
    catch {
        return { sections: [], rounds: undefined };
    }
}
/** 自动同步状态响应（GET /sync/autosync 与 POST 回填；读盘计算 elapsedMs）。 */
export async function buildAutosyncStatus(dir, channel) {
    const cfg = await readAutosyncConfig(dir, channel);
    const elapsedMs = cfg.lastRunAt === undefined || cfg.lastRunAt === ''
        ? -1
        : Math.max(0, Date.now() - Date.parse(cfg.lastRunAt));
    // issue #105：只有本轮真的失败才回传错误原文（success/skipped/partial 不得带上一轮的旧错误）
    const failureMessage = lastRunFailureMessage(cfg);
    const unlanded = await readUnlandedLedger(dir);
    return {
        enabled: cfg.enabled,
        interval: cfg.interval,
        // 真·自动同步三件套（缺省值在读取层已补齐，这里回传「生效中的值」）
        realtime: cfg.realtime ?? DEFAULT_AUTOSYNC_REALTIME,
        remoteCheckMs: cfg.remoteCheckMs ?? DEFAULT_AUTOSYNC_REMOTE_CHECK_MS,
        autoApplyTier: cfg.autoApplyTier ?? DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
        conflictPolicy: cfg.conflictPolicy ?? DEFAULT_AUTOSYNC_CONFLICT_POLICY,
        // 自动应用白名单（undefined = 仍按 autoApplyTier 分流）/ 失败回滚开关 / 未落地分区
        autoApplySections: cfg.autoApplySections,
        rollbackOnError: cfg.rollbackOnError ?? true,
        unlandedSections: unlanded.sections,
        // issue #178：连续未落地轮数（缺席 = 未知，面板据此「不出提示」而不是报「新鲜」）
        ...(unlanded.rounds !== undefined ? { unlandedRounds: unlanded.rounds } : {}),
        ...(cfg.lastRunAt !== undefined ? { lastRunAt: cfg.lastRunAt } : {}),
        ...(cfg.lastCheckStatus !== undefined ? { lastCheckStatus: cfg.lastCheckStatus } : {}),
        ...(cfg.lastSyncAt !== undefined ? { lastSyncAt: cfg.lastSyncAt } : {}),
        ...(cfg.lastRunStatus !== undefined ? { lastRunStatus: cfg.lastRunStatus } : {}),
        ...(failureMessage !== undefined ? { lastRunMessage: failureMessage } : {}),
        // issue #79：跳过原因以**码**回传（界面本地化）；不再只留在 info 级日志里
        ...(cfg.lastRunSkipReason !== undefined ? { lastRunSkipReason: cfg.lastRunSkipReason } : {}),
        ...(cfg.lastRunSkipCount !== undefined ? { lastRunSkipCount: cfg.lastRunSkipCount } : {}),
        consecutiveFailures: cfg.consecutiveFailures,
        elapsedMs,
        ...(cfg.lastRunHistoryId !== undefined ? { lastRunHistoryId: cfg.lastRunHistoryId } : {}),
        ...(cfg.lastRunNextRetryAt !== undefined ? { lastRunNextRetryAt: cfg.lastRunNextRetryAt } : {}),
    };
}
/** 全部通道的自动同步状态（status 路由一次返回；UI 按当前 tab 取对应通道）。 */
export async function buildAutosyncStatusByChannel(dir) {
    const all = await readAllAutosyncConfigs(dir);
    // 未落地分区与通道无关（同一份 sync-state.json）→ 整个响应只读一次（清单与轮数同一快照）
    const unlanded = await readUnlandedLedger(dir);
    const build = async (channel) => {
        const cfg = all[channel];
        const elapsedMs = cfg.lastRunAt === undefined || cfg.lastRunAt === ''
            ? -1
            : Math.max(0, Date.now() - Date.parse(cfg.lastRunAt));
        // issue #105：同 buildAutosyncStatus —— 只有本轮失败才带错误原文
        const failureMessage = lastRunFailureMessage(cfg);
        return {
            enabled: cfg.enabled,
            interval: cfg.interval,
            realtime: cfg.realtime ?? DEFAULT_AUTOSYNC_REALTIME,
            remoteCheckMs: cfg.remoteCheckMs ?? DEFAULT_AUTOSYNC_REMOTE_CHECK_MS,
            autoApplyTier: cfg.autoApplyTier ?? DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
            conflictPolicy: cfg.conflictPolicy ?? DEFAULT_AUTOSYNC_CONFLICT_POLICY,
            autoApplySections: cfg.autoApplySections,
            rollbackOnError: cfg.rollbackOnError ?? true,
            unlandedSections: unlanded.sections,
            // issue #178：同 buildAutosyncStatus —— 缺席 = 未知，不造空表
            ...(unlanded.rounds !== undefined ? { unlandedRounds: unlanded.rounds } : {}),
            ...(cfg.lastRunAt !== undefined ? { lastRunAt: cfg.lastRunAt } : {}),
            ...(cfg.lastCheckStatus !== undefined ? { lastCheckStatus: cfg.lastCheckStatus } : {}),
            ...(cfg.lastSyncAt !== undefined ? { lastSyncAt: cfg.lastSyncAt } : {}),
            ...(cfg.lastRunStatus !== undefined ? { lastRunStatus: cfg.lastRunStatus } : {}),
            ...(failureMessage !== undefined ? { lastRunMessage: failureMessage } : {}),
            ...(cfg.lastRunSkipReason !== undefined ? { lastRunSkipReason: cfg.lastRunSkipReason } : {}),
            ...(cfg.lastRunSkipCount !== undefined ? { lastRunSkipCount: cfg.lastRunSkipCount } : {}),
            consecutiveFailures: cfg.consecutiveFailures,
            elapsedMs,
            ...(cfg.lastRunHistoryId !== undefined ? { lastRunHistoryId: cfg.lastRunHistoryId } : {}),
            ...(cfg.lastRunNextRetryAt !== undefined ? { lastRunNextRetryAt: cfg.lastRunNextRetryAt } : {}),
        };
    };
    const out = {};
    // t32/B7：通道集合来自唯一枚举（顺序与逐个 await 语义不变）
    for (const channel of SYNC_CHANNELS)
        out[channel] = await build(channel);
    return out;
}
/* ---------------------------------------------------------- 恢复执行层（已下沉，SYNC-BUSY-05）
 *
 * `RestoreExecutor` / `executeRestorePlan` / `makeRestoreExecutor` 的**实现**在
 * `src/core/restore/exec.ts`：它们是纯执行逻辑、不碰路由状态，而
 * `src/sync/v2/engine/host-restore.ts` 只为它们 import 过路由层（触发 `impl-layers-no-routes`）。
 * 这里只 re-export，保持本文件既有调用方与测试的 import 面不变。
 */
export { executeRestorePlan, makeRestoreExecutor } from '../core/restore/exec.js';
/**
 * 解析同步请求体，按 transport 分支返回归一化的 SyncConfig（可辨识联合，schemaVersion=2）。
 * 请求体形状（flat，M4 契约）：
 * - git:    { transport:'git', repoUrl, subdir?, token? } —— subdir = 仓库内子目录前缀（issue #131）；
 *   token 非空写 SYNC_CREDENTIAL_REF；
 *   git 可执行文件固定使用系统 PATH 中的 git（不再接受自定义 gitBin）。
 * - webdav: { transport:'webdav', url, username?, password? } —— password 非空写 SYNC_WEBDAV_CREDENTIAL_REF。
 * 返回值不含任何 secret（password/token 只进 credentials，永不回传/落同步文件）。
 */
export async function parseSyncBody(body, deps) {
    // per-profile 槽位（缺省 = 历史槽位名；请求体形状与返回值与档案无关）
    const scope = deps.scope;
    const tokenRef = scope === undefined ? SYNC_CREDENTIAL_REF : scope.tokenRef;
    const webdavPasswordRef = scope === undefined ? SYNC_WEBDAV_CREDENTIAL_REF : scope.webdavPasswordRef;
    const rawTransport = body['transport'];
    // 通道值解析：接受通道名（s3/gist）；也接受**具体兼容商**（oss/cos/minio/kodo）直接落到 s3 通道
    const transport = parseSyncChannel(rawTransport) ?? (isS3CompatProvider(rawTransport) ? 's3' : 'git');
    if (transport === 's3')
        return parseCloudS3Body(body, rawTransport, deps);
    if (transport === 'gist')
        return parseCloudGistBody(body, deps);
    if (transport === 'webdav') {
        const url = typeof body['url'] === 'string' ? body['url'].trim() : '';
        if (url === '')
            throw new SyncRouteError('url is required for webdav');
        const urlError = validateWebDavUrl(url);
        if (urlError !== null)
            throw new SyncRouteError(urlError);
        const username = typeof body['username'] === 'string' && body['username'] !== '' ? body['username'] : undefined;
        const password = typeof body['password'] === 'string' && body['password'] !== '' ? body['password'] : undefined;
        if (password !== undefined) {
            try {
                await deps.credentials.set(credentialRef(webdavPasswordRef), password);
            }
            catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                throw new SyncRouteError(engineMsg('host.syncWebdavPasswordWriteFailed', { reason, ref: webdavPasswordRef }));
            }
        }
        return {
            schemaVersion: 2,
            transport: 'webdav',
            webdav: { url, ...(username !== undefined ? { username } : {}) },
        };
    }
    // git 通道（沿用现有逻辑）
    const repoUrl = typeof body['repoUrl'] === 'string' ? body['repoUrl'].trim() : '';
    if (repoUrl === '')
        throw new SyncRouteError('repoUrl is required');
    const urlError = validateRepoUrl(repoUrl);
    if (urlError !== null)
        throw new SyncRouteError(urlError);
    // issue #131：仓库内子目录前缀（可选；空 = 仓库根）。非法值在这里就拒，绝不先落盘再交给 git。
    const subdirCheck = normalizeGitSubdir(syncStr(body['subdir']));
    if (!subdirCheck.ok)
        throw new SyncRouteError(engineMsg('sync.git.subdirInvalid', { subdir: syncStr(body['subdir']) }));
    const token = typeof body['token'] === 'string' && body['token'] !== '' ? body['token'] : undefined;
    if (token !== undefined) {
        try {
            await deps.credentials.set(credentialRef(tokenRef), token);
        }
        catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new SyncRouteError(engineMsg('host.syncTokenWriteFailed', { reason, ref: tokenRef }));
        }
    }
    return {
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl, ...(subdirCheck.value === '' ? {} : { subdir: subdirCheck.value }) },
    };
}
/** 请求体字段 → 去空白字符串（非字符串 = 空）。 */
function syncStr(value) {
    return typeof value === 'string' ? value.trim() : '';
}
/** 云端点密钥槽位按档案映射（无 scope = 历史槽位名，单档案行为逐字不变）。 */
function scopedCloudSecretRef(ref, deps) {
    return deps.scope === undefined ? ref : deps.scope.scopeRef(ref);
}
/** 云端点密钥写入失败 → 可操作错误（**含 ref 名、绝不含密钥值**）。 */
function cloudCredentialWriteError(ref, kind, error) {
    const reason = error instanceof Error ? error.message : String(error);
    return new SyncRouteError(engineMsg('host.syncCredentialWriteFailed', { kind, reason, ref }), 400, 'cloud.credentialsWriteFailed');
}
/**
 * s3 通道请求体 → SyncConfig（provider 必填或由 transport 直接给出）。
 * 非密字段按 validateCloudChannelInput 校验（错误码 = HTTP body.code，由 UI 映射字典）；
 * 密钥**只写**进 DSH credentials 的 cloudSecretRef(provider) 槽位，绝不进返回值 / 文件 / 日志。
 */
async function parseCloudS3Body(body, rawTransport, deps) {
    const provider = isS3CompatProvider(body['provider'])
        ? body['provider']
        : (isS3CompatProvider(rawTransport) ? rawTransport : null);
    if (provider === null) {
        throw new SyncRouteError('provider is required for s3 (s3/oss/cos/minio/kodo)', 400, 'cloud.providerUnknown');
    }
    const endpoint = syncStr(body['endpoint']).replace(/\/+$/, '');
    const region = syncStr(body['region']);
    const bucket = syncStr(body['bucket']);
    const accessKeyId = syncStr(body['accessKeyId']);
    const prefix = syncStr(body['prefix']);
    const pathStyle = typeof body['pathStyle'] === 'boolean' ? body['pathStyle'] : undefined;
    const dialectId = body['dialectId'] === 'aws4' || body['dialectId'] === 'oss4' ? body['dialectId'] : undefined;
    const issue = validateCloudChannelInput(provider, {
        endpoint,
        region,
        bucket,
        accessKeyId,
        ...(prefix === '' ? {} : { prefix }),
        ...(pathStyle === undefined ? {} : { pathStyle }),
        ...(dialectId === undefined ? {} : { dialectId }),
    });
    if (issue !== null)
        throw new SyncRouteError(issue, 400, issue);
    const secret = typeof body['secret'] === 'string' && body['secret'] !== '' ? body['secret'] : undefined;
    if (secret !== undefined) {
        const ref = scopedCloudSecretRef(cloudSecretRef(provider), deps);
        try {
            await deps.credentials.set(credentialRef(ref), secret);
        }
        catch (error) {
            throw cloudCredentialWriteError(ref, engineMsg('host.syncKindS3Secret'), error);
        }
    }
    return {
        schemaVersion: 2,
        transport: 's3',
        s3: {
            provider,
            endpoint,
            region,
            bucket,
            accessKeyId,
            ...(prefix === '' ? {} : { prefix }),
            ...(pathStyle === undefined ? {} : { pathStyle }),
            ...(dialectId === undefined ? {} : { dialectId }),
        },
    };
}
/**
 * gist 通道请求体 → SyncConfig。token 只写进 cloudSecretRef('gist') 槽位
 * （请求体字段名 token 或 secret 都接受；值绝不进返回值 / 文件 / 日志）。
 */
async function parseCloudGistBody(body, deps) {
    const gistId = syncStr(body['gistId']);
    const apiBaseUrl = syncStr(body['apiBaseUrl']);
    const filePrefix = syncStr(body['filePrefix']);
    const issue = validateCloudChannelInput(GIST_PROVIDER, {
        gistId,
        ...(apiBaseUrl === '' ? {} : { apiBaseUrl }),
        ...(filePrefix === '' ? {} : { filePrefix }),
    });
    if (issue !== null)
        throw new SyncRouteError(issue, 400, issue);
    const token = typeof body['token'] === 'string' && body['token'] !== ''
        ? body['token']
        : (typeof body['secret'] === 'string' && body['secret'] !== '' ? body['secret'] : undefined);
    if (token !== undefined) {
        const ref = scopedCloudSecretRef(cloudSecretRef(GIST_PROVIDER), deps);
        try {
            await deps.credentials.set(credentialRef(ref), token);
        }
        catch (error) {
            throw cloudCredentialWriteError(ref, 'Gist token', error);
        }
    }
    return {
        schemaVersion: 2,
        transport: 'gist',
        gist: {
            gistId,
            ...(apiBaseUrl === '' ? {} : { apiBaseUrl }),
            ...(filePrefix === '' ? {} : { filePrefix }),
        },
    };
}
/** 由 SyncConfig 合成 WebDAV 通道 baseUrl（webdav.url，尾部规范化带 '/'；git 通道返回 ''）。 */
export function webdavBaseUrl(cfg) {
    if (!isWebDavConfig(cfg))
        return '';
    return cfg.webdav.url.replace(/\/+$/, '') + '/';
}
/**
 * 补全 webdav 配置缺失的 username（从持久化配置回填；纯函数，不修改入参）。
 * 语义与 password 一致：请求未带 username（表单留空/挂载自动加载）→ 沿用已保存的值；
 * 请求显式带 username → 原样保留（用户新输入优先）。非 webdav / 无持久化 → 原样返回。
 */
export function mergePersistedWebDavUsername(cfg, persisted) {
    if (!isWebDavConfig(cfg) || (cfg.webdav.username !== undefined && cfg.webdav.username !== ''))
        return cfg;
    if (persisted !== null && isWebDavConfig(persisted)
        && typeof persisted.webdav.username === 'string' && persisted.webdav.username !== '') {
        return { ...cfg, webdav: { ...cfg.webdav, username: persisted.webdav.username } };
    }
    return cfg;
}
//# sourceMappingURL=route-support.js.map