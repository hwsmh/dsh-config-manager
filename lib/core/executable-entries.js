/**
 * 「备份里携带、但本插件不会执行」的可执行文件清单 —— **单一来源**，零 Node 依赖
 * （`src/client/**` 可直接取值使用，也可只 `import type`）。
 *
 * 为什么单独成模块：
 *  - 改动前同一份扩展名黑名单抄在两处（`core/analyzer.ts` 拿来逐条生成
 *    `import.executableWarning` 文案、`security/zip-security.ts` 拿来做解压侧判定），
 *    任一处漂移就出现「分析报告里没有、解压侧却拦下」的错位；
 *  - 旧版把**每个**条目都写成一条完整句子塞进 `analysis.warnings`：一包 114 个
 *    `node.exe` 就是 114 行一模一样的句子，用户真正要的信息（哪些文件、属于哪个分区、
 *    一共多少个）反而被淹掉。现在分析器只产出结构化清单，界面按块渲染一次标题 + 折叠。
 *
 * 分区归属规则（顺序敏感，见 `sectionOfArchivePath`）：
 *  ① **精确 JSON 文件优先**（`SECTION_JSON_PATHS`）—— `custom/prompts.json` 属于 prompts，
 *     绝不能因为「看着像 custom/」被认成 skills；
 *  ② **最长目录前缀**（`SECTION_FILE_PREFIXES`，均以 `/` 结尾）；
 *  ③ 都不命中 → `unknown`（例：`meta/extras/symlinks.json`）。
 */
import { SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS } from '../schema/section-registry.js';
/** 推不出分区的条目归到这里（渲染时排在已知分区之后）。 */
export const UNKNOWN_SECTION = 'unknown';
/**
 * ZIP 内可执行文件扩展名黑名单（§19.6：本插件从不执行归档内任何文件，只如实列出）。
 *
 * 小写、带前导点；比对时条目名先小写化（ZIP 大小写敏感，但 Windows 侧 `NODE.EXE` 同样是可执行文件）。
 */
export const EXECUTABLE_EXTENSIONS = [
    '.exe', '.bat', '.cmd', '.sh', '.ps1', '.dll', '.so', '.dylib', '.bin', '.jar',
];
/** 分区排序位次：`SECTION_IDS` 的 applyOrder 顺序，`unknown` 恒排最后。 */
const SECTION_RANK = new Map([
    ...SECTION_IDS.map((id, index) => [id, index]),
    [UNKNOWN_SECTION, SECTION_IDS.length],
]);
/**
 * 归档路径归一：反斜杠 → 正斜杠，按段折叠 `.` / `..`（纯字符串，不碰文件系统）。
 *
 * 为什么必须折叠：`custom/skills/../skills-archive/x.sh` 在归档里合法，解压后落在
 * `custom/skills-archive/x.sh`；只剥前导 `./` 会把它判成 `skills` 分区（H5，2026-11-28）。
 * `..` 越根时**保留原段**（`../skills/x` 仍是 `../skills/x`）—— 不给越界条目编造归属，
 * 那类路径由解压侧的 Zip Slip 围栏负责拒绝，不在「分区归属」这一层悄悄合法化。
 */
function normalizeArchivePath(name) {
    const out = [];
    for (const segment of name.replace(/\\/g, '/').split('/')) {
        if (segment === '' || segment === '.')
            continue;
        if (segment === '..') {
            if (out.length > 0 && out[out.length - 1] !== '..') {
                out.pop();
                continue;
            }
            out.push('..');
            continue;
        }
        out.push(segment);
    }
    return out.join('/');
}
/**
 * 单个条目名是否疑似可执行文件（只看最后一段文件名，按扩展名，大小写不敏感）。
 *
 * 只取最后一段的理由：`dir.exe/file.txt` 不是可执行文件；旧实现用
 * `name.slice(name.lastIndexOf('.'))` 会拿到 `.exe/file.txt`（判 false 属巧合，不是设计）。
 */
