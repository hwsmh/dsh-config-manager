export const DEFAULT_AUTOSYNC_CONFIG = {
    enabled: true,
    paused: false,
    debounceMs: 2_000,
    minIntervalMs: 15_000,
    timerIntervalMs: 300_000,
};
export function createAutosyncController(initial = DEFAULT_AUTOSYNC_CONFIG, deps = {}) {
    const now = deps.now ?? (() => Date.now());
    let config = { ...initial };
    let running = false;
    let lastRunAt = null;
    let lastRunSource = null;
    let pendingAt = null;
    let pendingSource = null;
    let startupConsumed = false;
    let nextTimerAt = config.timerIntervalMs > 0 ? now() + config.timerIntervalMs : null;
    /**
     * 排定一次触发。
     * `at` 是「理论上最早可以跑的时间」，真正时间还要抬高到 `lastRunAt + minIntervalMs`；
     * 抬高后如果已经过去，就直接判定为 `run`。
     */
    function schedule(source, at, t, reason) {
        const floor = lastRunAt === null ? at : lastRunAt + config.minIntervalMs;
        const target = Math.max(at, floor);
        if (target <= t) {
            pendingAt = null;
            pendingSource = null;
            return { action: 'run', source, reason };
        }
        pendingAt = target;
        pendingSource = source;
        return {
            action: 'defer',
            source,
            reason: `${reason} (min-interval ${config.minIntervalMs}ms, deferred to ${new Date(target).toISOString()})`,
            runAt: target,
        };
    }
    function guardAuto(source) {
        if (!config.enabled)
            return { action: 'drop', source, reason: 'autosync disabled' };
        if (config.paused)
            return { action: 'drop', source, reason: 'autosync paused (unresolved conflict or manual pause)' };
        return null;
    }
    function notify(source) {
        const t = now();
        if (source === 'manual') {
            if (running) {
                pendingAt = t;
                pendingSource = source;
                return { action: 'defer', source, reason: 'manual: run in progress, queued', runAt: t };
            }
            return { action: 'run', source, reason: 'manual: explicit trigger bypasses enable/pause/debounce/min-interval' };
        }
        const blocked = guardAuto(source);
        if (blocked !== null)
            return blocked;
        if (source === 'startup') {
            if (startupConsumed)
                return { action: 'drop', source, reason: 'startup: already consumed in this process' };
            startupConsumed = true;
            if (running) {
                pendingAt = t;
                pendingSource = source;
                return { action: 'defer', source, reason: 'startup: run in progress, queued', runAt: t };
            }
            return { action: 'run', source, reason: 'startup: triggered once on startup' };
        }
        if (running) {
            if (pendingAt === null || t < pendingAt) {
                pendingAt = t;
                pendingSource = source;
            }
            return { action: 'defer', source, reason: 'run in progress, merged into next', runAt: pendingAt };
        }
        if (source === 'local-change' || source === 'remote-change') {
            return schedule(source, t + config.debounceMs, t, `${source}: debounce ${config.debounceMs}ms`);
        }
        return schedule(source, t, t, `${source}: catch-up run`);
    }
    function tick() {
        const t = now();
        if (pendingAt !== null && pendingSource !== null && pendingAt <= t) {
            const source = pendingSource;
            if (running) {
                return { action: 'defer', source, reason: 'queued trigger due, but run in progress', runAt: t };
            }
            if (source !== 'manual') {
                const blocked = guardAuto(source);
                if (blocked !== null) {
                    pendingAt = null;
                    pendingSource = null;
                    return blocked;
                }
            }
            pendingAt = null;
            pendingSource = null;
            return { action: 'run', source, reason: 'tick: queued trigger executed' };
        }
        // 已有排定中的触发（防抖窗口内）：不再判定时轮次，避免同一时刻出现两个 run。
        if (pendingAt !== null) {
            return {
                action: 'drop',
                source: pendingSource ?? 'timer',
                reason: 'scheduled trigger pending, waiting for it',
            };
        }
        const blocked = guardAuto('timer');
        if (blocked !== null)
            return blocked;
        if (config.timerIntervalMs <= 0) {
            nextTimerAt = null;
            return { action: 'drop', source: 'timer', reason: 'timer disabled' };
        }
        if (nextTimerAt === null) {
            nextTimerAt = t + config.timerIntervalMs;
            return { action: 'drop', source: 'timer', reason: 'next timer scheduled' };
        }
        if (t < nextTimerAt) {
            return { action: 'drop', source: 'timer', reason: 'next timer not due' };
        }
        nextTimerAt = t + config.timerIntervalMs;
        if (running) {
            return { action: 'defer', source: 'timer', reason: 'timer due, but run in progress', runAt: t };
        }
        const floor = lastRunAt === null ? t : lastRunAt + config.minIntervalMs;
        if (floor > t) {
            pendingAt = floor;
            pendingSource = 'timer';
            return { action: 'defer', source: 'timer', reason: 'timer due but min-interval not satisfied', runAt: floor };
        }
        return { action: 'run', source: 'timer', reason: 'timer: periodic round due' };
    }
    function beginRun(source) {
        running = true;
        lastRunAt = now();
        lastRunSource = source;
    }
    function endRun() {
        running = false;
        nextTimerAt = config.timerIntervalMs > 0 ? now() + config.timerIntervalMs : null;
    }
    function snapshot() {
        return { running, lastRunAt, lastRunSource, pendingAt, pendingSource, startupConsumed };
    }
    function setConfig(patch) {
        const previousTimer = config.timerIntervalMs;
        const next = { ...config };
        if (patch.enabled !== undefined)
            next.enabled = patch.enabled;
        if (patch.paused !== undefined)
            next.paused = patch.paused;
        if (patch.debounceMs !== undefined)
            next.debounceMs = patch.debounceMs;
        if (patch.minIntervalMs !== undefined)
            next.minIntervalMs = patch.minIntervalMs;
        if (patch.timerIntervalMs !== undefined)
            next.timerIntervalMs = patch.timerIntervalMs;
        config = next;
        if (config.timerIntervalMs !== previousTimer) {
            nextTimerAt = config.timerIntervalMs > 0 ? now() + config.timerIntervalMs : null;
        }
    }
    return { notify, tick, beginRun, endRun, snapshot, setConfig };
}
//# sourceMappingURL=autosync.js.map