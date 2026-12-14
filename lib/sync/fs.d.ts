/**
 * 可注入的最小 fs 门面（同步层核心逻辑经此访问磁盘）。
 * 默认实现包 node:fs/promises；测试/内存场景可注入自定义实现（零副作用、纯接口）。
 */
import fs from 'node:fs/promises';
/** 同步层所需的文件系统操作最小集（路径均为宿主文件系统绝对路径） */
export interface SnapshotFs {
    readFile(p: string): Promise<Uint8Array>;
    writeFile(p: string, data: Uint8Array): Promise<void>;
    /** 递归创建目录（已存在则成功） */
    mkdir(p: string): Promise<void>;
    /** 直接子项名字（含目录名）；目录不存在 → []；其余 errno（权限/IO）一律上抛 */
    readdir(p: string): Promise<string[]>;
    isDir(p: string): Promise<boolean>;
    exists(p: string): Promise<boolean>;
    /** 递归删除（不存在则成功） */
    remove(p: string): Promise<void>;
    /**
     * 可选：`p` 是否为**符号链接**（不跟随；Windows 目录 junction 同样算链接）。
     * 缺省 = 注入的实现无法检测 ⇒ 读快照时**无法防护**链接外带（见 layout.listSnapshotFiles 注释）。
     */
    isSymbolicLink?(p: string): Promise<boolean>;
    /**
     * 可选：`p` 的**真实路径**（`realpath`：解析全部中间段链接，Windows 下顺带归一大小写/8.3 短名）。
     * 缺省 = 无法判断「分区目录是否仍落在快照根内」（R3-1：`custom/` 被换成 junction 时，
     * 单段 lstat 只看最后一段，判不出链接）。语义同 realpath：路径不存在时 ENOENT 原样上抛。
     */
    realPath?(p: string): Promise<string>;
}
/** 目录 + 正斜杠相对路径 → 宿主路径（正斜杠连接，Windows 下 Node fs 同样接受；
 * 两侧多余斜杠一律清除，避免产生 '//' 段与空路径段） */
export declare function joinFs(dir: string, rel: string): string;
/** 默认 node:fs/promises 适配器 */
/** node:fs/promises 的最小子集（**仅测试注入**；生产恒用默认 `fs`） */
export type NodeFsLike = Pick<typeof fs, 'readFile' | 'writeFile' | 'mkdir' | 'readdir' | 'stat' | 'lstat' | 'access' | 'rm' | 'realpath'>;
/**
 * 默认 node:fs/promises 适配器。
 *
 * errno 收窄（ADV-2）：**只有「不存在」才允许变成否定回答**。旧实现 catch 全吞，
 * 于是 EACCES/EPERM/EBUSY/EIO 被伪装成「目录为空」/「文件不存在」——权限问题会静默
 * 变成内容丢失（读快照时就成了「用户清空了该分区」）。ENOTDIR（路径中段是文件）对
 * isDir 同属「不存在」；其余 errno 一律原样上抛，由上层给出可诊断的失败。
 */
export declare function createSnapshotFs(impl?: NodeFsLike): SnapshotFs;
