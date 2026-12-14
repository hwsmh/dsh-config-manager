/** 活跃设备窗口：默认 30 天。 */
export const DEFAULT_PEER_ACTIVE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** 已知跨版本能力下限。 */
export const MIN_VERSION_PLUGIN_DATA_AT_HOME = '0.14.0';
export const MIN_VERSION_GIT_LATEST_VIEW = '0.9.0';
/** 解析三段式 semver（忽略前导 `v` 与预发布后缀）；解析失败返回 null。 */
export function parseSemverTuple(raw) {
    if (typeof raw !== 'string')
        return null;
    const cleaned = raw.trim().replace(/^v/i, '');
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(cleaned);
    if (match === null)
        return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}
/** 比较两个 semver：a < b 返 -1，a === b 返 0，a > b 返 1；任一非法返 null。 */
export function compareSemver(a, b) {
    const ta = parseSemverTuple(a);
    const tb = parseSemverTuple(b);
    if (ta === null || tb === null)
        return null;
    for (let i = 0; i < 3; i += 1) {
        if (ta[i] < tb[i])
            return -1;
        if (ta[i] > tb[i])
            return 1;
    }
    return 0;
}
/** 扫描活跃对端设备，列出存在跨版本兼容性风险的旧设备。 */
export function detectLegacyPeers(peers, options = {}) {
    const nowMs = options.nowMs ?? Date.now();
    const windowMs = options.activeWindowMs ?? DEFAULT_PEER_ACTIVE_WINDOW_MS;
    const warnings = [];
    for (const peer of peers) {
        if (options.currentDeviceId !== undefined && peer.deviceId === options.currentDeviceId) {
            continue;
        }
        const seenMs = Date.parse(peer.lastSeenAt);
        if (!Number.isFinite(seenMs) || nowMs - seenMs > windowMs) {
            continue;
        }
        const issues = [];
        if (peer.engine === 'v1') {
            issues.push('legacy-engine-v1');
        }
        const cmpPluginData = compareSemver(peer.pluginVersion, MIN_VERSION_PLUGIN_DATA_AT_HOME);
        if (cmpPluginData !== null && cmpPluginData < 0) {
            issues.push('unsupported-plugin-data-v2');
        }
        const cmpLatest = compareSemver(peer.pluginVersion, MIN_VERSION_GIT_LATEST_VIEW);
        if (cmpLatest !== null && cmpLatest < 0) {
            issues.push('unsupported-git-latest');
        }
        if (issues.length > 0) {
            warnings.push({
                deviceId: peer.deviceId,
                deviceName: peer.deviceName ?? peer.deviceId,
                pluginVersion: peer.pluginVersion ?? null,
                engine: peer.engine ?? null,
                issues,
            });
        }
    }
    return warnings;
}
/**
 * 兼容模式分区过滤器：当远端存在活跃旧版设备时，显式跳过不兼容分区并记录受影响设备名，
 * 绝不静默丢弃。
 */
export function filterSectionsForCompatMode(sections, legacyPeers) {
    const pluginDataPeers = legacyPeers
        .filter((p) => p.issues.includes('unsupported-plugin-data-v2'))
        .map((p) => p.deviceName);
    const allowed = [];
    const skipped = [];
    for (const section of sections) {
        if ((section === 'pluginData' || section === 'pluginAssets') && pluginDataPeers.length > 0) {
            skipped.push({
                section,
                reason: 'unsupported-plugin-data-v2',
                affectedDevices: pluginDataPeers,
            });
            continue;
        }
        allowed.push(section);
    }
    return { allowed, skipped };
}
//# sourceMappingURL=device-compat.js.map