export function isExecutableArchivePath(name) {
    const base = normalizeArchivePath(name);
    const slash = base.lastIndexOf('/');
    const dot = base.lastIndexOf('.');
    if (dot < 0 || dot < slash)
        return false;
    return EXECUTABLE_EXTENSIONS.includes(base.slice(dot).toLowerCase());
}
/**
 * ZIP 内路径 → 分区 id（`'unknown'` = 不属于任何已登记分区）。
 *
 * 规则见文件头：精确 JSON 文件 → 最长目录前缀 → `'unknown'`。
 */
export function sectionOfArchivePath(name) {
    const rel = normalizeArchivePath(name);
    // ① 精确 JSON 文件：单文件分区（settings/ui/providers/plugins/mcp/prompts/workspaces/…）
    for (const id of SECTION_IDS) {
        if (SECTION_JSON_PATHS[id] === rel)
            return id;
    }
    // ② 最长目录前缀：文件类分区（skills/sessions/extras/…）。最长优先处理嵌套前缀。
    let matched = UNKNOWN_SECTION;
    let matchedLength = -1;
    for (const id of SECTION_IDS) {
        const prefix = SECTION_FILE_PREFIXES[id];
        if (prefix === undefined || prefix === '')
            continue;
        if (rel.startsWith(prefix) && prefix.length > matchedLength) {
            matched = id;
            matchedLength = prefix.length;
        }
    }
    return matched;
}
/** 稳定比较：先按分区 applyOrder（`unknown` 最后），分区内按路径字典序。 */
function compareEntries(a, b) {
    const rankA = SECTION_RANK.get(a.section) ?? SECTION_IDS.length;
    const rankB = SECTION_RANK.get(b.section) ?? SECTION_IDS.length;
    if (rankA !== rankB)
        return rankA - rankB;
    if (a.path === b.path)
        return 0;
    return a.path < b.path ? -1 : 1;
}
/**
 * 从归档条目名挑出可执行条目并**排好序**（分析器 / 结果页共用同一次推导，顺序恒一致）。
 *
 * 排序即界面分组顺序：已知分区按 `SECTION_IDS` 的 applyOrder 升序、`unknown` 组最后，
 * 组内按路径字典序 —— 因此消费方按出现顺序分组即可，不必再排一次。
 */
export function executableEntriesOf(names) {
    const entries = [];
    for (const name of names) {
        if (!isExecutableArchivePath(name))
            continue;
        // `path` 必须是**折叠后**的归档相对路径：`extras/../sessions/x.sh` 解压后落在
        // `sessions/x.sh`，原样回填会产出 `section=sessions path="extras/../sessions/x.sh"` 这种
        // 自相矛盾的幻影行（该条目在解包阶段本来就会被 zip-security 拒掉）。
        // 折叠后仍以 `..` 开头（`../settings.json`、`a/../../b.sh`）或折成空串 ⇒ 越根 / 没有落点，
        // **不收录** —— 与 `sectionOfArchivePath`「不给越界条目编造归属」同口径。
        const rel = normalizeArchivePath(name);
        if (rel === '' || rel === '..' || rel.startsWith('../'))
            continue;
        entries.push({ section: sectionOfArchivePath(rel), path: rel });
    }
    return entries.sort(compareEntries);
}
/**
 * 从旧载荷里读清单（**缺失即空数组**）：跨版本 / 跨请求都按「没有清单」处理，绝不抛错。
 *
 * 为什么需要它：`/analyze` 的结果会进 sessionStorage（`run-store.ts` 的持久化白名单原样带
 * 任意字段），刷新页面拿到的可能是旧版本（无该字段）或已被持久化改写过的对象；界面必须
 * 自己再校验一次形状，而不是相信类型断言。**输出同样排好序**，与服务端推导顺序一致。
 */
export function executableEntriesFromAnalysis(analysis) {
    if (analysis === null || typeof analysis !== 'object')
        return [];
    const raw = analysis.executableEntries;
    if (!Array.isArray(raw))
        return [];
    const entries = [];
    for (const item of raw) {
        if (item === null || typeof item !== 'object')
            continue;
        const section = item.section;
        const entryPath = item.path;
        if (typeof entryPath !== 'string' || entryPath === '')
            continue;
        entries.push({
            section: typeof section === 'string' && SECTION_RANK.has(section) ? section : UNKNOWN_SECTION,
            path: entryPath,
        });
    }
    return entries.sort(compareEntries);
}
//# sourceMappingURL=executable-entries.js.map