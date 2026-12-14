/**
 * 启动关键配置文件清单（相对 homeDir）。
 *
 * 为什么单独成文件：这份清单有两个互不相关的消费者，生命周期也不同 ——
 *  1. core/boot-safety.ts（导入安全闸门）：判断「盘面是否还自洽到能启动」，长期在用；
 *  2. 灾备快照线（已按产品定位收敛下线）：曾用它做变更监听与恢复回声候选文件。
 *
 * 灾备线删除时不能连带删掉这份清单 —— 导入/恢复的启动自洽审计仍在用它。
 * 因此把它放在一个与灾备无关的模块里，避免下次清理功能时被误删。
 *
 * 本模块**零依赖**（`src/client/import/ConflictList.tsx` 也 import 它）：折叠判定必须自己实现，
 * 不能借 `utils/paths.ts`（那里 `import path from 'node:path'`，会把 node 内建拉进浏览器包）。
 */
/** 启动关键配置文件（相对 homeDir；**大小写敏感**的字节口径，见 `isBootCriticalRel`） */
export declare const BOOT_CRITICAL_RELS: readonly string[];
/**
 * 这个 home 相对路径是否落在启动关键文件上 —— **大小写折叠 + 路径折叠**，宁严勿宽。
 *
 * 为什么折叠：Windows / macOS 的默认文件系统大小写不敏感，备份里的 `Settings.JSON` /
 * `AGENTS.MD` 落盘就是 `settings.json` / `AGENTS.md` 本体（NTFS 上连 `readdir` 的名字都不变）。
 * 拿它跟全小写的 `BOOT_CRITICAL_RELS` 做**大小写敏感**比较会判成「普通文件」，危险目标闸门
 * 直接放行 ⇒ 静默覆盖启动配置。因此凡是「判断某 rel 是否是启动关键文件」的调用点都必须走这里，
 * 语义取向是**保守**：宁可多给用户一次逐项决策，不可少给（判据 → `docs/evidence/coverage-audit.md` §4.5）。
 *
 * 例外：需要与**盘面字节**逐字对齐的地方（`core/boot-safety.ts` 的启动自洽审计按真实文件名读盘）
 * 仍用 `BOOT_CRITICAL_RELS.includes()` —— 那里折叠会去读一个不存在的名字。
 */
export declare function isBootCriticalRel(rel: string): boolean;
/**
 * 这个 home 相对路径是否属于「按原样写、必须重启才生效」的启动关键文件（同样大小写/路径折叠）。
 *
 * 用途：写侧决定 `needsRestart`、缺口清单决定 `raw-write` / `partial-coverage` 两类缺口的归属。
 */
export declare function isRawRestartRel(rel: string): boolean;
/** profile 下启动关键配置文件（相对 homeDir） */
export declare function profileCriticalRels(profile: string): string[];
