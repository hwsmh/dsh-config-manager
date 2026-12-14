/**
 * m-autosync：自动同步配置持久化（sync-autosync.json）。
 *
 * 与 sync-config.json 并列独立文件：语义清楚、schema 演进独立。
 * schemaVersion:2 —— 按同步通道拆分（git / webdav 各自独立的自动同步配置与运行状态）：
 * ```
 * { "schemaVersion": 2,
 *   "channels": {
 *     "git":    { enabled, interval, startupMinIntervalMs, consecutiveFailures, lastRunAt, ... },
 *     "webdav": { ... } } }
 * ```
 * v1（顶层单通道）→ 读取时归一为 v2 的 git 通道（webdav 回退缺省）。
 *
 * 原子写（临时文件 + rename），损坏/不支持 schema 回退缺省（enabled=false,
 * interval='30m', startupMinIntervalMs=5*60*1000）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { channelMap } from './sync-config.js';
import { normalizeAutoApplySections } from './auto-apply-sections.js';
import { parseJsonSafe, stringifyJsonSafe } from '../utils/json.js';
import { atomicWriteFile } from '../utils/atomic-write.js';
import { DEFAULT_AUTOSYNC_AUTO_APPLY_TIER, DEFAULT_AUTOSYNC_CONFLICT_POLICY, DEFAULT_AUTOSYNC_REALTIME, DEFAULT_AUTOSYNC_REMOTE_CHECK_MS, MIN_AUTOSYNC_REMOTE_CHECK_MS, MAX_AUTOSYNC_REMOTE_CHECK_MS, clampRemoteCheckMs, } from '../utils/shared-constants.js';
export { DEFAULT_AUTOSYNC_AUTO_APPLY_TIER, DEFAULT_AUTOSYNC_CONFLICT_POLICY, DEFAULT_AUTOSYNC_REALTIME, DEFAULT_AUTOSYNC_REMOTE_CHECK_MS, MIN_AUTOSYNC_REMOTE_CHECK_MS, MAX_AUTOSYNC_REMOTE_CHECK_MS, clampRemoteCheckMs, };
export const AUTOSYNC_CONFIG_FILE = 'sync-autosync.json';
export const AUTOSYNC_CONFIG_SCHEMA_VERSION = 2;
/** 缺省间隔 */
export const DEFAULT_AUTOSYNC_INTERVAL = '30m';
/** 缺省启动触发最小间隔阈值（5 分钟，防频繁重启反复同步） */
export const DEFAULT_STARTUP_MIN_INTERVAL_MS = 5 * 60 * 1000;
/** 缺省配置（首次无文件 / 损坏 / 不支持 schema 时回退） */
export function defaultAutosyncConfig() {
    return {
        enabled: false,
        interval: DEFAULT_AUTOSYNC_INTERVAL,
        startupMinIntervalMs: DEFAULT_STARTUP_MIN_INTERVAL_MS,
        consecutiveFailures: 0,
        realtime: DEFAULT_AUTOSYNC_REALTIME,
        remoteCheckMs: DEFAULT_AUTOSYNC_REMOTE_CHECK_MS,
        autoApplyTier: DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
        conflictPolicy: DEFAULT_AUTOSYNC_CONFLICT_POLICY,
    };
}
/** 从 v1 顶层字段（缺 schemaVersion 或 schemaVersion=1）解析单通道配置；非法字段回退缺省。 */
function parseV1Channel(obj) {
    const cfg = defaultAutosyncConfig();
    if (typeof obj['enabled'] === 'boolean')
        cfg.enabled = obj['enabled'];
    if (isAutosyncInterval(obj['interval']))
        cfg.interval = obj['interval'];
    if (typeof obj['startupMinIntervalMs'] === 'number' && Number.isFinite(obj['startupMinIntervalMs']) && obj['startupMinIntervalMs'] > 0) {
        cfg.startupMinIntervalMs = obj['startupMinIntervalMs'];
    }
    if (typeof obj['consecutiveFailures'] === 'number' && Number.isFinite(obj['consecutiveFailures']) && obj['consecutiveFailures'] >= 0) {
        cfg.consecutiveFailures = obj['consecutiveFailures'];
    }
    // 真·自动同步的三个新字段：缺失（旧文件）→ 缺省值，等于升级后立刻自动生效（用户已拍板）
    if (typeof obj['realtime'] === 'boolean')
        cfg.realtime = obj['realtime'];
    if (typeof obj['remoteCheckMs'] === 'number')
        cfg.remoteCheckMs = clampRemoteCheckMs(obj['remoteCheckMs']);
    if (obj['autoApplyTier'] === 'low' || obj['autoApplyTier'] === 'medium')
        cfg.autoApplyTier = obj['autoApplyTier'];
    // 白名单分两种「没有」：键**不存在** = 用户没表过态（保持 undefined ⇒ 按 autoApplyTier 跑，旧配置兼容）；
    // 键**存在**但形状非法（字符串 / null / 对象 / 数字）= 用户表过态而写坏了 ⇒ fail-closed 成 `[]`
    // （一个都不自动），绝不退回 autoApplyTier —— 否则「本想收紧」的手写配置会被反过来放宽成缺省 medium。
    if ('autoApplySections' in obj) {
        cfg.autoApplySections = normalizeAutoApplySections(obj['autoApplySections']) ?? [];
    }
    // 回滚开关：非法值丢弃（缺字段 → undefined ⇒ 消费侧按 true 处理，既有行为不变）
    if (typeof obj['rollbackOnError'] === 'boolean')
        cfg.rollbackOnError = obj['rollbackOnError'];
    if (obj['conflictPolicy'] === 'ask' || obj['conflictPolicy'] === 'local') {
        cfg.conflictPolicy = obj['conflictPolicy'];
    }
    if (typeof obj['lastRunAt'] === 'string' && obj['lastRunAt'] !== '')
        cfg.lastRunAt = obj['lastRunAt'];
    if (obj['lastCheckStatus'] === 'upToDate'
        || obj['lastCheckStatus'] === 'success'
        || obj['lastCheckStatus'] === 'skipped'
        || obj['lastCheckStatus'] === 'failed'
        || obj['lastCheckStatus'] === 'partial') {
        cfg.lastCheckStatus = obj['lastCheckStatus'];
    }
    if (typeof obj['lastSyncAt'] === 'string' && obj['lastSyncAt'] !== '')
        cfg.lastSyncAt = obj['lastSyncAt'];
    if (typeof obj['lastSuccessAt'] === 'string' && obj['lastSuccessAt'] !== '')
        cfg.lastSuccessAt = obj['lastSuccessAt'];
    if (typeof obj['lastRunStatus'] === 'string' && (obj['lastRunStatus'] === 'success' || obj['lastRunStatus'] === 'skipped' || obj['lastRunStatus'] === 'failed' || obj['lastRunStatus'] === 'partial')) {
        cfg.lastRunStatus = obj['lastRunStatus'];
    }
    if (typeof obj['lastRunMessage'] === 'string')
        cfg.lastRunMessage = obj['lastRunMessage'];
    // issue #79：状态行的结构化跳过原因（旧文件没有这两个字段 → undefined，行为不变）
    if (typeof obj['lastRunSkipReason'] === 'string' && obj['lastRunSkipReason'] !== '') {
        cfg.lastRunSkipReason = obj['lastRunSkipReason'];
    }
    if (typeof obj['lastRunSkipCount'] === 'number' && Number.isFinite(obj['lastRunSkipCount']) && obj['lastRunSkipCount'] >= 0) {
        cfg.lastRunSkipCount = obj['lastRunSkipCount'];
    }
    if (typeof obj['lastRunHistoryId'] === 'string')
        cfg.lastRunHistoryId = obj['lastRunHistoryId'];
    if (typeof obj['lastRunNextRetryAt'] === 'string' && obj['lastRunNextRetryAt'] !== '') {
        cfg.lastRunNextRetryAt = obj['lastRunNextRetryAt'];
    }
    return cfg;
}
/** 从 v2 channels 命名空间解析单通道配置；缺失/非法 → 缺省。 */
function parseV2Channel(ns) {
    if (ns === null || typeof ns !== 'object' || Array.isArray(ns))
        return defaultAutosyncConfig();
    return parseV1Channel(ns);
}
/** 读取全部通道的自动同步配置（v2 文件；v1 迁移为 git；webdav 缺省）。 */
export async function readAllAutosyncConfigs(dir) {
    const file = path.join(dir, AUTOSYNC_CONFIG_FILE);
    let raw;
    try {
        raw = await fs.readFile(file, 'utf8');
    }
    catch {
        return channelMap(() => defaultAutosyncConfig());
    }
    let parsed;
    try {
        parsed = parseJsonSafe(raw);
    }
    catch {
        return channelMap(() => defaultAutosyncConfig());
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return channelMap(() => defaultAutosyncConfig());
    }
    const obj = parsed;
    // schemaVersion：缺省视为 v1；非缺省但 != 2 → 回退缺省
    const ver = typeof obj['schemaVersion'] === 'number' ? obj['schemaVersion'] : 1;
    if (ver !== 1 && ver !== AUTOSYNC_CONFIG_SCHEMA_VERSION) {
        return channelMap(() => defaultAutosyncConfig());
    }
    if (ver === 1) {
        // v1 迁移：顶层字段 → git 通道（webdav 缺省；首次按 v2 写回时持久化）
        return channelMap((ch) => (ch === 'git' ? parseV1Channel(obj) : defaultAutosyncConfig()));
    }
    const channels = obj['channels'];
    const ch = channels !== null && typeof channels === 'object' && !Array.isArray(channels)
        ? channels
        : {};
    return channelMap((channel) => parseV2Channel(ch[channel]));
}
/** 读取指定通道的自动同步配置；文件不存在 / 损坏 / 不支持 schema → 缺省值（不抛错）。 */
export async function readAutosyncConfig(dir, channel) {
    const all = await readAllAutosyncConfigs(dir);
    return all[channel];
}
/** 写入指定通道的自动同步配置（原子写：临时文件 + rename；保留另一通道；自动创建目录）。 */
export async function writeAutosyncConfig(dir, channel, cfg) {
    await fs.mkdir(dir, { recursive: true });
    const existing = await readAllAutosyncConfigs(dir);
    const channels = channelMap((ch) => (ch === channel ? cfg : existing[ch]));
    const payload = {
        schemaVersion: AUTOSYNC_CONFIG_SCHEMA_VERSION,
        channels: channelMap((ch) => toChannelPayload(channels[ch])),
    };
    const target = path.join(dir, AUTOSYNC_CONFIG_FILE);
    const data = stringifyJsonSafe(payload, { space: 2 });
    await atomicWriteFile(target, data, { mode: 0o600 });
}
/**
 * 可展示的「本轮失败原因」（issue #105）。
 *
 * 判据：**本轮是「失败轮」** —— `lastRunStatus === 'failed'`，或 `lastRunStatus === 'partial'` 且
 * `consecutiveFailures > 0`（两者同权，理由见下），才允许把 lastRunMessage 当成错误文案回传。
 * 此前状态路由无条件回传 lastRunMessage，而 POST /sync/autosync 又会把读到的旧配置原样
 * 写回 —— 于是「十天前那次失败的错误原文」会被一次纯粹改间隔的保存坐实，卡片上继续挂着
 * 早已不成立的错误，用户据此去查一个不存在的故障（真机现场：认证已修好，界面仍报认证失败）。
 *
 * 返回 undefined = 界面不得渲染任何 lastRunMessage 单元格。
 *
 * **partial 属本轮结论，不属陈旧文案，故与 failed 同权**：调度器把「有分区没落地」记成 partial
 * 并把连续失败 +1，失败原因就在 lastRunMessage 里。判据若仍只认 'failed'，关掉 rollbackOnError
 * 的用户会看到「部分落地」却拿不到任何原因 —— 失败信息被自己的状态机藏起来，重试也永远找不到
 * 该修什么。consecutiveFailures === 0 的 partial 是「等外部变化」的正常轮次，维持现状不打扰。
 */
