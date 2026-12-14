import type { AuditFs } from '../core/coverage-audit.ts';
/** 造一个以 `homeDir` 为根的只读 `AuditFs`（每次请求一个，不持有状态）。 */
export declare function createHostAuditFs(homeDir: string): AuditFs;
