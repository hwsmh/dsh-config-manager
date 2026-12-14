/** 报告里 home 的占位（计划 §3q.2：CLI `--json` 缺省只给占位，`--absolute` 才给绝对路径） */
export declare const DSH_HOME_PLACEHOLDER = "<dsh-home>";
/** `--deep` 读内容的上限（体检自己的预算在 `AUDIT_LIMITS`，这一档是**额外**的读字节预算） */
export declare const DEEP_LIMITS: {
    /** 最多算多少个文件的摘要 */
    readonly maxFiles: 20000;
    /** 最多读多少字节（按报告里的 sizeBytes 预扣，读之前就停） */
    readonly maxBytes: number;
    /** 读内容的墙钟上限 */
    readonly maxMs: 60000;
};
/** 摘要侧车（`<out>.hashes.json`）：报告 schema 装不下 hash，这是唯一落盘位置 */
export interface AuditHashSidecar {
    kind: 'dcm-audit-hashes';
    schemaVersion: 1;
    createdAt: string;
    /** 与报告同口径：缺省占位，`--absolute` 时是绝对路径 */
    home: string;
    algorithm: 'sha256';
    /** relPath → 小写十六进制 sha256 */
    files: Record<string, string>;
    /** 触顶/读不出时如实记录，绝不把「没算」当成「算过且相同」 */
    truncation: {
        reason: 'files' | 'bytes' | 'ms';
        reached: number;
    } | null;
    unreadable: string[];
}
/** 命令层要的参数（不用 `CliOptions` 是为了不 import `./index.ts`；字段全部可选以便结构兼容） */
export interface AuditRunOptions {
    readonly json?: boolean;
    readonly out?: string;
    readonly compare?: readonly [string, string];
    readonly deep?: boolean;
    readonly absolute?: boolean;
    readonly profile?: string;
    readonly home?: string;
    readonly positionals?: readonly string[];
}
/** 与 `src/cli/index.ts` 的 `CliIo` 同形（结构化匹配，不互相 import） */
export interface AuditIo {
    log: (line: string) => void;
    error: (line: string) => void;
}
/** 解析产物：字段与 `CliOptions` 同名同型，便于 `parseCli` 直接返回 */
export interface AuditParsedOptions {
    /** `--help` 与其它命令同口径：交回 `help` 路由并由 `helpTopic` 指向本命令 */
    command: 'audit' | 'help';
    helpTopic?: string;
    json: boolean;
    out?: string;
    compare?: readonly [string, string];
    deep?: boolean;
    absolute?: boolean;
    profile: string;
    home?: string;
    dryRun: boolean;
    yes: boolean;
    list: boolean;
    wipeConfig: boolean;
    positionals: string[];
}
export type AuditParseResult = {
    ok: true;
    options: AuditParsedOptions;
} | {
    ok: false;
    error: string;
};
/**
 * 解析 `dcm audit` 的参数（纯函数）。
 *
 * `isFlagAllowed` 由调用方从 `FLAG_ALLOWED_COMMANDS` 派生 —— 注册进白名单才认，
 * 让「flags 必须进白名单」这条仓库硬规则在 audit 这条独立解析路径上同样生效
 * （通用循环在 `parseCli` 里，audit 走自己的解析器就必须自己再问一遍白名单）。
 */
export declare function parseCliAudit(argv: readonly string[], isFlagAllowed: (flag: string) => boolean): AuditParseResult;
/**
 * 跑一条 audit 命令，返回进程退出码。
 *
 * 退出码（计划 S6）：`0` 成功（有缺口也算成功）/ `1` 用法或 I/O 错误 / `2` 报告（或摘要侧车）解析失败。
 */
export declare function runAuditCommand(options: AuditRunOptions, io: AuditIo, env?: Record<string, string | undefined>): Promise<number>;
