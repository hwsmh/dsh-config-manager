export class MigrationError extends Error {
    code;
    detail;
    constructor(code, message, detail = '') {
        super(message);
        this.name = 'MigrationError';
        this.code = code;
        this.detail = detail;
    }
}
/* ── 迁移产物（v2 交接文档）────────────────────────────────────────────── */
export const MIGRATED_STATE_SCHEMA = 'dcm-sync-migrated-state';
export const MIGRATED_STATE_VERSION = 1;
//# sourceMappingURL=types.js.map