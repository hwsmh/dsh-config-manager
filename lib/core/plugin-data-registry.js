/** `dsh.dataDirs` 协议版本（与 DSH 软件版本解耦；未声明时默认按 1 解释）。 */
export const DATA_DIRS_PROTOCOL_VERSION = 1;
/**
 * 内置来源 —— 只放已取证的。
 *
 * 收录口径（2026-10-14 调研：按 GitHub star + npm 周下载量排序后逐一核对）：
 *  - 有自有数据目录（不在 DSH 三个核心存储里，也不在 profile 树里）；
 *  - 目录里不含凭据（~/.commandcode/auth.json、~/.dsh/agy-accounts 这类命中即整来源不收录 ——
 *    文件类分区的内容不进 SecretScanner 的剥离路径，带出去就是明文）；
 *  - 位置由插件自己的 README 明示，或本机实测。
 *
 * 未收录但确实有数据目录的插件（如实登记，避免「没列出来 = 不存在」的误读）：
 *  - dsh-better-sidebar（4175 star）：状态全在 DSH settings/storages，已被既有分区覆盖；
 *  - @mars-sea/dsh-commandcode-provider（389 star）：~/.commandcode/ 含 auth.json（凭据）；
 *  - dsh-agy-link（111 star）：~/.dsh/agy-accounts 为账号池（凭据）。
 *  - dsh-ops：~/.fastctx/ 是已移除的 FastCtx 后台组件留下的遗留态，当前 dsh-ops 从不读写它
 *    （README 只说「不删」，没有任何读写路径）⇒ 2026-11-30 按 A 方案整条移除，不留「后台采集一个
 *    永远不会更新的目录」。若将来该插件重新启用 FastCtx，重新按实测加回。
 *
 * root 的历史：2026-11-29 之前所有内置区域都隐含「相对 OS home」；引入 root 后逐条显式标注
 * osHome，新增的 dshHome 来源（DSH 自身 storages、ds-bot、C 预留根）才与它们区分开。
 */
export const BUILTIN_PLUGIN_DATA_SOURCES = [
    {
        // README「配置与数据」表逐项明示：数据目录 + 缓存/上传/官方资源的覆盖变量
        id: 'wallpaper-engine',
        packages: ['dsh-plugin-wallpaper-engine'],
        evidence: 'documented',
        areas: [
            {
                root: 'osHome',
                relPath: '.dsh-wallpaper-engine',
                role: 'config',
                labelKey: 'pluginAreaLabel.wallpaperSettings',
                envOverrides: ['DSH_WE_DATA_DIR'],
                // cache = 抽帧/转码/缩略图（可再生产物）；uploads 进 assets；bin 由插件管理（按需下载的运行时）
                excludeRel: ['cache', 'uploads', 'bin'],
            },
            {
                root: 'osHome',
                relPath: '.dsh-wallpaper-engine/uploads',
                role: 'assets',
                labelKey: 'pluginAreaLabel.wallpaperUploads',
                envOverrides: ['DSH_WE_DATA_DIR', 'DSH_WE_UPLOAD_DIR'],
            },
            {
                root: 'osHome',
                relPath: '.dsh-wallpaper-engine/cache',
                role: 'cache',
                labelKey: 'pluginAreaLabel.wallpaperCache',
                envOverrides: ['DSH_WE_DATA_DIR', 'DSH_WE_CACHE_DIR'],
            },
        ],
    },
    {
        // 本机实测（~/.mnemon 下 runtime / data / documents 三个子目录）；MNEMON_DATA_DIR 覆盖整个根
        id: 'mnemon',
        packages: ['dsh-mnemon'],
        evidence: 'measured',
        areas: [
            { root: 'osHome', relPath: '.mnemon/runtime', role: 'config', labelKey: 'pluginAreaLabel.mnemonRuntime', envOverrides: ['MNEMON_DATA_DIR'] },
            { root: 'osHome', relPath: '.mnemon/data', role: 'config', labelKey: 'pluginAreaLabel.mnemonData', envOverrides: ['MNEMON_DATA_DIR'] },
            { root: 'osHome', relPath: '.mnemon/documents', role: 'config', labelKey: 'pluginAreaLabel.mnemonDocuments', envOverrides: ['MNEMON_DATA_DIR'] },
            // 本机实测：skills/ledger.json 存已安装技能、草稿、评审与版本轨迹（suggestions/drafts/reviews/
            // versions/trajectories/installs），是用户资产；skills/market 只是官方市场清单缓存（可重建）⇒ 排除。
            {
                root: 'osHome', relPath: '.mnemon/skills', role: 'assets', labelKey: 'pluginAreaLabel.mnemonSkills',
                envOverrides: ['MNEMON_DATA_DIR'], excludeRel: ['market'],
            },
        ],
    },
    {
        // 源码实测（lib/index.js:318-345、551-555）：主题设置 theme-config.json、上传的壁纸 wallpaper.jpg、
        // 视频 wallpaper.<ext>（≤2GB）、字体、轮换池 rotation/ —— 全是用户资产，不是配置。
        // 两个 *.upload.tmp / *.download.tmp 是上传/下载中途的临时文件（可能半截且巨大）⇒ 排除。
        id: 'any-background',
        packages: ['dsh-any-background'],
        evidence: 'documented',
        areas: [{
                root: 'osHome', relPath: '.dsh/.dsh-any-background-data', role: 'assets', labelKey: 'pluginAreaLabel.anyBackground',
                excludeRel: ['*.upload.tmp', '*.download.tmp'],
            }],
    },
    {
        // README 明示 ~/.opencode2dsh/adapter-status.json
        id: 'opencode2dsh',
        packages: ['@opencode2dsh/dsh-plugin'],
        evidence: 'documented',
        areas: [{ root: 'osHome', relPath: '.opencode2dsh', role: 'config', labelKey: 'pluginAreaLabel.opencode2dsh' }],
    },
    {
        // DSH 宿主自己的 storages/：三个单文件是配置类状态；会话工程缓存是可再生产物（只报告不收录）。
        // 目录与文件同形（一个叫 session_projcache 的目录 + 一个 session_projcache.json 单文件）。
        id: 'dsh-storages',
        packages: [],
        evidence: 'measured',
        areas: [
            { root: 'dshHome', relPath: 'storages/schedule.json', role: 'config', labelKey: 'pluginAreaLabel.storagesSchedule' },
            { root: 'dshHome', relPath: 'storages/dsh_prompt.json', role: 'config', labelKey: 'pluginAreaLabel.storagesPrompt' },
            { root: 'dshHome', relPath: 'storages/deep-ptc-project-cards.json', role: 'config', labelKey: 'pluginAreaLabel.storagesProjectCards' },
            { root: 'dshHome', relPath: 'storages/session_projcache.json', role: 'cache', labelKey: 'pluginAreaLabel.storagesProjCache' },
            { root: 'dshHome', relPath: 'storages/session_projcache', role: 'cache', labelKey: 'pluginAreaLabel.storagesProjCache' },
        ],
    },
    {
        // ds-bot 把 bot 工作区放在 $DSH_HOME/bot；只有 DS_BOT_HOME 会把它整体搬走。
        // 不能列 DSH_HOME：该区域的根本来就是 $DSH_HOME，一旦列上，凡是设了 DSH_HOME 的机器
        // （真机几乎都有）都会恒判「被覆盖并跳过」—— 看起来「内置来源没生效」，实际是被自己挡掉
        // （exec-s5 在真机实测复现；同 docs/proposals/ds-bot-data-dirs.md §2.2）。
        // logs 与 state.lock 是可重建/运行时锁，永不收录；聊天索引是缓存（带出去只会撑爆包体）。
        id: 'ds-bot',
        packages: ['ds-bot'],
        evidence: 'documented',
        areas: [
            {
                root: 'dshHome',
                relPath: 'bot',
                role: 'config',
                labelKey: 'pluginAreaLabel.botWorkspace',
                envOverrides: ['DS_BOT_HOME'],
                excludeRel: ['logs', 'state.lock'],
            },
            { root: 'dshHome', relPath: 'bot/chat-index.sqlite', role: 'cache', labelKey: 'pluginAreaLabel.botChatIndex' },
        ],
    },
];
/** 角色 → 分区（cache 不属于任何分区） */
export function sectionOfRole(role) {
    if (role === 'config')
        return 'pluginData';
    if (role === 'assets')
        return 'pluginAssets';
    return null;
}
/** 区域是否随包带走：显式 `backup` 优先，否则 cache 一律 skip、其余 take */
export function areaBackup(area) {
    if (area.backup !== undefined)
        return area.backup;
    return area.role === 'cache' ? 'skip' : 'take';
}
/**
 * 区域最终落到哪个分区（null = 不进包）。
 *
 * 这是 `role` 与 `backup` 的唯一合流点：
 *  - `effectiveBackup = explicitBackup ?? (role === 'cache' ? 'skip' : 'take')`；
 *  - `skip` 一律不进包；`cache` 显式写 `backup: 'take'` 时按资源进 `pluginAssets`。
 */
export function areaSection(area) {
    if (areaBackup(area) === 'skip')
        return null;
    if (area.role === 'cache')
        return 'pluginAssets';
    return sectionOfRole(area.role);
}
/** 该分区要收集的区域清单（保序：来源顺序 → 区域内顺序；父子所有权扣除为 v1 固定语义，不可关闭） */
export function areasForSection(sources, section) {
    const deductions = parentDeductions(sources);
    const out = [];
    for (const source of sources) {
        for (const area of source.areas) {
            if (areaSection(area) !== section)
                continue;
            out.push({ source, area: withDeductions(area, deductions.get(area) ?? []) });
        }
    }
    return out;
}
/**
 * 父子扣除：每个子区域从**祖先区域**的收集面里减掉（v1 固定协议语义，不可关闭）。
 *
 * 规则：
 *  - 无论子区域是 `config`、`assets`、`cache` 还是 `backup: "skip"`，都必须从其父/祖先区域扣除；
 *  - 对自述声明来源（`declared:*`），只沿嵌套 `children` 展开建立的 `parentIndex` 链扣除（无父子关系的
 *    嵌套路径属非父子重叠，交由 P0-3 冲突检测安全跳过，不猜父子）；
 *  - 若子区域自带 `env`/`resolve` 并已脱离父目录或跨根，因 `relPath` 不再落在父内，自然不扣除；
 *  - 对内置/预留来源，沿同一来源内同 `root` 的严格子路径扣除；
 *  - 只沿 `root + 路径段` 判定：`~/.x` 与 `$DSH_HOME/x` 是两个物理目录，扣不得。
 */
