import { SyncTransportError } from '../../transport.js';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.js';
import { enforceTombstoneLimit, tombstoneWatermarkOf, validateManifestV2 } from '../model/manifest.js';
/**
 * 旧本机基线 + 本轮落地记录 ⇒ 新的本机基线。
 *
 * 推进规则只有四条，其余一律「基线不动」：
 * 1. `skipped`：方向/能力不允许，本对象没动过 ⇒ 基线不动（R-08）。
 * 2. 双侧都无（`localHash === null && remoteHash === null`）⇒ 落墓碑、从 objects 移除。
 * 3. 双侧有且相等 ⇒ 这才叫「双端一致」，写进基线（形状面 `size`/`kind` 缺失则 fail-closed）。
 * 4. 其余（单侧为 null、或两侧不等）⇒ 未收敛，基线保持上一轮的旧值。
 *
 * 第 4 条是 BUG-02 的核心：以前用「事后 `local.scan()`」造基线，等于把「本机现状」
 * 冒充「双端一致」，未推送的本机新建/编辑因此进基线，下一轮就被当成删除/回滚处理。
 */
export function advanceLocalBaseline(input) {
    const previous = input.previous;
    const generation = (previous?.generation ?? 0) + 1;
    const objects = { ...(previous?.objects ?? {}) };
    const tombstones = { ...(previous?.tombstones ?? {}) };
    for (const record of input.landed) {
        if (record.action === 'skipped')
            continue;
        const goneBothSides = record.localHash === null && record.remoteHash === null;
        if (goneBothSides) {
            delete objects[record.path];
            tombstones[record.path] = { at: input.at, deviceId: input.deviceId, generation };
            continue;
        }
        const converged = record.localHash !== null && record.remoteHash !== null && record.localHash === record.remoteHash;
        if (!converged)
            continue;
        if (record.size === undefined || record.kind === undefined) {
            throw new SyncTransportError(`landed object ${record.path} is converged but carries no manifest shape (size/kind)`, { kind: 'protocol', retryable: false, code: 'landed-object-shape-missing' });
        }
        objects[record.path] = {
            path: record.path,
            hash: record.localHash,
            size: record.size,
            kind: record.kind,
            ...(record.mode === undefined ? {} : { mode: record.mode }),
            ...(record.mtimeMs === undefined ? {} : { mtimeMs: record.mtimeMs }),
            // BUG-06：落地记录带了分区就写进基线；没带就不写（读侧按「未知」回退路径前缀）。
            ...(record.sectionId === undefined ? {} : { sectionId: record.sectionId }),
        };
        // 路径重新出现 ⇒ 撤销旧墓碑
        delete tombstones[record.path];
    }
    const sections = { ...(previous?.sections ?? {}) };
    for (const [sectionId, digest] of Object.entries(input.sections ?? {})) {
        if (digest !== undefined)
            sections[sectionId] = digest;
    }
    const capabilities = new Set([
        ...(previous?.capabilitiesUsed ?? []),
        ...input.capabilitiesUsed,
    ]);
    return validateManifestV2({
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: input.groupId,
        generation,
        parentGeneration: previous?.generation ?? null,
        createdAt: input.at,
        deviceId: input.deviceId,
        providerId: input.providerId,
        objects,
        tombstones: enforceTombstoneLimit(tombstones).kept,
        sections,
        capabilitiesUsed: [...capabilities],
    });
}
/**
 * 执行前捕获的远端清单 + 本轮已提交对象 ⇒ 待 CAS 提交的远端新清单。
 *
 * 规则只有四条，objects **只**由 `observed` 与 `committed` 派生（本机基线一条都不抄）：
 * 1. `skipped`：没写远端 ⇒ 清单不动。
 * 2. `remoteHash !== null`：远端确实有这个内容 ⇒ 写进 objects，并撤销同名旧墓碑。
 * 3. `remoteHash === null` 且该路径在 `observed`/`baseline` 里出现过 ⇒ 从 objects 移除并落墓碑。
 * 4. `remoteHash === null` 且两侧都没见过 ⇒ 只保证不在 objects 里，不凭空造墓碑。
 *
 * `generation` 在**远端自己的代次链**上推进（`observed.generation + 1`），
 * 不用本机基线的代次：两者是不同设备的代次，混用会把对端的链读断。
 */