export function lastRunFailureMessage(cfg) {
    // 「失败轮」= failed，或「partial 且本轮已记账为失败」（计数为 0 的 partial 不是失败轮）
    const failedRound = cfg.lastRunStatus === 'failed'
        || (cfg.lastRunStatus === 'partial' && cfg.consecutiveFailures > 0);
    if (!failedRound)
        return undefined;
    const message = cfg.lastRunMessage;
    return message === undefined || message === '' ? undefined : message;
}
/**
 * 清空「上一轮运行结果」三字段（issue #105：配置变更 ≠ 一轮运行结果）。
 *
 * POST /sync/autosync 是**配置**写入而不是运行，写完必须把上一轮的结论清掉，否则旧结论
 * 会被当成当前结论继续展示。保留 lastRunAt/lastRunStatus 与连续失败计数：它们描述的是
 * 「上一次真的跑过什么」，不会因为改了间隔就变成假话。
 */
export function clearLastRunResult(cfg) {
    const next = { ...cfg };
    delete next.lastRunMessage;
    delete next.lastRunSkipReason;
    delete next.lastRunSkipCount;
    delete next.lastRunNextRetryAt;
    return next;
}
/**
 * 勾选「自动同步」后是否该立刻跑一轮（issue #105 建议 4）。
 *
 * 三种情况返回 false：
 *  - 本来就已经开着：这次 POST 只是改间隔 / 调阈值，不是「打开」动作；
 *  - 打开后仍在 startupMinIntervalMs 冷却窗口内：刚跑过，别连点把通道打爆；
 *  - 这次是把开关关掉：关掉当然不跑。
 * `lastRunAt` 缺失或读不出（NaN）→ 当作「很久没跑过」，该跑。
 *
 * 判据与 `autosync-scheduler.ts` 的 `shouldTriggerStartupRun` 一致；这里不能直接 import 它
 * —— 调度器依赖本模块，反向引用会成环。
 */