export function parentDeductions(sources) {
    const out = new Map();
    for (const source of sources) {
        const isDeclared = source.id.startsWith('declared:');
        const isDeclaredDescendantOf = (childIdx, ancestorIdx) => {
            let curIdx = source.areas[childIdx]?.parentIndex;
            const visited = new Set([childIdx]);
            while (curIdx !== undefined) {
                if (curIdx === ancestorIdx)
                    return true;
                if (visited.has(curIdx))
                    return false;
                visited.add(curIdx);
                curIdx = source.areas[curIdx]?.parentIndex;
            }
            return false;
        };
        for (let pIdx = 0; pIdx < source.areas.length; pIdx += 1) {
            const parent = source.areas[pIdx];
            const deducted = [];
            for (let cIdx = 0; cIdx < source.areas.length; cIdx += 1) {
                if (cIdx === pIdx)
                    continue;
                const child = source.areas[cIdx];
                if (child.root !== parent.root)
                    continue;
                if (!child.relPath.startsWith(parent.relPath + '/'))
                    continue;
                if (isDeclared && !isDeclaredDescendantOf(cIdx, pIdx))
                    continue;
                deducted.push(child.relPath.slice(parent.relPath.length + 1));
            }
            if (deducted.length > 0)
                out.set(parent, deducted);
        }
    }
    return out;
}
/** 把扣除项挂到区域上（`excludeRel` 一律不动：它只放作者写的，台账比对要读它） */
function withDeductions(area, deducted) {
    if (deducted.length === 0)
        return area;
    return { ...area, deductedRel: deducted };
}
/**
 * `(root, rel)` 到底归哪个区域 —— 父子扣除与「同一文件不得重复进包」的判定核心。
 *
 * 口径（`V3-D-01` 推荐方案）：**最长前缀**优先；区域自身的 `excludeRel` 命中即不算候选
 * （作者明确说过「这块不属于我」）；同长度时按声明顺序**后到者优先**。
 *
 * 同长度的两个前缀同时命中同一个 rel，只可能是**同一个路径串被声明了不止一次**：
 *  - 同一来源里重复写两遍 ⇒ 后到者优先（确定性的，不走「谁先谁赢」这种无法复现的顺序）；
 *  - 两个来源都要同一路径 ⇒ **抛错**。这不是能靠排序消解的重复，而是「这份数据到底归谁」没有
 *    答案：静默挑一个会让同一个物理目录在两台机器上落进不同分区。契约 `INV-V3-1` 要求
 *    「同一 ref 在同一分区内恰好一个 owner」，所以让它以测试失败暴露，绝不在收集期猜。
 */
export function ownerOfRef(root, rel, entries) {
    const norm = root === 'absolute' ? normalizeStoredAbsolute(rel) : normalizeHomeRel(rel);
    if (norm === null)
        return null;
    let bestLength = -1;
    const winners = [];
    for (const entry of entries) {
        if (entry.area.root !== root)
            continue;
        if (!relInArea(entry.area, norm))
            continue;
        if (isExcludedByDeclaration(entry.area, norm))
            continue;
        if (isDeductedRel(entry.area, norm))
            continue;
        const length = entry.area.relPath.length;
        if (length > bestLength) {
            bestLength = length;
            winners.length = 0;
            winners.push(entry);
        }
        else if (length === bestLength) {
            winners.push(entry);
        }
    }
    if (winners.length === 0)
        return null;
    if (winners.length === 1)
        return winners[0];
    const ownerIds = [...new Set(winners.map((w) => w.source.id))];
    if (ownerIds.length > 1) {
        throw new Error('duplicate-owner: ' + root + ':' + norm + ' is claimed by ' + ownerIds.join(', '));
    }
    // 同一来源重复声明同一路径：按声明顺序后到者优先
    return winners[winners.length - 1];
}
/**
 * home 相对路径归一化 + 安全判定。
 *
 * 只接受 POSIX 相对路径：拒绝绝对路径（含 Windows 盘符写法 C:/x）、..、反斜杠、空段、
 * 以 / 结尾、含 NUL 的值。
 *
 * `~` 段同样拒绝（含 `~`、`~/x`、`a/~/b`）：本函数产出「相对 home 的路径」，而写 `~/.x` 的
 * 声明意图是家目录，拼出来的却是 `<home>/~/.x` —— 静默收错位置比直接判非法更糟。只有整段
 * 恰好是 `~` 才拒，`~backup` 这类合法目录名照常通过。
 *
 * 返回 null = 调用方必须报错/跳过，绝不「尽力而为」地拼一个路径出来。
 */
export function normalizeHomeRel(value) {
    if (typeof value !== 'string')
        return null;
    const v = value.trim().replace(/\\/g, '/');
    if (v === '' || v.startsWith('/') || /^[A-Za-z]:/.test(v) || /[\u0000-\u001f]/.test(v))
        return null;
    if (v.endsWith('/'))
        return null;
    for (const part of v.split('/')) {
        if (part === '' || part === '.' || part === '..' || part === '~')
            return null;
    }
    return v;
}
/**
 * 声明字段（`dsh.dataDirs[].path` / `include` / `exclude`）专用严格相对路径归一化（P1-01）。
 *
 * 与 `normalizeHomeRel` 的唯一差异：严格拒绝反斜杠 `\`，与 JSON Schema Draft 2020-12
 * (`RelativeHomePath` / `AreaPattern`) 及协议 §2.1 / §5.1(5) 保持三端完全一致。
 */
export function normalizeDeclaredRel(value) {
    if (typeof value !== 'string' || value.includes('\\'))
        return null;
    return normalizeHomeRel(value);
}
/**
 * `resolve.from` 的校验：相对主目录，且只允许 `~` 作为**首段**。
 *
 * 与 `normalizeHomeRel` 的差别只有这一处：`path` 里 `~` 一律非法，而配置文件常在主目录下的
 * 固定位置（`~/.dsh-wallpaper-engine/config.json`），作者会自然写 `~`。
 * 裸 `~`、中间的 `~` 段仍然拒绝 —— 那不是文件路径。
 */
export function normalizeResolveFrom(value) {
    if (typeof value !== 'string')
        return null;
    if (value.includes('\u0000') || value.includes('\\'))
        return null;
    const v = value.trim();
    if (v === '' || /[\u0000-\u001f]/.test(v))
        return null;
    if (v.startsWith('//') || /^[A-Za-z]:/.test(v) || v.startsWith('/'))
        return null;
    if (v.startsWith('~/')) {
        const rest = v.slice(2);
        if (rest.startsWith('@$'))
            return null;
        const norm = normalizeHomeRel(rest);
        return norm === null || norm !== rest ? null : '~/' + rest;
    }
    if (v.startsWith('@$') || v.startsWith('~'))
        return null;
    const norm = normalizeHomeRel(v);
    return norm === null || norm !== v ? null : v;
}
/**
 * 绝对路径的规范形态：盘符形态保留 `D:`（盘符转大写），POSIX 形态去掉前导 `/`。
 *
 * 为什么 POSIX 要去前导 `/`：这个值要进包内 ref（`//home/other/media`），而 ref 的前缀本身
 * 就是 `//`；留着前导 `/` 会拼出 `///home/other/media`，解码时前缀与路径分不开。存成不带 `/`
 * 的形态后，`//` + 值恒等于 ref，`areaKey` 与 `encodeRootRef` 也因此天然同形。
 *
 * 拒绝：空串、NUL、尾斜杠、`x:` 后没有段、`.git`/`..`/空段/`~` 段（`normalizeHomeRel` 的口径）。
 */
function normalizeAbsolutePath(value) {
    if (typeof value !== 'string')
        return null;
    const v = value.trim().replace(/\\/g, '/');
    if (v === '' || v.includes('\u0000') || v.endsWith('/'))
        return null;
    if (/^[A-Za-z]:\//.test(v)) {
        const rest = normalizeHomeRel(v.slice(3));
        return rest === null ? null : v.slice(0, 1).toUpperCase() + ':/' + rest;
    }
    if (!v.startsWith('/'))
        return null;
    return normalizeHomeRel(v.slice(1));
}
/**
 * **存储形态**的绝对路径 → 规范值。与 `normalizeAbsolutePath` 的区别只有一处基准：
 *
 * 校验输入时用绝对形态（`/home/x`、`D:/x`），而存进 `relPath` / 包内 ref 的形态是去掉前导
 * `/` 的 POSIX（`home/x`）或盘符形态 —— 因为 ref 前缀本身就是 `//`，留着前导 `/` 会拼成
 * `///home/x`。两个函数各管一侧，混用会让同一条路径校验不过或算出两个身份。
 */
function normalizeStoredAbsolute(value) {
    if (typeof value !== 'string')
        return null;
    const v = value.trim().replace(/\\/g, '/');
    if (v === '' || v.includes('\u0000') || v.endsWith('/'))
        return null;
    if (/^[A-Za-z]:\//.test(v)) {
        const rest = normalizeHomeRel(v.slice(3));
        return rest === null ? null : v.slice(0, 1).toUpperCase() + ':/' + rest;
    }
    if (v.startsWith('/'))
        return null;
    return normalizeHomeRel(v);
}
/**
 * 存储形态的绝对路径 → 当前平台可传给 `node:fs` / `path.resolve` 的绝对路径。
 *
 * Windows 盘符形态（`D:/GameData/media`）直接返回；POSIX 存储形态（`mnt/data/media`，不含前导 `/`）
 * 补回前导 `/`（`/mnt/data/media`）；非法形态返回 null。
 */
export function storedAbsoluteToOsPath(stored) {
    const norm = normalizeStoredAbsolute(stored);
    if (norm === null)
        return null;
    return /^[A-Za-z]:\//.test(norm) ? norm : '/' + norm;
}
/** `resolve` 读插件配置文件的字节上限（v2 §4.10：超过就不读，回落到 `path`） */
export const MAX_RESOLVE_CONFIG_BYTES = 64 * 1024;
/**
 * 主目录之外绝对路径的禁区（v2 §5.6）。
 *
 * 只按**规范化形态**比段，不做 realpath：解析符号链接要读盘，而声明解析必须保持纯函数。
 * 符号链接绕过由运行时兜底 —— 显示的是解析后的实际路径，且首次授权要用户确认。
 *
 * 盘符形态跳过首段（`D:`），所以 `D:/Windows` 与 `D:/Program Files` 都能命中；盘根（`D:/`）
 * 在 `normalizeAbsolutePath` 阶段已经因为「没有剩余段」被拒，不靠这张表。
 */
