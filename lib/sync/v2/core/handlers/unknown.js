import { buildConflictBundle, bytesContent } from './conflict.js';
import { bytesEqual } from './binary.js';
export const UNKNOWN_HANDLER_ID = 'unknown-safe';
/** 最低优先级：链上最后一个兜底。 */
export const UNKNOWN_HANDLER_PRIORITY = 0;
export const UNKNOWN_STRATEGY_IDENTICAL = 'unknown-safe: both sides have the same bytes, adopt as-is';
export const UNKNOWN_CONFLICT_CODE = 'unknown-type';
export function createUnknownHandler() {
    return {
        id: UNKNOWN_HANDLER_ID,
        priority: UNKNOWN_HANDLER_PRIORITY,
        canHandle() {
            // 兜底：永远 claim，靠 priority 排在最后。
            return true;
        },
        async merge(input) {
            const { path, base, local, remote } = input;
            if (local === undefined && remote === undefined)
                return { kind: 'deleted' };
            if (local === undefined || remote === undefined) {
                return {
                    kind: 'conflict',
                    reason: 'delete-vs-modify',
                    detail: buildConflictBundle(path, [
                        {
                            reason: 'delete-vs-modify',
                            code: UNKNOWN_CONFLICT_CODE,
                            path,
                            location: { kind: 'whole-file' },
                            content: bytesContent(base, local, remote),
                        },
                    ]),
                };
            }
            if (bytesEqual(local, remote)) {
                return { kind: 'merged', bytes: local, strategy: UNKNOWN_STRATEGY_IDENTICAL };
            }
            return {
                kind: 'conflict',
                reason: 'both-modified-same-region',
                detail: buildConflictBundle(path, [
                    {
                        reason: 'both-modified-same-region',
                        code: UNKNOWN_CONFLICT_CODE,
                        path,
                        location: { kind: 'whole-file' },
                        content: bytesContent(base, local, remote),
                    },
                ]),
            };
        },
    };
}
//# sourceMappingURL=unknown.js.map