/**
 * 基线清单持久化（Sync 2.0 · Wave 8）。
 *
 * 为什么需要它：差异分类要回答「这一侧改动过没有」，而这只有**上次一致的清单**能回答。
 * v1 的 `sync-state.json` 只有分区级 hash 集合（`lastRemoteSections`），判不了对象级；
 * 而把它扩成对象级等于改 v1 的落盘格式（计划 §11.4 明确 v1 只读）。所以 v2 自己存一份：
 * `<syncDir>/v2/baseline/<groupId>.json`。
 *
 * 三条交付口径（每条都能被测试钉住）：
 * 1. **与 `sync-state.json` 零耦合**：不读、不写、不清。v1 回滚或重建不影响基线，
 *    基线也不参与 v1 的任何判定。
 * 2. **读不出 ≠ 没有基线**：只有 `ENOENT` 返回 `null`（真的没建过）。解析失败、schema 不符、
 *    清单校验失败一律**抛**。把它当 `null` 等于把「基线坏了」退化成「首次同步」，
 *    代价是一次全量重推把远端覆盖掉（R-03 的成因而非表现）。
 * 3. **`groupId` 不得拼进文件名之前先过白名单**：`null` 用 `default`；其余必须匹配
 *    `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`。不匹配就直接报错 —— 路径分隔符、`..`、
 *    Windows 保留名都在这一道被挡住，绝不「先拼上去再想办法」。
 *
 * 落盘走 `src/utils/atomic-write.ts` 的 `atomicWriteFile`（同目录 tmp → fsync → rename），
 * 与队列同一套：半写的基线比没有基线更危险（下一次读会把它判成 corrupt 并卡住整轮）。
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../../../utils/atomic-write.js';
import { isENOENT } from '../../../utils/guards.js';
import { validateManifestV2 } from '../model/manifest.js';
/** 文件里的 schema 标记：形状变了就换版本号，读侧按「不认识就是坏」处理。 */
export const BASELINE_SCHEMA = 'dcm-sync-baseline-v1';
/** 基线目录（相对 `<syncDir>/v2`）。 */
export const BASELINE_DIR = 'baseline';
/** `groupId === null` 时的文件名；与真实 groupId 不冲突（白名单要求首字符是字母或数字）。 */
export const DEFAULT_BASELINE_GROUP = 'default';
/** 允许拼进文件名的 groupId：首字符字母/数字，其后字母、数字、`.`、`_`、`-`，最长 64。 */
export const BASELINE_GROUP_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export class BaselineStoreError extends Error {
    code;
    constructor(code, detail, options) {
        super(`sync-v2-baseline:${code}: ${detail}`, options);
        this.name = 'BaselineStoreError';
        this.code = code;
    }
}
/**
 * `groupId` → 文件名主干。非法即抛，绝不返回一个「清洗过」的名字 ——
 * 清洗会让两个不同 group 落到同一个文件（数据串台比报错难查得多）。
 */
export function baselineKeyOf(groupId) {
    if (groupId === null)
        return DEFAULT_BASELINE_GROUP;
    if (!BASELINE_GROUP_PATTERN.test(groupId)) {
        throw new BaselineStoreError('invalid-group-id', `groupId ${JSON.stringify(groupId)} is not a safe file-name segment (expected ${BASELINE_GROUP_PATTERN.source})`);
    }
    return groupId;
}
function parseBaseline(raw, where) {
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch (error) {
        throw new BaselineStoreError('baseline-corrupt', `${where} is not valid JSON`, { cause: error });
    }
    if (typeof parsed !== 'object' || parsed === null) {
        throw new BaselineStoreError('baseline-corrupt', `${where} is not an object`);
    }
    const record = parsed;
    if (record['schema'] !== BASELINE_SCHEMA) {
        throw new BaselineStoreError('baseline-corrupt', `${where} has schema ${JSON.stringify(record['schema'])}, expected ${BASELINE_SCHEMA}`);
    }
    const manifest = record['manifest'];
    if (typeof manifest !== 'object' || manifest === null) {
        throw new BaselineStoreError('baseline-corrupt', `${where} has no manifest object`);
    }
    try {
        return validateManifestV2(manifest);
    }
    catch (error) {
        // 校验不过就不当基线：拿一份残缺清单算差异，会把「本机全都新增」推出去覆盖远端。
        throw new BaselineStoreError('baseline-corrupt', `${where} failed validation: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
}
export function createBaselineStore(options) {
    const dir = join(options.syncDir, 'v2', BASELINE_DIR);
    const now = options.now ?? Date.now;
    const pathOf = (groupId) => join(dir, `${baselineKeyOf(groupId)}.json`);
    return {
        async read(groupId) {
            const path = pathOf(groupId);
            let raw;
            try {
                raw = await readFile(path, 'utf8');
            }
            catch (error) {
                // 只有「文件不存在」才是「没建过基线」；EACCES / EISDIR / EIO 一律上抛。
                if (isENOENT(error))
                    return null;
                throw new BaselineStoreError('baseline-corrupt', `cannot read ${path}`, { cause: error });
            }
            return parseBaseline(raw, path);
        },
        async write(groupId, manifest) {
            const path = pathOf(groupId);
            const payload = {
                schema: BASELINE_SCHEMA,
                groupId: baselineKeyOf(groupId),
                savedAt: now(),
                manifest,
            };
            const doWrite = async () => {
                try {
                    await mkdir(dir, { recursive: true });
                    await atomicWriteFile(path, `${JSON.stringify(payload, null, 2)}\n`);
                }
                catch (error) {
                    throw new BaselineStoreError('baseline-unwritable', `cannot write ${path}`, { cause: error });
                }
            };
            if (options.writeLock !== undefined) {
                await options.writeLock(doWrite);
            }
            else {
                await doWrite();
            }
        },
    };
}
//# sourceMappingURL=baseline-store.js.map