const FORBIDDEN_ABSOLUTE_SEGMENTS = [
    // Windows
    'windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin',
    'system volume information', 'users', 'system32',
    // POSIX
    'etc', 'usr', 'var', 'bin', 'sbin', 'boot', 'dev', 'proc', 'sys', 'root', 'home',
    'lib', 'lib32', 'lib64', 'libx32', 'libexec',
];
/**
 * 绝对路径是否落在禁区（或与主目录重叠）。
 *
 * `homeAbs` 给定时额外要求「不得等于主目录、不得是主目录的祖先」：绝对路径区域本就只表达
 * 主目录之外，若解析结果又落回主目录里，说明声明与机器状态矛盾，按禁区处理并报码。
 */
export function isForbiddenAbsolutePath(abs, homeAbs, platform = process.platform) {
    const norm = normalizeAbsolutePath(abs);
    if (norm === null)
        return true;
    const segs = norm.split('/');
    const rest = /^[A-Za-z]:$/.test(segs[0] ?? '') ? segs.slice(1) : segs;
    const first = (rest[0] ?? '').toLowerCase();
    if (first === '')
        return true;
    if (FORBIDDEN_ABSOLUTE_SEGMENTS.includes(first))
        return true;
    if (homeAbs !== undefined) {
        const home = normalizeAbsolutePath(homeAbs);
        if (home !== null) {
            const caseInsensitive = platform === 'win32' || /^[A-Za-z]:\//.test(norm) || /^[A-Za-z]:\//.test(home);
            const cmp = (v) => (caseInsensitive ? v.toLowerCase() : v);
            if (cmp(norm) === cmp(home) || isRelWithin(cmp(home), cmp(norm)))
                return true;
        }
    }
    return false;
}
export function resolveAreaPosition(area, value, homeAbs, platform = process.platform) {
    const fallback = { root: area.root, relPath: area.relPath, disposition: 'fallback' };
    if (value === null)
        return fallback;
    const raw = value.trim().replace(/\\/g, '/');
    if (raw === '')
        return fallback;
    if (raw.startsWith('~/')) {
        const rel = normalizeHomeRel(raw.slice(2));
        return rel === null ? fallback : { root: 'osHome', relPath: rel, disposition: 'resolved' };
    }
    if (raw.startsWith('~'))
        return fallback;
    const asInput = normalizeAbsolutePath(raw);
    if (asInput === null) {
        // 相对形态：按主目录解析（与 `path` 同一基准），根仍是 osHome
        const rel = normalizeHomeRel(raw);
        return rel === null ? fallback : { root: 'osHome', relPath: rel, disposition: 'resolved' };
    }
    /**
     * 先判「是否落在主目录内」：落在里面就不是越界，不需要 `allowOutsideHome`，也不该产生
     * 第二种身份。顺序不能颠倒 —— 先判开关会把合法的「主目录内绝对路径」误判成越界。
     * P1-03：仅在 Windows 平台或盘符路径下执行大小写折叠；POSIX 大小写敏感系统必须严格区分，
     * 避免 `/home/Alice/data` 被误判落在 `/home/alice` 内。
     */
    const homeNorm = normalizeAbsolutePath(homeAbs);
    if (homeNorm !== null) {
        const caseInsensitive = platform === 'win32' || /^[A-Za-z]:\//.test(asInput) || /^[A-Za-z]:\//.test(homeNorm);
        const cmp = (v) => (caseInsensitive ? v.toLowerCase() : v);
        if (cmp(asInput) === cmp(homeNorm))
            return fallback;
        if (isRelWithin(cmp(asInput), cmp(homeNorm))) {
            const rel = normalizeHomeRel(asInput.slice(homeNorm.length + 1));
            if (rel !== null)
                return { root: 'osHome', relPath: rel, disposition: 'resolved' };
        }
    }
    if (area.allowOutsideHome !== true)
        return { ...fallback, disposition: 'not-allowed' };
    if (isForbiddenAbsolutePath(raw, homeAbs, platform))
        return { ...fallback, disposition: 'forbidden' };
    return { root: 'absolute', relPath: asInput, disposition: 'resolved' };
}
/** rel 是否等于 base 或落在 base 之下（完整路径段边界，不看字符串前缀） */
function isRelWithin(rel, base) {
    return rel === base || rel.startsWith(base + '/');
}
/**
 * 单元 id 里的 root 前缀：dshHome 用 `@$`，osHome 不加前缀。
 *
 * 例：`areaKey('osHome','bot') === 'bot'`，`areaKey('dshHome','bot') === '@$bot'`。
 * rel 必须已经是 normalizeHomeRel 的结果（逐字相等）：编码函数不做「顺手修一下」，
 * 否则同一个物理目录会算出两个身份。非法输入返回 null。
 */
export function areaKey(root, rel) {
    if (root === 'absolute') {
        const abs = normalizeStoredAbsolute(rel);
        return abs === null || abs !== rel ? null : '//' + abs;
    }
    const norm = normalizeHomeRel(rel);
    if (norm === null || norm !== rel)
        return null;
    return root === 'dshHome' ? '@$' + norm : norm;
}
/** 身份的命名空间：声明来源 → 包名（`pluginData` 是所有插件共享的 section，必须靠它区分） */
export function packageNamespaceOf(source) {
    if (source.id.startsWith('declared:'))
        return source.packages[0] ?? source.id;
    return source.id;
}
/** 派生 `areaId`：取声明路径的末段并按 `areaId` 字符集归一（`.mnemon/data` → `data`） */
export function derivedAreaId(relPath) {
    const last = relPath.split('/').filter((s) => s !== '').pop() ?? relPath;
    const cleaned = last
        .replace(/^\.+/, '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[-._]+/, '')
        .replace(/[-._]+$/, '');
    return cleaned === '' ? 'root' : cleaned.slice(0, 40);
}
/** 单区域的基础身份（同一包内撞名由 `buildIdentityTable` 消歧，见该函数） */
export function identityOf(source, area) {
    const packageName = packageNamespaceOf(source);
    const declared = area.declaredId ?? area.areaId;
    if (declared !== undefined && declared !== '') {
        return { key: 'id:' + packageName + '/' + declared, packageName, areaId: declared, derived: false };
    }
    const areaId = derivedAreaId(area.declaredRelPath ?? area.relPath);
    return { key: 'id:' + packageName + '/' + areaId, packageName, areaId, derived: true };
}
/** 旧形态的路径键：改了身份之后仍要能被认出来（别名表用它把旧勾选接回来） */
export function identityAliasesOf(area) {
    const keys = [];
    const declaredRel = area.declaredRelPath ?? area.relPath;
    for (const rel of [declaredRel, area.relPath]) {
        const key = areaKey(area.root, rel);
        if (key !== null && !keys.includes(key))
            keys.push(key);
    }
    return keys;
}
/**
 * 全来源身份表（`V3-A-01` 的映射表）。
 *
 * 撞名消歧：同一命名空间里两个区域派生出同一个 `areaId`（`.pkg/x/data` 与 `.pkg/y/data`）
 * 时，**后到者**退回「整串路径归一」形态，而不是随机挑一个 —— 身份必须确定性，否则同一台机器
 * 两次解析出来的选择键不一样，勾选会自己漂。
 */
export function buildIdentityTable(sources) {
    const base = [];
    for (const source of sources) {
        for (const area of source.areas)
            base.push({ source, area, identity: identityOf(source, area) });
    }
    const taken = new Set();
    const records = [];
    const collisions = [];
    for (const item of base) {
        let identity = item.identity;
        if (taken.has(identity.key)) {
            const rel = item.area.declaredRelPath ?? item.area.relPath;
            const fallback = rel.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+/, '').slice(0, 40) || 'root';
            let key = 'id:' + identity.packageName + '/' + fallback;
            let n = 2;
            while (taken.has(key)) {
                key = 'id:' + identity.packageName + '/' + fallback + '-' + n;
                n += 1;
            }
            identity = { ...identity, key, areaId: fallback };
        }
        taken.add(identity.key);
        const record = {
            identity,
            sourceId: item.source.id,
            root: item.area.root,
            relPath: item.area.relPath,
            aliases: identityAliasesOf(item.area),
        };
        if (identity.areaId !== item.identity.areaId)
            collisions.push(record);
        records.push(record);
    }
    const byIdentity = new Map();
    const byAlias = new Map();
    for (const record of records) {
        byIdentity.set(record.identity.key, record);
        for (const alias of record.aliases) {
            // 别名只登记一次：两个区域抢同一个旧键时，先到者保留（另一个的身份仍可按身份命中）
            if (!byAlias.has(alias))
                byAlias.set(alias, record.identity.key);
        }
    }
    return { records, byIdentity, byAlias, collisions };
}
/**
 * 包内 ref 的编码：dshHome 用 `@$/`，osHome 不加前缀。
 *
 * 与 areaKey 分开是因为两种载体形状不同（单元 id 是 `<section>:<key>`，包内 ref 是
 * `<rel>` / `@$/rel`）；两者共用同一份 root 语义，编解码必须互逆。
 */
export function encodeRootRef(root, rel) {
    if (root === 'absolute') {
        const abs = normalizeStoredAbsolute(rel);
        return abs === null || abs !== rel ? null : '//' + abs;
    }
    const norm = normalizeHomeRel(rel);
    if (norm === null || norm !== rel)
        return null;
    return root === 'dshHome' ? '@$/' + norm : norm;
}
/**
 * 包内 ref 的解码：`@$/rel` → dshHome，其余合法 home 相对路径 → osHome。
 *
 * 明确拒绝（返回 null，不剥前缀猜根）：
 *  - 非字符串 / 空串 / 含反斜杠（编码形态只有 POSIX）；
 *  - 以 `@$` 开头但不是 `@$/rel` 的任何形状（裸 `@$`、`@$foo`、`@$$x`）——
 *    `@$` 是 dshHome 的保留前缀，绝不回退成 osHome 路径，避免与 dshHome 身份碰撞；
 *  - `@$/` 后为空、`..`、`.`、空段、绝对路径等 normalizeHomeRel 拒绝的形状。
 */
