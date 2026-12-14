/** 相对 `dsh-config-manager/` 根的 SEC-01 禁区相对路径。 */
export declare const SEC01_SELF_BLOCKED_RELS: readonly string[];
/** 分档案作用域（`sync-profiles/<profile>/`）下同语义文件的匹配模式。 */
export declare const SEC01_SELF_BLOCKED_PATTERNS: readonly RegExp[];
/** 判定相对 `dsh-config-manager/` 的路径是否命中 SEC-01 禁区。 */
export declare function isSec01SelfRel(rel: string): boolean;
/** 判定相对 `$DSH_HOME` 的路径是否命中 SEC-01 禁区。 */
export declare function isSec01HomeRel(homeRel: string): boolean;