export function shouldRunOnEnable(prev, next, nowMs = Date.now()) {
    if (!next.enabled || prev.enabled)
        return false;
    const lastRunAt = next.lastRunAt;
    if (lastRunAt === undefined || lastRunAt === '')
        return true;
    const lastMs = Date.parse(lastRunAt);
    if (Number.isNaN(lastMs))
        return true;
    return nowMs - lastMs >= next.startupMinIntervalMs;
}
/** AutosyncConfig → 文件载荷（可选运行字段仅在非空时写入，保持文件干净）。 */
function toChannelPayload(cfg) {
    const payload = {
        enabled: cfg.enabled,
        interval: cfg.interval,
        startupMinIntervalMs: cfg.startupMinIntervalMs,
        consecutiveFailures: cfg.consecutiveFailures,
        realtime: cfg.realtime ?? DEFAULT_AUTOSYNC_REALTIME,
        remoteCheckMs: clampRemoteCheckMs(cfg.remoteCheckMs ?? DEFAULT_AUTOSYNC_REMOTE_CHECK_MS),
        autoApplyTier: cfg.autoApplyTier ?? DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
        // 白名单只有「用户表态过」才落盘：undefined 写不出 JSON（写 null 会把语义变成「清空」）
        ...(cfg.autoApplySections !== undefined ? { autoApplySections: cfg.autoApplySections } : {}),
        // 回滚开关缺省值是 true（既有行为），所以恒落盘，读回来不必再猜
        rollbackOnError: cfg.rollbackOnError ?? true,
        conflictPolicy: cfg.conflictPolicy ?? DEFAULT_AUTOSYNC_CONFLICT_POLICY,
    };
    if (cfg.lastRunAt !== undefined && cfg.lastRunAt !== '')
        payload['lastRunAt'] = cfg.lastRunAt;
    if (cfg.lastCheckStatus !== undefined)
        payload['lastCheckStatus'] = cfg.lastCheckStatus;
    if (cfg.lastSyncAt !== undefined && cfg.lastSyncAt !== '')
        payload['lastSyncAt'] = cfg.lastSyncAt;
    if (cfg.lastSuccessAt !== undefined && cfg.lastSuccessAt !== '')
        payload['lastSuccessAt'] = cfg.lastSuccessAt;
    if (cfg.lastRunStatus !== undefined)
        payload['lastRunStatus'] = cfg.lastRunStatus;
    if (cfg.lastRunMessage !== undefined && cfg.lastRunMessage !== '')
        payload['lastRunMessage'] = cfg.lastRunMessage;
    // 空串/undefined 一律不写 → 本轮成功时，上一轮的跳过码/旧消息在文件里被真正清掉（issue #79）
    if (cfg.lastRunSkipReason !== undefined && cfg.lastRunSkipReason !== '')
        payload['lastRunSkipReason'] = cfg.lastRunSkipReason;
    if (cfg.lastRunSkipCount !== undefined)
        payload['lastRunSkipCount'] = cfg.lastRunSkipCount;
    if (cfg.lastRunHistoryId !== undefined && cfg.lastRunHistoryId !== '')
        payload['lastRunHistoryId'] = cfg.lastRunHistoryId;
    if (cfg.lastRunNextRetryAt !== undefined && cfg.lastRunNextRetryAt !== '')
        payload['lastRunNextRetryAt'] = cfg.lastRunNextRetryAt;
    return payload;
}
function isAutosyncInterval(v) {
    return v === '5m' || v === '15m' || v === '30m' || v === '60m' || v === '6h' || v === '12h' || v === '24h';
}
//# sourceMappingURL=autosync-config.js.map