export function splitRootRef(ref) {
    if (typeof ref !== 'string' || ref === '' || ref.includes('\\'))
        return null;
    /**
     * `//` 是绝对路径的保留前缀（v2 §5.5：`//D:/GameData/media`、`//home/other/media`）。
     *
     * 纯增量：此前任何以 `/` 开头的 ref 都被 `normalizeHomeRel` 拒掉，所以 `//` 不会撞上
     * 今天合法的 osHome 路径；而 `@abs/` 这类「看起来也能用」的前缀会撞 `@abs/x`（今天是合法
     * 的 home 相对路径）。UNC（`//server/share`）与这个前缀同形，因此无法表达 —— 按不支持处理。
     */
    if (ref.startsWith('//')) {
        const raw = ref.slice(2);
        if (raw === '')
            return null;
        const abs = normalizeStoredAbsolute(raw);
        if (abs === null || abs !== raw)
            return null;
        return { root: 'absolute', rel: abs };
    }
    if (ref.startsWith('@$/')) {
        const rel = ref.slice(3);
        const norm = normalizeHomeRel(rel);
        if (norm === null || norm !== rel)
            return null;
        return { root: 'dshHome', rel };
    }
    // `@$` 是 dshHome 的保留前缀：只接受 `@$/rel`，其余一律拒绝，绝不回退成 osHome 路径
    if (ref.startsWith('@$'))
        return null;
    const norm = normalizeHomeRel(ref);
    if (norm === null || norm !== ref)
        return null;
    return { root: 'osHome', rel: ref };
}
/** 目录比较前的折叠：去首尾空白、反斜杠折 POSIX、去尾斜杠（根 `/` 保留） */
function foldDir(value) {
    const folded = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    return folded === '' ? '/' : folded;
}
/** 是否 Windows 形态的绝对目录（盘符或 UNC）；只有这种形态才按大小写不敏感比较 */
function looksLikeWindowsAbs(value) {
    return /^[A-Za-z]:\//.test(value) || value.startsWith('//');
}
export function normalizeEnvPath(rawValue, baseDir, defaultRelPath, platform = process.platform) {
    if (rawValue === undefined)
        return { kind: 'empty' };
    const trimmed = rawValue.trim();
    if (trimmed === '')
        return { kind: 'empty' };
    if (trimmed.includes('\u0000'))
        return { kind: 'invalid', reason: 'nul-byte' };
    const slashed = trimmed.replace(/\\/g, '/');
    // 拒绝 UNC（//server/share）与 Windows 盘符相对路径（D:folder）
    if (slashed.startsWith('//'))
        return { kind: 'invalid', reason: 'unc-path' };
    if (/^[A-Za-z]:(?!\/|$)/.test(slashed))
        return { kind: 'invalid', reason: 'drive-relative' };
    // 拒绝空段（重复分隔符 a//b）
    if (slashed.includes('//'))
        return { kind: 'invalid', reason: 'duplicate-separator' };
    const withoutTrailing = slashed.length > 1 && !/^[A-Za-z]:\/$/.test(slashed)
        ? slashed.replace(/\/+$/, '')
        : slashed;
    const baseNorm = baseDir.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    let expanded;
    if (withoutTrailing === '~') {
        return { kind: 'invalid', reason: 'bare-tilde' };
    }
    else if (withoutTrailing.startsWith('~/')) {
        const rest = normalizeHomeRel(withoutTrailing.slice(2));
        if (rest === null)
            return { kind: 'invalid', reason: 'invalid-segments' };
        expanded = baseNorm === '' ? rest : baseNorm + '/' + rest;
    }
    else if (withoutTrailing.startsWith('~')) {
        return { kind: 'invalid', reason: 'invalid-tilde' };
    }
    else if (/^[A-Za-z]:\//.test(withoutTrailing)) {
        const restRaw = withoutTrailing.slice(3);
        if (restRaw === '')
            return { kind: 'invalid', reason: 'drive-root' };
        const rest = normalizeHomeRel(restRaw);
        if (rest === null)
            return { kind: 'invalid', reason: 'invalid-segments' };
        expanded = withoutTrailing.slice(0, 1).toUpperCase() + ':/' + rest;
    }
    else if (withoutTrailing.startsWith('/')) {
        const restRaw = withoutTrailing.slice(1);
        if (restRaw === '')
            return { kind: 'invalid', reason: 'fs-root' };
        const rest = normalizeHomeRel(restRaw);
        if (rest === null)
            return { kind: 'invalid', reason: 'invalid-segments' };
        expanded = '/' + rest;
    }
    else {
        const rel = normalizeHomeRel(withoutTrailing);
        if (rel === null)
            return { kind: 'invalid', reason: 'invalid-segments' };
        expanded = baseNorm === '' ? rel : baseNorm + '/' + rel;
    }
    const normalizedBase = /^[A-Za-z]:\//.test(baseNorm)
        ? baseNorm.slice(0, 1).toUpperCase() + baseNorm.slice(1)
        : baseNorm;
    const defaultAbs = normalizedBase === '' ? defaultRelPath : normalizedBase + '/' + defaultRelPath;
    const caseInsensitive = platform === 'win32' || looksLikeWindowsAbs(normalizedBase) || looksLikeWindowsAbs(expanded);
    const sameAsDefault = caseInsensitive
        ? expanded.toLowerCase() === defaultAbs.toLowerCase()
        : expanded === defaultAbs;
    return { kind: 'ok', expanded, sameAsDefault };
}
export function detectNonParentOverlaps(sources, resolveRealPath) {
    const indexByArea = new Map();
    for (const source of sources) {
        for (let i = 0; i < source.areas.length; i += 1) {
            indexByArea.set(source.areas[i], i);
        }
    }
    const isLegitParentChild = (a, b) => {
        if (a.source.id !== b.source.id)
            return false;
        if (!a.source.id.startsWith('declared:')) {
            // 内置 / 预留来源：同源同根严格嵌套（如 wallpaper-engine、ds-bot、reserved）属既有合法父子
            return a.area.root === b.area.root
                && (a.area.relPath.startsWith(b.area.relPath + '/') || b.area.relPath.startsWith(a.area.relPath + '/'));
        }
        const aIdx = indexByArea.get(a.area);
        const bIdx = indexByArea.get(b.area);
        if (aIdx === undefined || bIdx === undefined)
            return false;
        const isDescendant = (childIdx, ancIdx) => {
            let curIdx = a.source.areas[childIdx]?.parentIndex;
            const seen = new Set([childIdx]);
            while (curIdx !== undefined) {
                if (curIdx === ancIdx)
                    return true;
                if (seen.has(curIdx))
                    return false;
                seen.add(curIdx);
                curIdx = a.source.areas[curIdx]?.parentIndex;
            }
            return false;
        };
        return isDescendant(aIdx, bIdx) || isDescendant(bIdx, aIdx);
    };
    const items = [];
    const conflicts = [];
    const conflictAreas = new Set();
    const caseFold = process.platform === 'win32';
    const fold = (p) => (caseFold ? p.toLowerCase() : p);
    for (const source of sources) {
        const pkg = source.packages[0] ?? source.id;
        for (const area of source.areas) {
            let realKey;
            if (resolveRealPath !== undefined) {
                const res = resolveRealPath(area);
                if (!res.ok) {
                    conflictAreas.add(area);
                    conflicts.push({
                        sourceId: source.id,
                        pkg,
                        area,
                        otherSourceId: source.id,
                        otherPath: area.relPath,
                        reason: 'realpath-unverifiable',
                    });
                    continue;
                }
                if (res.real !== null)
                    realKey = fold(res.real.replace(/\\/g, '/').replace(/\/+$/, ''));
            }
            items.push({
                source,
                pkg,
                area,
                normKey: fold(area.relPath),
                ...(realKey !== undefined ? { realKey } : {}),
            });
        }
    }
    items.sort((a, b) => {
        if (a.source.id !== b.source.id)
            return a.source.id < b.source.id ? -1 : 1;
        if (a.area.root !== b.area.root)
            return a.area.root < b.area.root ? -1 : 1;
        if (a.normKey !== b.normKey)
            return a.normKey < b.normKey ? -1 : 1;
        return 0;
    });
    for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
            const a = items[i];
            const b = items[j];
            if (isLegitParentChild(a, b))
                continue;
            let reason = null;
            if (a.area.root === b.area.root) {
                if (a.normKey === b.normKey) {
                    reason = 'same-path';
                }
                else if (a.normKey.startsWith(b.normKey + '/') || b.normKey.startsWith(a.normKey + '/')) {
                    reason = 'unlinked-nesting';
                }
            }
            if (reason === null && a.realKey !== undefined && b.realKey !== undefined) {
                if (a.realKey === b.realKey
                    || a.realKey.startsWith(b.realKey + '/')
                    || b.realKey.startsWith(a.realKey + '/')) {
                    reason = 'realpath-overlap';
                }
            }
            if (reason !== null) {
                if (!conflictAreas.has(a.area)) {
                    conflictAreas.add(a.area);
                    conflicts.push({
                        sourceId: a.source.id,
                        pkg: a.pkg,
                        area: a.area,
                        otherSourceId: b.source.id,
                        otherPath: b.area.relPath,
                        reason,
                    });
                }
                if (!conflictAreas.has(b.area)) {
                    conflictAreas.add(b.area);
                    conflicts.push({
                        sourceId: b.source.id,
                        pkg: b.pkg,
                        area: b.area,
                        otherSourceId: a.source.id,
                        otherPath: a.area.relPath,
                        reason,
                    });
                }
            }
        }
    }
    return { conflicts, conflictAreas };
}
/**
 * dshHome 相对 OS home 的前缀（规划术语：`dshHomePrefixInOsHome`）。
 *
 * 只认同一个目录边界：`C:/Users/x` 与 `C:/Users/x/.dsh` → `.dsh`；`C:/Users/x2/.dsh` → null。
 * dshHome 不在 OS home 内、或任一参数缺失 → null（调用方据此判定「不是 A 声明场景」）。
 * 两者相等（dshHome === osHome）→ 空串（合法前缀：声明路径就是 dshHome 相对路径）。
 * Windows 形态路径按大小写不敏感比较（NTFS），返回的后缀保留 dshHomeDir 的原始大小写。
 */
