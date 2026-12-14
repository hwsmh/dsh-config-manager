import { type MsgFunc } from '../../core/messages.ts';
import type { FileSystemFacade } from '../../core/types.ts';
import { type RecursiveListing } from '../../utils/recursive-walk.ts';
export declare class DshFileSystemFacade implements FileSystemFacade {
    private readonly homeDir;
    private readonly msg;
    constructor(homeDir: string, msg?: MsgFunc);
    private abs;
    readFile(relPath: string): Promise<Uint8Array>;
    writeFile(relPath: string, data: Uint8Array, options?: {
        symlink?: 'follow' | 'reject';
    }): Promise<void>;
    exists(relPath: string): Promise<boolean>;
    copy(from: string, to: string): Promise<void>;
    /**
     * 递归删除（home 内，缺失目标视为成功）。**不用 fs.rm(recursive)**：目录里有悬空链接时它静默
     * 空转（报告写「已还原」而磁盘原样在）。removeTree 逐条删、只删链接本身、删不净就抛错。
     */
    remove(relPath: string): Promise<void>;
    /** 仅路径列表（既有契约）：委托 listRecursiveDetailed，丢弃诊断。 */
    listRecursive(dir: string): Promise<string[]>;
    /**
     * 跟随 junction / 符号链接的遍历 + 被跳过链接清单（issue #37）。
     * 实现下沉到 utils/recursive-walk.ts（可用真实临时目录直接单测）。
     */
    listRecursiveDetailed(dir: string, options?: {
        readonly followLinks?: boolean;
        readonly pruneDirs?: readonly string[];
    }): Promise<RecursiveListing>;
    /**
     * 文件 mtime（毫秒；不存在 / 读不到 → null）。sessions 的「最新 N 个」依赖它：
     * 排序用「最新一份会话日志」的时间，而不是目录 mtime（增量写入时不可靠）。
     */
    mtimeMs(relPath: string): Promise<number | null>;
    mkdir(dir: string): Promise<void>;
    /**
     * 一次 stat 同时取「字节数 + mtime」（只读预览用；不存在 / 读不到 / 非普通文件 → null）。
     *
     * 为什么合并：`/export-preview` 对同一个文件既要体积（`statSize`）又要时间（`mtimeMs`，
     * sessions 的排序兜底）—— 分两次调用就是两次 `fs.stat`（实测会话树 983 个文件，第二趟是净开销）。
     * 与 `mtimeMs`/`statSize` 同一条安全约定：`this.abs()` 的越界错误向上抛。
     */
    statInfo(relPath: string): Promise<{
        size: number;
        mtimeMs: number;
    } | null>;
    /**
     * 文件字节数（只读预览用；不存在 / 读不到 → null）。
     *
     * 与 mtimeMs 同一条安全约定：`this.abs()` 的越界错误向上抛（被 catch 吞成 null 会让
     * 「越界」看起来像「正常缺文件」）。非普通文件返回 null —— 交给调用方退回 readFile，
     * 由那条路径给出真实错误，而不是返回一个毫无意义的目录 size。
     *
     * 为什么需要它：`/export-preview` 只需要「N 个文件 / X MiB」，实测本机会话树 941 个文件
     * / 528 MB，走 readFile 取长度要 2.27 s、常驻内存 +306 MiB；stat 只取元数据。
     */
    statSize(relPath: string): Promise<number | null>;
    /**
     * 绝对路径 realpath（issue #45 会话归位）。
     *
     * 与 DSH 的 realpathNormalize 同语义：只接受**已存在**的目录，解析符号链接 / `..` /
     * 结尾斜杠后返回规范化路径；不存在 / 非目录 / 权限不足 → null（**绝不**回退原字符串，
     * 否则「源机不存在的 cwd」会被误判成与某个工作区同一目录）。
     *
     * 注意：本方法走绝对路径，不受 home 目录边界限制——入参只可能来自会话 header 的 cwd
     * 与工作区记录的 path，都已是绝对路径；越界字符串由 realpath 自身失败兜底。
     */
    realpathDir(absPath: string): Promise<string | null>;
    /**
     * 目录体积上界（只读预览：本地源插件的 `link:` 目录）。
     *
     * 与 realpathDir 同族的「绝对路径」方法：入参只可能是本机插件 spec 推导出的绝对路径
     * （`link:` 常指向 $DSH_HOME 之外的桌面端 resources 目录），因此**不受 home 边界限制**。
     *
     * 约束（宁可低估，不可卡住预览）：
     *  - 不跟随符号链接 / junction：`readdir(withFileTypes)` 对链接目录的 isDirectory() 恒 false，
     *    按「既不是文件也不是目录」跳过，既不会绕圈也不会跑出该目录；
     *  - 跳过 node_modules：`npm pack` 自身也排除它，数进去只会把量级抬高一个数量级；
     *  - `maxEntries` 兜底（默认 20000）：超出即停并返回已累计值；
     *  - 不是目录 / 读不到 → null（调用方对这类目录退回「体积按 0」）。
     */
    dirSizeBytes(absPath: string, opts?: {
        maxEntries?: number;
    }): Promise<number | null>;
    /**
     * 建缺失目录（issue #45：导入工作区记录前把缺失的项目目录建出来）。
     *
     * 安全边界（路径来自备份 = 不可信输入）：
     *  - 必须是完全限定的绝对路径（相对路径拒绝 —— 会跟随进程 cwd）；
     *  - 任何 `..` 段一律拒绝（即便 resolve 会折叠，也说明来源可疑）；
     *  - 已存在的层级不动；返回**实际新建**的目录（由外到内）供报告展示；
     *  - 路径上出现同名文件（非目录）→ 抛错，由调用方按非致命警告处理（绝不静默）。
     */
    ensureDir(absPath: string): Promise<string[]>;
}
