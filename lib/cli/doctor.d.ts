import { type DataDirDiagnostic } from '../core/plugin-data-registry.ts';
export interface DoctorIssue {
    readonly severity: 'error' | 'warning';
    readonly packageName: string;
    /** `dsh.dataDirs` 中第几条（1-based；无法归因到具体条目时为 0） */
    readonly index: number;
    readonly field: string;
    readonly code: string;
    readonly reason: string;
    readonly fix: string;
}
export interface DoctorReport {
    readonly ok: boolean;
    readonly filesScanned: number;
    readonly validAreas: number;
    readonly issues: readonly DoctorIssue[];
    readonly diagnostics: readonly DataDirDiagnostic[];
}
export interface DoctorRunOptions {
    readonly profile?: string;
    readonly json?: boolean;
    readonly positionals?: readonly string[];
}
export interface DoctorIo {
    log: (line: string) => void;
    error: (line: string) => void;
}
/** 对单个解析后的 package.json 对象做离线声明诊断 */
export declare function inspectDeclaredManifest(packageName: string, manifest: unknown): {
    validAreas: number;
    issues: DoctorIssue[];
};
export declare function runDoctorCommand(options: DoctorRunOptions, io: DoctorIo, env?: Record<string, string | undefined>): Promise<number>;