export function dshHomePrefixInOsHome(osHomeDir, dshHomeDir) {
    if (typeof osHomeDir !== 'string' || typeof dshHomeDir !== 'string')
        return null;
    const home = foldDir(osHomeDir);
    const dsh = foldDir(dshHomeDir);
    if (home === '/' || dsh === '/')
        return null;
    const caseFold = looksLikeWindowsAbs(home) || looksLikeWindowsAbs(dsh);
    const cmpHome = caseFold ? home.toLowerCase() : home;
    const cmpDsh = caseFold ? dsh.toLowerCase() : dsh;
    if (cmpDsh === cmpHome)
        return '';
    if (!cmpDsh.startsWith(cmpHome + '/'))
        return null;
    const rel = dsh.slice(home.length + 1);
    return rel === '' ? null : rel;
}
/**
 * 把「OS home 相对路径」换算成「dshHome 相对路径」：`('.dsh', '.dsh/bot')` → `'bot'`。
 *
 * 前缀必须按完整路径段匹配：`.dshx/bot` 不命中 `.dsh` → null。
 * rel 等于前缀 → 空串（dshHome 根本身）。prefix 为 null（未知）→ null；prefix 为空串
 * （两个根重合）→ rel 原样返回。Windows 下按大小写不敏感比较（NTFS）。
 * rel 必须已经归一化：本函数只做换算，不替调用方修路径。
 */
export function dshHomeRelOfOsHomeRel(prefix, rel) {
    if (prefix === null)
        return null;
    const normRel = normalizeHomeRel(rel);
    if (normRel === null || normRel !== rel)
        return null;
    const foldedPrefix = prefix.replace(/\\/g, '/').replace(/\/+$/, '');
    if (foldedPrefix === '')
        return normRel;
    const normPrefix = normalizeHomeRel(foldedPrefix);
    if (normPrefix === null || normPrefix !== foldedPrefix)
        return null;
    const caseFold = process.platform === 'win32';
    const cmpPrefix = caseFold ? normPrefix.toLowerCase() : normPrefix;
    const cmpRel = caseFold ? normRel.toLowerCase() : normRel;
    if (cmpRel === cmpPrefix)
        return '';
    if (!cmpRel.startsWith(cmpPrefix + '/'))
        return null;
    return normRel.slice(normPrefix.length + 1);
}
/**
 * 收集所有 cache 区域的洞（只报告、不收录）。
 *
 * 内置来源里的 cache 区域与自述声明里的 cache 区域都算：只要区域角色是 cache，它的
 * relPath 与整棵子树就必须在收集侧被挖掉（否则「配置区域在前、cache 文件在后」的遍历顺序
 * 会把缓存悄悄带进包）。按 root + rel 去重，保持来源顺序。
 */
export function cacheHolesOf(sources) {
    const holes = [];
    const seen = new Set();
    for (const source of sources) {
        for (const area of source.areas) {
            if (area.role !== 'cache' || areaBackup(area) !== 'skip')
                continue;
            const rel = area.root === 'absolute'
                ? normalizeStoredAbsolute(area.relPath)
                : normalizeHomeRel(area.relPath);
            if (rel === null)
                continue;
            const key = area.root + '\u0000' + rel;
            if (seen.has(key))
                continue;
            seen.add(key);
            holes.push({ root: area.root, rel });
        }
    }
    return holes;
}
/**
 * rel 是否落在某个 cache 洞里（root 必须相等，按完整路径段判定）。
 *
 * `bot/chat-index.sqlite` 命中洞 `bot/chat-index.sqlite`；`bot/chat-index.sqlite.bak`
 * 与 `botx/chat-index.sqlite` 都不命中。rel 先归一化，非法路径一律不命中。
 */
export function isUnderCacheHole(root, rel, holes) {
    const norm = root === 'absolute' ? normalizeStoredAbsolute(rel) : normalizeHomeRel(rel);
    if (norm === null)
        return false;
    for (const hole of holes) {
        if (hole.root !== root)
            continue;
        if (isRelWithin(norm, hole.rel))
            return true;
    }
    return false;
}
/**
 * 目录区域的排除判定（issue：**excludeRel 是区域相对路径，rel 是 home 相对路径**）。
 *
 * 必须先把 rel 折成区域相对再比：`excludeRel: ['uploads']` 配 `.dsh-wallpaper-engine` 区域时，
 * 真正的判别对象是 `uploads/a.mp4`（区域相对），不是 `.dsh-wallpaper-engine/uploads/a.mp4`（home 相对）——
 * 直接拿 home 相对路径去 startsWith，排除项永远不命中，缓存与大资产会悄悄跟着配置分区一起进包。
 */
export function isExcludedRel(area, rel) {
    if (isExcludedByDeclaration(area, rel))
        return true;
    // v1 固定语义：父子扣除恒生效，绝不可关闭
    return isDeductedRel(area, rel);
}
/** 作者手写的 `excludeRel` 是否命中（不含父子扣除 —— 报告要把两者分开数） */
export function isExcludedByDeclaration(area, rel) {
    const inner = innerRelOf(area, rel);
    if (inner === null || inner === '')
        return false;
    return matchesAnyRel(area.excludeRel ?? [], inner);
}
/** 父子扣除（`V3-D-01` 派生的 `deductedRel`）是否命中 —— 「这块已经归子区域了」 */
export function isDeductedRel(area, rel) {
    const inner = innerRelOf(area, rel);
    if (inner === null || inner === '')
        return false;
    return matchesAnyRel(area.deductedRel ?? [], inner);
}
/** rel 剥成区域相对（不在区域内 = null；区域自身 = 空串） */
function innerRelOf(area, rel) {
    if (rel === area.relPath)
        return '';
    return rel.startsWith(area.relPath + '/') ? rel.slice(area.relPath.length + 1) : null;
}
/**
 * 区域相对路径模式匹配（`include` 与 `exclude` 共用同一套规则）：
 *  1. 不含通配符的普通名称：按区域根下的相对路径精确匹配（目录命中自身及子树，不命中 `nested/diag`）；
 *  2. 不含 `/` 且包含通配符（如 `*.log`）：按文件名在任意层级匹配；
 *  3. 包含 `/` 的模式（如 `diag/**`、`diag/*`）：按区域根下的相对路径匹配；
 *  4. `*` 不跨越 `/`，`**` 跨越任意层级（含 0 层，作为完整路径段时命中目录自身及其子树）。
 */
export function matchesAreaPatterns(patterns, inner) {
    const normInner = inner.replace(/\\/g, '/');
    for (const rawEx of patterns) {
        const ex = rawEx.replace(/\\/g, '/');
        if (ex.includes('*')) {
            if (globSegmentMatch(ex, normInner))
                return true;
            if (!ex.includes('/') && globSegmentMatch(ex, normInner.slice(normInner.lastIndexOf('/') + 1)))
                return true;
            continue;
        }
        if (normInner === ex || normInner.startsWith(ex + '/'))
            return true;
    }
    return false;
}
/** 区域相对路径是否命中任一条排除模式（手写排除与父子扣除共用同一套匹配口径） */
function matchesAnyRel(patterns, inner) {
    return matchesAreaPatterns(patterns, inner);
}
/**
 * 通配匹配：`*` 只吃**一个路径段内**的字符，`**` 吃**任意多段**（含零段）。
 *
 * 为什么不把 pattern 拼成一条正则：`a/** /b`（去掉空格）要同时命中 `a/b`、`a/x/b`、`a/x/y/b`，
 * 而正则里没有「零或多段」的原语 —— `.*` 会把 `/` 一起吃掉变成跨层误配，`[^/]*` 又一层都跨不了，
 * 拼出来的正则要么多收要么少收（后者意味着 `exclude: ["diag/**"]` 只排掉一层）。
 * 段级动态规划没有这个问题，且 `a**b` 这类写法自然退化成「同一段里两个 `*`」。
 */
