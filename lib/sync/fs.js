/**
 * 可注入的最小 fs 门面（同步层核心逻辑经此访问磁盘）。
 * 默认实现包 node:fs/promises；测试/内存场景可注入自定义实现（零副作用、纯接口）。
 */
import fs from 'node:fs/promises';
import { atomicWriteFile } from '../utils/atomic-write.js';
/** 目录 + 正斜杠相对路径 → 宿主路径（正斜杠连接，Windows 下 Node fs 同样接受；
 * 两侧多余斜杠一律清除，避免产生 '//' 段与空路径段） */
export function joinFs(dir, rel) {
    const base = dir.replace(/[\\/]+$/, '');
    const cleanRel = rel.replace(/^[\\/]+/, '').replace(/[\\/]+$/, '');
    return cleanRel === '' ? base : `${base}/${cleanRel}`;
}
/** errno 码（非 Error 或无关对象 → undefined） */
function errnoCode(err) {
    return err?.code;
}
/**
 * 默认 node:fs/promises 适配器。
 *
 * errno 收窄（ADV-2）：**只有「不存在」才允许变成否定回答**。旧实现 catch 全吞，
 * 于是 EACCES/EPERM/EBUSY/EIO 被伪装成「目录为空」/「文件不存在」——权限问题会静默
 * 变成内容丢失（读快照时就成了「用户清空了该分区」）。ENOTDIR（路径中段是文件）对
 * isDir 同属「不存在」；其余 errno 一律原样上抛，由上层给出可诊断的失败。
 */
export function createSnapshotFs(impl = fs) {
    return {
        async readFile(p) { return impl.readFile(p); },
        /** 原子写：同目录 tmp + fsync + rename（同步快照文件不半写；注入的 mem-fs 天然原子） */
        async writeFile(p, data) { await atomicWriteFile(p, data); },
        async mkdir(p) { await impl.mkdir(p, { recursive: true }); },
        async readdir(p) {
            try {
                return (await impl.readdir(p)).sort();
            }
            catch (err) {
                if (errnoCode(err) === 'ENOENT')
                    return [];
                throw err;
            }
        },
        async isDir(p) {
            try {
                return (await impl.stat(p)).isDirectory();
            }
            catch (err) {
                const code = errnoCode(err);
                if (code === 'ENOENT' || code === 'ENOTDIR')
                    return false;
                throw err;
            }
        },
        async exists(p) {
            try {
                await impl.access(p);
                return true;
            }
            catch (err) {
                if (errnoCode(err) === 'ENOENT')
                    return false;
                throw err;
            }
        },
        async isSymbolicLink(p) {
            try {
                return (await impl.lstat(p)).isSymbolicLink();
            }
            catch (err) {
                if (errnoCode(err) === 'ENOENT')
                    return false;
                throw err;
            }
        },
        /** R3-1：真实路径，**不吞** errno（根/分区不存在本就该报，不能伪装成「没有链接」） */
        async realPath(p) { return impl.realpath(p); },
        async remove(p) { await impl.rm(p, { recursive: true, force: true }); },
    };
}
//# sourceMappingURL=fs.js.map