export function buildRemoteManifest(input) {
    const observed = input.observed;
    const generation = (observed?.generation ?? 0) + 1;
    const objects = { ...(observed?.objects ?? {}) };
    const tombstones = { ...(observed?.tombstones ?? {}) };
    for (const record of input.committed) {
        if (record.action === 'skipped')
            continue;
        if (record.remoteHash === null) {
            const known = observed?.objects[record.path] !== undefined || input.baseline?.objects[record.path] !== undefined;
            delete objects[record.path];
            if (known) {
                tombstones[record.path] = { at: input.at, deviceId: input.deviceId, generation };
            }
            continue;
        }
        if (record.size === undefined || record.kind === undefined) {
            throw new SyncTransportError(`committed object ${record.path} carries no manifest shape (size/kind)`, { kind: 'protocol', retryable: false, code: 'landed-object-shape-missing' });
        }
        objects[record.path] = {
            path: record.path,
            hash: record.remoteHash,
            size: record.size,
            kind: record.kind,
            ...(record.mode === undefined ? {} : { mode: record.mode }),
            ...(record.mtimeMs === undefined ? {} : { mtimeMs: record.mtimeMs }),
            // BUG-06：远端清单必须带归属，否则对端读回来只能靠路径前缀猜（四面同根会串台）。
            ...(record.sectionId === undefined ? {} : { sectionId: record.sectionId }),
        };
        // 路径重新出现 ⇒ 撤销旧墓碑
        delete tombstones[record.path];
    }
    const sections = { ...(observed?.sections ?? {}) };
    for (const [sectionId, digest] of Object.entries(input.sections)) {
        if (digest !== undefined)
            sections[sectionId] = digest;
    }
    const capabilities = new Set([
        ...(observed?.capabilitiesUsed ?? []),
        ...input.capabilitiesUsed,
    ]);
    // 水位只由 `enforceTombstoneLimit` 算（它知道到底丢了哪几条）；调用方给的是**下界提示**，
    // 取两者较大值，绝不回落到 0 去赦免真复活。
    const previousFloor = Math.max(tombstoneWatermarkOf(observed), input.minTombstoneGeneration ?? 0);
    const limited = enforceTombstoneLimit(tombstones, undefined, previousFloor);
    return validateManifestV2({
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: input.groupId,
        generation,
        parentGeneration: observed?.generation ?? null,
        createdAt: input.at,
        deviceId: input.deviceId,
        providerId: input.providerId,
        objects,
        tombstones: limited.kept,
        sections,
        capabilitiesUsed: [...capabilities],
        minTombstoneGeneration: limited.minTombstoneGeneration,
    });
}
/**
 * 读远端清单的墓碑保留水位（`minTombstoneGeneration`）。
 *
 * 唯一职责：给执行侧的 `remoteTombstones.minTombstoneGeneration` 填值。
 * 口径（`docs/contracts/compat-matrix.md` §5.2，故意与写侧不对称）：
 * - 合法整数 ≥ 0 ⇒ 返回该值（`0` = 从未淘汰，照实返回 0，不折成 null）；
 * - 字段缺失 / 类型不合法 ⇒ `null` = **水位未知**，调用方按「可能已被截断」保守处理，
 *   **绝不得当成 0**（那等于宣称「从没截断过」，正是 PROBE-10 的入口）；
 * - `manifest === null`（远端尚无清单）⇒ `null`。
 *
 * 删除判定本身不在本文件：执行期唯一口径是 `executor.ts` 的 `evaluateRemoteDeletion`。
 */
export function tombstoneFloorOf(manifest) {
    if (manifest === null)
        return null;
    const raw = manifest.minTombstoneGeneration;
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null;
}
//# sourceMappingURL=landed-baseline.js.map