function globSegmentMatch(pattern, value) {
    const pSegs = pattern.split('/');
    const vSegs = value.split('/');
    // dp[j] = 「pattern 已用掉的段」能否匹配 value 的前 j 段
    let dp = new Array(vSegs.length + 1).fill(false);
    dp[0] = true;
    for (const seg of pSegs) {
        const next = new Array(vSegs.length + 1).fill(false);
        if (seg === '**') {
            // `**` 匹配 0..n 段：只要前面某一处已经可达，从这里往后的每个 j 都可达
            let reachable = false;
            for (let j = 0; j <= vSegs.length; j += 1) {
                reachable = reachable || dp[j] === true;
                next[j] = reachable;
            }
        }
        else {
            const re = new RegExp('^' + seg.split('').map((ch) => (ch === '*'
                ? '[^/]*'
                : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
            for (let j = 1; j <= vSegs.length; j += 1) {
                next[j] = dp[j - 1] === true && re.test(vSegs[j - 1]);
            }
        }
        dp = next;
    }
    return dp[vSegs.length] === true;
}
/** rel 是否属于该区域（文件区域 = 精确相等；目录区域 = 精确相等或前缀） */
export function relInArea(area, rel) {
    if (rel === area.relPath)
        return true;
    return rel.startsWith(area.relPath + '/');
}
export function areaOfPath(entries, rootOrRel, maybeRel) {
    let root;
    let rel;
    if (maybeRel === undefined) {
        root = 'osHome';
        rel = rootOrRel;
    }
    else {
        root = rootOrRel;
        rel = maybeRel;
    }
    const norm = root === 'absolute' ? normalizeStoredAbsolute(rel) : normalizeHomeRel(rel);
    if (norm === null)
        return null;
    let best = null;
    for (const entry of entries) {
        if (entry.area.root !== root)
            continue;
        if (!relInArea(entry.area, norm))
            continue;
        if (isExcludedRel(entry.area, norm))
            continue;
        if (best === null || entry.area.relPath.length > best.area.relPath.length)
            best = entry;
    }
    return best;
}
/** 内置区域的覆盖集：按 root 分组，只收「可收集」角色（cache 不产生覆盖） */
function builtinCoverage(builtin) {
    const cover = {
        osHome: [],
        dshHome: [],
        absolute: [],
    };
    for (const source of builtin) {
        for (const area of source.areas) {
            // 内置 cache 是「知道但不带」，不得挡住用户对同一路径的声明（计划 D2a）。
            if (sectionOfRole(area.role) === null)
                continue;
            if (area.root === 'absolute') {
                cover.absolute.push({ sourceId: source.id, root: 'absolute', relPath: area.relPath });
                continue;
            }
            const rel = normalizeHomeRel(area.relPath);
            if (rel === null)
                continue;
            const entry = { sourceId: source.id, root: area.root, relPath: rel };
            if (area.root === 'dshHome')
                cover.dshHome.push(entry);
            else
                cover.osHome.push(entry);
        }
    }
    return cover;
}
/** rel 是否被任一同 root 的内置区域覆盖（含其子树），命中返回命中的内置来源 */
function coveredBy(rel, bases) {
    for (const base of bases) {
        if (isRelWithin(rel, base.relPath))
            return base;
    }
    return null;
}
/** 区域属于哪一类：绝对路径优先（它可能来自任何来源），其余按来源是否自述 */
export function coverageClassOf(source, area) {
    if (area.root === 'absolute')
        return 'absolute';
    return source.id.startsWith('declared:') ? 'declared' : 'builtin';
}
/**
 * 覆盖集三分组（`P1-2`）。
 *
 * 与旧的 `builtinCoverage` 的差别：那个只回答「内置挡住了哪些声明」，把「声明之间也互相
 * 重叠」「absolute 区域既可能来自内置也可能来自声明」两种情况丢在了视野外。这里先按类别把
 * 覆盖面摊平，优先级由 `convergeOwners` 单独决定 —— 归类与裁决分开，报告才能解释「谁盖了谁」。
 *
 * 只收「可收集角色」（cache 不产生覆盖）：cache 是「知道但不带」，不得挡住别人对同一路径的声明。
 */
export function ownerCoverage(sources) {
    const empty = () => ({ osHome: [], dshHome: [], absolute: [] });
    const out = { builtin: empty(), declared: empty(), absolute: empty() };
    for (const source of sources) {
        for (const area of source.areas) {
            if (sectionOfRole(area.role) === null)
                continue;
            const bucket = out[coverageClassOf(source, area)];
            if (area.root === 'absolute') {
                const abs = normalizeStoredAbsolute(area.relPath);
                if (abs !== null)
                    bucket.absolute.push(abs);
                continue;
            }
            const rel = normalizeHomeRel(area.relPath);
            if (rel === null)
                continue;
            if (area.root === 'dshHome')
                bucket.dshHome.push(rel);
            else
                bucket.osHome.push(rel);
        }
    }
    return out;
}
/** 优先级：内置 > 声明 > absolute（同组内按 source.id 字典序确定性裁决，不依赖输入顺序） */
const COVERAGE_PRECEDENCE = { builtin: 0, declared: 1, absolute: 2 };
/**
 * 全来源 owner 收敛（`P1-2` / P1-1）。
 *
 * 规则：同一 `root + relPath` 只留一个来源，先按 `COVERAGE_PRECEDENCE` 裁决（内置 > 声明 > absolute），
 * 同类别内按 `source.id` 升序（码点字典序）确定性裁决，**绝不依赖对象/数组遍历顺序**。
 * **每一次丢都产出一条 `OwnerConvergenceDrop`**，点名胜出者 —— 计划要求「双 owner 可解释」，
 * 静默挑一个会让同一份数据在两台机器上进不同分区，且用户看不到它去哪了。
 *
 * 注意：`ownerOfRef` 遇到跨来源同路径会抛错（那是收集期的最后一道保险）。收敛器负责在
 * **收集之前**把这种重复消解掉，两者配合而不是互相替代。
 */
export function convergeOwners(sources) {
    const winner = new Map();
    const drops = [];
    const droppedKeys = new Set();
    for (const source of sources) {
        for (const area of source.areas) {
            const key = area.root + '\u0000' + area.relPath;
            const cls = coverageClassOf(source, area);
            const current = winner.get(key);
            if (current === undefined) {
                winner.set(key, { source, area, class: cls });
                continue;
            }
            if (current.source.id === source.id)
                continue;
            const challengerWins = COVERAGE_PRECEDENCE[cls] < COVERAGE_PRECEDENCE[current.class]
                || (COVERAGE_PRECEDENCE[cls] === COVERAGE_PRECEDENCE[current.class] && source.id < current.source.id);
            const loser = challengerWins
                ? { source: current.source, area: current.area, class: current.class, sourceId: current.source.id }
                : { source, area, class: cls, sourceId: source.id };
            if (challengerWins)
                winner.set(key, { source, area, class: cls });
            drops.push({
                sourceId: loser.sourceId,
                pkg: loser.source.packages[0] ?? loser.sourceId,
                root: area.root,
                relPath: area.relPath,
                class: loser.class,
                claimedBy: winner.get(key).source.id,
            });
            droppedKeys.add(loser.sourceId + '\u0000' + area.root + '\u0000' + area.relPath);
        }
    }
    const kept = [];
    const dropped = [];
    for (const source of sources) {
        const areas = source.areas.filter((area) => !droppedKeys.has(source.id + '\u0000' + area.root + '\u0000' + area.relPath));
        if (areas.length === 0 && source.areas.length > 0)
            dropped.push(source);
        else
            kept.push(areas.length === source.areas.length ? source : { ...source, areas });
    }
    return { kept, dropped, drops };
}
/**
 * 内置区域已覆盖路径上的声明消解（计划 §3.1 D2a）。
 *
 * 规则：同一物理目录不得被两个来源同时认领 —— 内置已覆盖的路径上，用户声明的区域丢弃并
 * 记一条 shadow；只有「可收集角色」（sectionOfRole !== null）的内置区域产生覆盖，内置
 * cache 不挡声明。声明相对 OS home 时，若 `prefix` 已知（dshHome 在 OS home 内的相对前缀），
 * 先换算到 dshHome 再比；换算不命中（`.dshx/...`、段边界外）就保留，绝不按字符串前缀猜。
 *
 * 返回值采用「kept / dropped / shadowed」三态：
 *  - kept：至少还有一个区域存活的声明来源（areas 已剥掉被挡区域）；
 *  - dropped：所有区域都被挡掉、整条不再出现的声明来源；
 *  - shadowed：逐区域的命中明细（pkg = 首个包名，path = 用户声明的原始 relPath）。
 * 声明区域覆盖内置区域的反向情况（例如声明整个 `.dsh`）不在本函数拆分范围 —— 计划只要求
 * 处理「内置已覆盖路径上的声明」，拆子树需要新的采集语义，留给后续步骤。
 */
export function resolveDeclaredOverlaps(builtin, declared, prefix = null) {
    const cover = builtinCoverage(builtin);
    const prefixRel = prefix === null ? null : prefix === '' ? '' : normalizeHomeRel(prefix);
    const kept = [];
    const dropped = [];
    const shadowed = [];
    for (const source of declared) {
        const pkg = source.packages[0] ?? source.id;
        const remaining = [];
        for (const area of source.areas) {
            let covered = null;
            if (area.root === 'absolute') {
                covered = coveredBy(area.relPath, cover.absolute);
            }
            else {
                const rel = normalizeHomeRel(area.relPath);
                if (rel !== null) {
                    if (area.root === 'dshHome') {
                        covered = coveredBy(rel, cover.dshHome);
                        if (covered === null && prefixRel !== null) {
                            const asOsHome = prefixRel === '' ? rel : prefixRel + '/' + rel;
                            covered = coveredBy(asOsHome, cover.osHome);
                        }
                    }
                    else {
                        covered = coveredBy(rel, cover.osHome);
                        if (covered === null && prefixRel !== null) {
                            // A 声明落在 $DSH_HOME 内：换算成 dshHome 相对再看内置是否已覆盖。
                            const mapped = dshHomeRelOfOsHomeRel(prefixRel, rel);
                            if (mapped !== null && mapped !== '')
                                covered = coveredBy(mapped, cover.dshHome);
                        }
                    }
                }
            }
            if (covered !== null) {
                shadowed.push({
                    pkg,
                    path: area.relPath,
                    root: area.root,
                    shadowedBy: {
                        sourceId: covered.sourceId,
                        root: covered.root,
                        relPath: covered.relPath,
                    },
                });
            }
            else {
                remaining.push(area);
            }
        }
        if (remaining.length === 0)
            dropped.push(source);
        else
            kept.push({ ...source, areas: remaining });
    }
    return { kept, dropped, shadowed };
}
/**
 * C 类（第三方插件自带、落在 `$DSH_HOME/plugin-data/<pkg>/` 下）的预留根来源。
 *
 * 形状固定为三段：`plugin-data/<pkg>` 是 config（并排除 assets/cache 子树）、
 * `.../assets` 是 assets、`.../cache` 是 cache（只报告不收录）。包名必须是合法 npm 名
 * （小写、可带 @scope/），非法包名直接丢弃 —— 包名要拼进磁盘路径，`..`、反斜杠与绝对
 * 路径形态一律不猜。同名包按首次出现去重。
 */
/**
 * dshHome 根下被内置来源认领的顶层目录名（S3：extras 让位的静态依据）。
 *
 * 纯函数、只看内置来源表：动态声明的区域要等扫描后才知，不能进这条静态判据。
 */
/** C 方案的预留根（DSH home 下的顶层目录名）：pluginData 的区域族，不是任何插件的数据目录 */
export const RESERVED_PLUGIN_DATA_ROOT = 'plugin-data';
/**
 * extras 必须让位的 `$DSH_HOME` 顶层段。
 *
 * `prefix` 是本机「OS home → $DSH_HOME」的相对前缀（`dshHomePrefixInOsHome` 的结果）：
 * 传了就**同时**把 osHome 区域换算进 dshHome 命名空间 —— 当 `$DSH_HOME` 落在系统家目录
 * 里面时（默认 `~/.dsh` 就是），`.dsh/xxx` 与 `xxx` 指的是同一块数据；只认 dshHome 区域
 * 会让 pluginData 收 `xxx`、extras 又收一遍 `.dsh/xxx`（审计 AU-4 的双收）。
 * 缺省 null = 不换算（静态清单口径，供源码级守卫与本机无关的场景用）。
 */
export function claimedDshHomeTopLevels(sources = BUILTIN_PLUGIN_DATA_SOURCES, prefix = null) {
    // C 方案的预留根不是「来源区域」，但同样归 pluginData 管：一并让位，别让它落进 extras。
    const out = new Set([RESERVED_PLUGIN_DATA_ROOT]);
    for (const source of sources) {
        for (const area of source.areas) {
            const rel = area.root === 'dshHome'
                ? area.relPath
                : (prefix === null ? null : dshHomeRelOfOsHomeRel(prefix, area.relPath));
            if (rel === null)
                continue;
            const top = rel.split('/')[0];
            if (top !== undefined && top !== '')
                out.add(top);
        }
    }
    return [...out].sort();
}
/** 预留根清单的读取上限（超过即停并报码：目录可能被其它进程灌满，遍历成本不受控） */
export const RESERVED_ROOT_MAX_ENTRIES = 1000;
/**
 * 声明区域规模软上限（P2-11 / F4-16，由 `node scripts/bench-area-scale.mjs` 实测定值）：
 * 压测 parseDeclaredAreas + convergeOwners + parentDeductions + areasForSection：
 *   10 areas   → P50 0.08ms / P99 0.67ms
 *   50 areas   → P50 0.35ms / P99 0.93ms
 *   100 areas  → P50 0.65ms / P99 0.81ms
 *   200 areas  → P50 2.23ms / P99 2.33ms
 *   500 areas  → P50 17.83ms / P99 23.42ms
 *   1000 areas → P50 65.72ms / P99 68.89ms（越过 50ms 交互预算拐点）
 * 据此把单包上限设 100（P99 < 1ms）、跨包总上限设 500（P99 < 25ms），超限截断并告警。
 */
export const MAX_DECLARED_AREAS_PER_PACKAGE = 100;
export const MAX_TOTAL_DECLARED_AREAS = 500;
/** 嵌套 `children` 的最大深度（顶层区域为 1，防止恶意深层嵌套） */
export const MAX_DECLARED_NESTING_DEPTH = 5;
export function reservedRootSources(packageNames) {
    const out = [];
    const seen = new Set();
    for (const name of packageNames) {
        if (typeof name !== 'string' || !isNpmPackageName(name))
            continue;
        if (seen.has(name))
            continue;
        seen.add(name);
        const base = 'plugin-data/' + name;
        out.push({
            id: 'reserved:' + name,
            packages: [name],
            evidence: 'fixture',
            areas: [
                { root: 'dshHome', relPath: base, role: 'config', excludeRel: ['assets', 'cache'] },
                { root: 'dshHome', relPath: base + '/assets', role: 'assets' },
                { root: 'dshHome', relPath: base + '/cache', role: 'cache' },
            ],
        });
    }
    return out;
}
/** npm 包名（含 scope）的保守形状：全小写；不含 `/` 以外的路径分隔符；拒绝 `.`/`..` 段 */
function isNpmPackageName(name) {
    if (name.includes('..') || name.includes('\\'))
        return false;
    return /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name);
}
/**
 * 声明条目合法的 12 个契约字段名（`P1-10` 未知键差集；与 `docs/contracts/plugin-data-declaration.md` 同口径）。
 */
export const KNOWN_DECLARED_AREA_KEYS = new Set([
    'path', 'role', 'backup', 'id', 'children', 'include', 'exclude', 'env', 'required', 'label',
    'resolve', 'allowOutsideHome',
]);
/** 把声明里的 path 原值变成可读的报告文本（不回读、不修正；toString 抛错时退回空串） */
function describeDeclaredPath(value) {
    if (typeof value === 'string')
        return value;
    if (value === undefined || value === null)
        return '';
    try {
        return String(value);
    }
    catch {
        return '';
    }
}
/** 显示名的长度上限（界面一行放得下；超出按非法处理，不截断也不丢区域） */
const MAX_AREA_LABEL_CHARS = 40;
/** 多语言 label 允许的最大语言键数（防恶意声明塞入海量键） */
const MAX_AREA_LABEL_LOCALES = 20;
const LOCALE_KEY_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
function normalizeLabelText(value) {
    if (typeof value !== 'string')
        return undefined;
    const text = value.trim();
    if (text === '' || text.length > MAX_AREA_LABEL_CHARS)
        return undefined;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(text))
        return undefined;
    return text;
}
/**
 * 归一化声明方的显示名：**只影响文案**，所以形状不合就当成「没写」—— 不丢区域、不猜修正。
 * 支持两种形态：
 *  1. 单字符串：1–40 字符非空、不含控制字符；
 *  2. 多语言对象（如 `{ "zh": "上传素材", "en": "Uploads" }`）：1–20 个合法语言键，每个值为 1–40 字符非空无控制字符字符串。
 */
export function normalizeAreaLabel(value) {
    if (typeof value === 'string')
        return normalizeLabelText(value);
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return undefined;
    const entries = Object.entries(value);
    if (entries.length === 0 || entries.length > MAX_AREA_LABEL_LOCALES)
        return undefined;
    const out = {};
    for (const [k, v] of entries) {
        if (!LOCALE_KEY_RE.test(k))
            return undefined;
        const text = normalizeLabelText(v);
        if (text === undefined)
            return undefined;
        out[k] = text;
    }
    return out;
}
/**
 * 按当前语言解析声明方显示名（纯函数，可在宿主与 UI 共享）。
 *
 * 回退顺序：精确匹配（大小写不敏感）→ 主语言前缀匹配（`zh-CN` ↔ `zh`）→ `en` → `zh` → 首个键值。
 */
export function resolveAreaLabel(label, locale = 'zh') {
    if (label === undefined)
        return undefined;
    if (typeof label === 'string')
        return label;
    const entries = Object.entries(label);
    if (entries.length === 0)
        return undefined;
    const target = locale.trim().toLowerCase();
    const primary = target.split('-')[0] ?? target;
    const findBy = (pred) => {
        for (const [k, v] of entries) {
            if (pred(k.toLowerCase()))
                return v;
        }
        return undefined;
    };
    return (findBy((k) => k === target)
        ?? findBy((k) => k === primary || k.startsWith(primary + '-'))
        ?? findBy((k) => k === 'en' || k.startsWith('en-'))
        ?? findBy((k) => k === 'zh' || k.startsWith('zh-'))
        ?? entries[0]?.[1]);
}
/**
 * 归一化声明方的稳定身份：小写字母/数字开头，其余只允许小写字母、数字、`.`、`_`、`-`，
 * 总长 1–40。
 *
 * 形状非法返回 null（调用方据此丢弃**整条区域**：身份是勾选状态的锚，静默改名会让用户
 * 的勾选悄悄漂到另一块数据上）。
 */
export function normalizeAreaId(value) {
    if (typeof value !== 'string')
        return null;
    const text = value.trim();
    if (text === '' || text.length > 40)
        return null;
    return /^[a-z0-9][a-z0-9._-]*$/.test(text) ? text : null;
}
/** 一份声明里允许点名的单项告警上限（一条坏声明不该把报告撑到几千行） */
const MAX_DECLARED_WARNINGS = 20;
function pushDeclaredWarning(sink, next) {
    if (sink.list.length >= sink.maxWarnings) {
        sink.overflow += 1;
        return;
    }
    sink.list.push(next);
}
/**
 * 收集 `include` / `exclude`：合法项归一化后保留，非法项进 warnings 点名。
 *
 * 为什么逐项判而不是一次 `map(...).filter(...)`：`filter` 会让 `exclude: ["cache/"]` 这条规则
 * 整个消失，且没有任何可见痕迹 —— 作者以为排掉了缓存，包里照样有（静默失效比报错更贵）。
 */
/** 协议 §5.5 明确不支持的 glob 元字符（`?`、`[...]`、`{a,b}`、以 `!` 开头的取反）。 */
export function hasUnsupportedGlobSyntax(pattern) {
    return pattern.startsWith('!') || /[?[\]{}]/.test(pattern);
}
function collectPatterns(raw, field, path, warnings) {
    if (raw === undefined)
        return [];
    if (!Array.isArray(raw)) {
        pushDeclaredWarning(warnings, { path, field, value: describeDeclaredPath(raw) });
        return [];
    }
    const out = [];
    for (const item of raw) {
        const norm = normalizeDeclaredRel(item);
        if (norm === null || hasUnsupportedGlobSyntax(norm)) {
            pushDeclaredWarning(warnings, { path, field, value: describeDeclaredPath(item) });
        }
        else {
            out.push(norm);
        }
    }
    return out;
}
/** 收集 `env`：非字符串、空串或纯空白元素均按非法项告警并丢弃（P2-02：三端口径一致） */
function collectEnvNames(raw, path, warnings) {
    if (raw === undefined)
        return [];
    if (!Array.isArray(raw)) {
        pushDeclaredWarning(warnings, { path, field: 'env', value: describeDeclaredPath(raw) });
        return [];
    }
    const out = [];
    for (const item of raw) {
        if (typeof item === 'string' && item.trim() !== '') {
            out.push(item.trim());
            continue;
        }
        pushDeclaredWarning(warnings, { path, field: 'env', value: describeDeclaredPath(item) });
    }
    return out;
}
/**
 * `include` 白名单判定（与 `exclude` 共用 `matchesAreaPatterns` 同一套匹配语义；空清单 = 全部命中）。
 *
 * 注意：区域自身（`rel === ''`）对非空 `include` 返回 false（文件/目录自身不是子路径）。
 */
export function isWithinAnyPrefix(rel, prefixes) {
    if (prefixes.length === 0)
        return true;
    if (rel === '')
        return false;
    return matchesAreaPatterns(prefixes, rel);
}
/**
 * 解析一个已安装插件 package.json 里的自述声明（dsh.dataDirs），**逐区域**判定。
 *
 * 契约（对外文档见 docs/contracts/plugin-data-declaration.md）：
 *   { "dsh": { "dataDirs": [ { "path": ".my-plugin", "role": "config", "env": ["MY_PLUGIN_DIR"] } ] } }
 *
 * 与旧 parseDeclaredDataDirs 的差别：单个区域非法只丢该条（进 dropped），合法区域照常保留，
 * 不再「一条坏声明作废整包」。形状不认识（manifest/dsh/dataDirs 不是对象或数组）仍返回
 * source: null 且 dropped 为空 —— 那是「没有声明」，不是「声明坏了」。
 * role 缺省 config（只认 assets/cache）；`include`/`exclude` 里的非法路径、`env` 里的非字符串
 * 逐项进 `warnings`（区域照常保留，不再静默过滤 —— 作者写了 `exclude: ["cache/"]` 必须能看见它没生效）。
 * 新字段（都可不写）：`id`（稳定身份，形状非法或同源重复 → 整条丢弃）、`backup`（take/skip，
 * 与 role 正交）、`include`（只收这些子路径）、`required`
 * （没有就在导出时告警）。
 * path 以 dshHome 保留前缀 `@$` 开头的区域整条丢弃（reason: 'reserved-prefix'），不剥前缀猜根。
 */
export function parseDeclaredAreas(packageName, manifest, options) {
    const empty = { source: null, areas: [], dropped: [], warnings: [], warningsOverflow: 0, areasTruncated: 0 };
    if (manifest === null || typeof manifest !== 'object')
        return empty;
    const dsh = manifest.dsh;
    if (dsh === null || typeof dsh !== 'object')
        return empty;
    const rawVersion = dsh.dataDirsVersion;
    if (rawVersion !== undefined && rawVersion !== DATA_DIRS_PROTOCOL_VERSION) {
        return {
            source: null,
            areas: [],
            dropped: [{ path: '(dsh.dataDirsVersion)', reason: 'unsupported-protocol-version' }],
            warnings: [],
            warningsOverflow: 0,
            areasTruncated: 0,
        };
    }
    const raw = dsh.dataDirs;
    if (raw === undefined)
        return empty;
    if (!Array.isArray(raw) || raw.length === 0) {
        return {
            source: null,
            areas: [],
            dropped: [{ path: '(dsh.dataDirs)', reason: 'invalid-data-dirs' }],
            warnings: [],
            warningsOverflow: 0,
            areasTruncated: 0,
        };
    }
    const areas = [];
    const dropped = [];
    const warningSink = {
        list: [],
        maxWarnings: options?.unlimitedWarnings === true ? Number.POSITIVE_INFINITY : MAX_DECLARED_WARNINGS,
        overflow: 0,
    };
    /** 同一来源内手写 id 去重表 */
    const seenIds = new Set();
    let visitedNodes = 0;
    let areasTruncated = 0;
    /** 统计超限时整棵未访问子树的节点总数（诚实计入 areasTruncated） */
    const countNodes = (node, depth) => {
        let total = 1;
        if (depth < MAX_DECLARED_NESTING_DEPTH && node !== null && typeof node === 'object' && !Array.isArray(node)) {
            const ch = node.children;
            if (Array.isArray(ch)) {
                for (const sub of ch)
                    total += countNodes(sub, depth + 1);
            }
        }
        return total;
    };
    /**
     * 前序 DFS 展开嵌套 `children` 为摊平 `PluginDataArea[]`：
     *  - 父恒在子之前进入 `areas`（`parentIndex < childIndex`）；
     *  - 位置随父（子 `path` 相对父），策略不继承（`role`/`backup`/`include`/`exclude`/`required` 各自独立）；
     *  - 父级静态字面 `exclude` 直接覆盖子节点 `path` 时报 `child-excluded-by-parent` 并丢弃该子节点。
     */
    const visitList = (list, depth, parent, pathPrefix) => {
        for (let index = 0; index < list.length; index += 1) {
            const item = list[index];
            if (visitedNodes >= MAX_DECLARED_AREAS_PER_PACKAGE) {
                areasTruncated += countNodes(item, depth);
                continue;
            }
            visitedNodes += 1;
            const loc = `${pathPrefix}[${index}]`;
            if (depth > MAX_DECLARED_NESTING_DEPTH) {
                const rawPath = item !== null && typeof item === 'object' && !Array.isArray(item)
                    ? describeDeclaredPath(item.path)
                    : '';
                dropped.push({ path: rawPath !== '' ? rawPath : `(${loc})`, reason: 'max-depth-exceeded' });
                continue;
            }
            if (item === null || typeof item !== 'object' || Array.isArray(item)) {
                dropped.push({ path: `(${loc})`, reason: 'not-an-object' });
                continue;
            }
            const rec = item;
            // `@$` 是 dshHome 的保留前缀：自述声明一律相对 OS home，出现该前缀说明条目在试探编码空间，
            // 整条丢弃（不剥前缀、不猜根），避免与 dshHome 区域撞同一身份。
            if (typeof rec.path === 'string' && rec.path.trim().startsWith('@$')) {
                dropped.push({ path: rec.path, reason: 'reserved-prefix' });
                continue;
            }
            const relSeg = normalizeDeclaredRel(rec.path);
            if (relSeg === null) {
                dropped.push({ path: describeDeclaredPath(rec.path), reason: 'invalid-path' });
                continue;
            }
            const fullRelPath = parent !== null ? parent.relPath + '/' + relSeg : relSeg;
            if (parent !== null) {
                const excludedByParent = parent.literalExcludes.some((ex) => ex === relSeg || relSeg.startsWith(ex + '/'));
                if (excludedByParent) {
                    dropped.push({ path: fullRelPath, reason: 'child-excluded-by-parent' });
                    continue;
                }
            }
            for (const key of Object.keys(item)) {
                if (!KNOWN_DECLARED_AREA_KEYS.has(key)) {
                    pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: key });
                }
            }
            let role = 'config';
            if (rec.role !== undefined) {
                if (rec.role === 'config' || rec.role === 'assets' || rec.role === 'cache') {
                    role = rec.role;
                }
                else {
                    pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'role', value: describeDeclaredPath(rec.role) });
                }
            }
            let backup;
            if (rec.backup !== undefined) {
                if (rec.backup === 'take' || rec.backup === 'skip') {
                    backup = rec.backup;
                }
                else {
                    pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'backup', value: describeDeclaredPath(rec.backup) });
                }
            }
            let required = false;
            if (rec.required !== undefined) {
                if (typeof rec.required === 'boolean')
                    required = rec.required;
                else
                    pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'required', value: describeDeclaredPath(rec.required) });
            }
            const label = normalizeAreaLabel(rec.label);
            if (rec.label !== undefined && label === undefined) {
                pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'label', value: describeDeclaredPath(rec.label) });
            }
            const declaredId = rec.id === undefined ? null : normalizeAreaId(rec.id);
            if (rec.id !== undefined && declaredId === null) {
                dropped.push({ path: fullRelPath, reason: 'invalid-id' });
                continue;
            }
            if (declaredId !== null && seenIds.has(declaredId)) {
                dropped.push({ path: fullRelPath, reason: 'duplicate-id' });
                continue;
            }
            const includes = collectPatterns(rec.include, 'include', fullRelPath, warningSink);
            const envOverrides = collectEnvNames(rec.env, fullRelPath, warningSink);
            const excludes = collectPatterns(rec.exclude, 'exclude', fullRelPath, warningSink);
            // `resolve` 非法只丢这个字段（区域仍在，退回用 path），不像 path 非法那样整条丢。
            let resolve;
            if (rec.resolve !== undefined) {
                const isObj = typeof rec.resolve === 'object' && rec.resolve !== null && !Array.isArray(rec.resolve);
                if (isObj) {
                    for (const rKey of Object.keys(rec.resolve)) {
                        if (rKey !== 'from' && rKey !== 'key') {
                            pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: 'resolve.' + rKey });
                        }
                    }
                }
                const from = isObj
                    ? normalizeResolveFrom(rec.resolve.from)
                    : null;
                const key = isObj
                    ? rec.resolve.key
                    : undefined;
                const keyOk = typeof key === 'string' && key.trim() !== '' && key.trim().length <= 64
                    && !key.includes('.') && !/[\u0000-\u001f]/.test(key);
                if (from !== null && keyOk)
                    resolve = { from, key: key.trim() };
                else
                    pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'resolve', value: describeDeclaredPath(rec.resolve) });
            }
            let allowOutsideHome = false;
            if (rec.allowOutsideHome !== undefined) {
                if (rec.allowOutsideHome === true)
                    allowOutsideHome = true;
                else if (rec.allowOutsideHome !== false) {
                    pushDeclaredWarning(warningSink, {
                        path: fullRelPath,
                        field: 'allowOutsideHome',
                        value: describeDeclaredPath(rec.allowOutsideHome),
                    });
                }
            }
            const derivedId = parent?.areaId !== undefined ? parent.areaId + '/' + relSeg : undefined;
            const areaId = declaredId ?? derivedId;
            // 主目录外的位置无法用路径拼出稳定身份（换个盘就换身份），所以必须由作者给 id（或继承父的稳定 id）。
            if (allowOutsideHome && areaId === undefined) {
                dropped.push({ path: fullRelPath, reason: 'id-required' });
                continue;
            }
            if (rec.children !== undefined && (!Array.isArray(rec.children) || rec.children.length === 0)) {
                dropped.push({ path: fullRelPath, reason: 'invalid-children' });
                continue;
            }
            if (declaredId !== null)
                seenIds.add(declaredId);
            const myIndex = areas.length;
            areas.push({
                root: 'osHome',
                relPath: fullRelPath,
                role,
                ...(backup !== undefined ? { backup } : {}),
                ...(areaId !== undefined ? { areaId } : {}),
                ...(declaredId !== null ? { declaredId } : {}),
                ...(parent !== null ? { parentIndex: parent.index, parentRelPath: relSeg } : {}),
                ...(resolve !== undefined ? { resolve } : {}),
                ...(allowOutsideHome ? { allowOutsideHome: true } : {}),
                ...(includes.length > 0 ? { includeRel: includes } : {}),
                ...(required ? { required: true } : {}),
                ...(label !== undefined ? { label } : {}),
                ...(envOverrides.length > 0 ? { envOverrides } : {}),
                ...(excludes.length > 0 ? { excludeRel: excludes } : {}),
            });
            if (Array.isArray(rec.children) && rec.children.length > 0) {
                const literalExcludes = excludes.filter((p) => !p.includes('*'));
                visitList(rec.children, depth + 1, {
                    index: myIndex,
                    relPath: fullRelPath,
                    ...(areaId !== undefined ? { areaId } : {}),
                    literalExcludes,
                }, `${loc}.children`);
            }
        }
    };
    visitList(raw, 1, null, 'dataDirs');
    const source = areas.length === 0
        ? null
        : { id: 'declared:' + packageName, packages: [packageName], evidence: 'documented', areas };
    return { source, areas, dropped, warnings: warningSink.list, warningsOverflow: warningSink.overflow, areasTruncated };
}
/**
 * 旧契约薄包装：形状不认识或**任一区域非法** → 整条 null（parseDeclaredDataDirs 的历史语义）。
 *
 * 收集侧已改用 scanDeclaredDataSources 的逐区域口径，本函数现在只有测试在用（钉住历史
 * 语义），新代码应改用 parseDeclaredAreas 拿到逐区域明细。这里只做转调，不复制解析逻辑，
 * 避免两套语义分叉。
 */
export function parseDeclaredDataDirs(packageName, manifest) {
    const parsed = parseDeclaredAreas(packageName, manifest);
    if (parsed.dropped.length > 0)
        return null;
    return parsed.source;
}
//# sourceMappingURL=plugin-data-registry.js.map