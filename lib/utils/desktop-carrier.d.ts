/**
 * DeepSeek Harness Desktop（Electron 外壳）的 CLI 载体识别。
 *
 * 为什么需要它（真机问题：桌面端导入插件全部失败）：
 * Desktop 把 profile `desktop` 定为**保留档案**，普通 dsh CLI 会硬性拒绝它 ——
 * `error: profile "desktop" is managed exclusively by the Electron application`
 * （0.1.5-rc.1 与 0.2.0-rc.2 的 `@deepseek-ai/dsh/lib/bin.js` 里 rejectElectronProfile 都是无条件拒绝）。
 * 只有桌面端自带的 CLI 载体才允许操作它：它以 `runCli({ manageDesktopProfile: true, packageManager })`
 * 启动，用桌面端**内置**的 runtime 与内置 pnpm 跑 `runPlugin`，并把 `--profile desktop` 放行
 * （bin.js 的 plugin 分支只在 `manageDesktopProfile` 为真时跳过 rejectElectronProfile）。
 *
 * 两代布局并存（同一份探测必须都认）：
 *  - **旧布局（≤ 2.0.x）**：宿主进程由 Electron 主进程以 Node 模式拉起，argv 形如
 *    `[electron.exe, <runtimeDir>/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js, …]`，
 *    同目录 `cli.js` 就是那条「普通 CLI + 桌面端保留档案例外」的入口。
 *  - **新布局（2.0.24-next 起）**：宿主入口换成 `<resources>/app.asar/lib/host.js`，同目录
 *    `desktop-cli.js` 是 CLI 入口；它内部要 `--expose-internals` 才能拿到 Electron 内建模块，
 *    所以前置参数由载体对象承载（`nodeArgs`），两个消费方只做透传，不再各自判断布局。
 *
 * 宿主入口判据（写死，两条同时满足，大小写不敏感）：
 *  ① 路径末段是 `host.js` 或 `index.js`（扩展名 `.js` / `.cjs` / `.mjs`）；
 *  ② 其父目录链里有 `app.asar` 或 `dsh-desktop-host` 段。
 * 只认文件名而不认目录会让任意 `lib/host.js` 被当成桌面宿主；只认目录而不认文件名会误伤
 * 同目录的普通脚本。命中后再在**同目录**按 `desktop-cli.js` → `cli.js` 顺序探测实际入口，
 * 两者都不存在 → null（保持「认不出就是 null」语义）。
 *
 * 本模块只依赖 node 内置模块，纯探测（argv1 / exists 可注入）便于单测。
 */
/** Electron Node 模式开关：让同一个可执行文件按 Node 跑而不是拉起 GUI。 */
export declare const ELECTRON_RUN_AS_NODE = "ELECTRON_RUN_AS_NODE";
/**
 * Desktop 独占管理的保留档案名。
 *
 * 浏览器半的同一常量在 `src/profiles/dsh-profile-shared.ts`（那边必须保持零依赖，
 * 不能 import 本模块）—— 两处字面量由 `src/utils/desktop-carrier.test.ts` 互钉，
 * 保证不会单独漂移。
 */
export declare const DESKTOP_PROFILE_NAME = "desktop";
export interface DesktopCarrier {
    /** CLI 入口绝对路径：新布局 `…/app.asar/lib/desktop-cli.js`，旧布局 `…/dsh-desktop-host/lib/cli.js`。 */
    cliPath: string;
    /**
     * 入口之前的固定 Node 参数（原样放在 `cliPath` 之前）。
     * 新布局 = `['--expose-internals']`；旧布局 = `[]`（行为与改动前逐字一致）。
     */
    nodeArgs: string[];
    /** 启动它的可执行文件（= 当前宿主进程的 process.execPath，即 Electron 主程序）。 */
    execPath: string;
    /** 载体子进程必须额外带上的环境（Electron Node 模式）。 */
    env: Readonly<Record<string, string>>;
}
export interface DesktopCarrierProbe {
    /** 待探测的 `process.argv[1]`；缺省读当前进程。 */
    argv1?: string | undefined;
    /** 载体可执行文件；缺省 `process.execPath`。 */
    execPath?: string;
    /** 存在性判定；缺省 node:fs.existsSync。 */
    exists?: (path: string) => boolean;
}
/**
 * 宿主入口判据：末段是 `host.js` / `index.js`，且父目录链里有 `app.asar` / `dsh-desktop-host` 段。
 * 两条必须同时满足 —— 少了目录条件，任意 `lib/host.js` 都会被当桌面宿主。
 */
export declare function isDesktopHostEntry(path: string): boolean;
/**
 * 解析 Desktop CLI 载体：argv[1] 满足宿主入口判据、且同目录存在 `desktop-cli.js` 或 `cli.js` 才算命中。
 * 命中不了（普通 `dsh web` / tui / 源码树 tsx 直启）返回 null —— 此时沿用原来的 CLI 重放逻辑。
 */
export declare function resolveDesktopCarrier(probe?: DesktopCarrierProbe): DesktopCarrier | null;
/** 当前进程是否由 Desktop 外壳（Electron Node 模式）拉起。 */
export declare function isDesktopHostProcess(probe?: DesktopCarrierProbe): boolean;
/** profile 名是否是 Desktop 独占的保留档案（大小写不敏感，与 dsh CLI 同口径）。 */
export declare function isDesktopProfile(name: string): boolean;
