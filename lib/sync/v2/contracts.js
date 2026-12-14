/** manifest v2 的 schema 标识（与文件名、文档标题同源）。 */
export const MANIFEST_V2_SCHEMA = 'dsh-sync-manifest';
/** manifest v2 的格式版本。 */
export const MANIFEST_V2_VERSION = 2;
/**
 * v2 单个对象的字节上限（临时，v2.1 若做流式再撤）。
 *
 * 为什么是「必须拒绝」而不是「尽量处理」：v2 目前没有流式入口——`SnapshotCipher.seal`
 * 与 provider 的 `read`/`write` 都以完整 `Uint8Array` 为界（`contracts.ts` 的
 * `RemoteObjectRef` 读写签名），整块进内存是结构性的。
 *
 * 实测（64 MiB 明文，`src/sync/v2/security/object-size-cap.test.ts`）：seal 后
 * 留存约 85.45 MiB（1.34×），但 **seal 期间的分配上界约 405 MiB**（cipher 输出、
 * 两次 `Buffer.concat` 副本与 base64 字符串同时在世）。8 MiB 档留存 10.67 MiB
 * 同样是 1.33×。也就是说：留存是线性的 1.34×，瞬时分配约 6×。64 MiB 对应的
 * 405 MiB 瞬时峰值仍在可接受区间；再往上（例如 512 MiB 对象 ≈3 GiB 瞬时）就有把
 * 宿主进程拖进 OOM 的风险，而被 OOM 杀掉的是整个 DSH 宿主。
 *
 * 取值与代价：64 MiB 是「配置文件同步」这一用途的合理上界，超限一律 fail-closed
 * 报 `object-too-large`，**绝不先加密再判**——一次可诊断的拒绝远优于宿主 OOM。
 * 真流式需要改 `read`/`write` 的全量字节签名（MAJOR 契约变更），留到 v2.1。
 */
export const SYNC_V2_MAX_OBJECT_BYTES = 64 * 1024 * 1024;
// ─────────────────────────────────────────────────────────────
// §6.3 状态机（任务书 20 态，穷举转移）
// ─────────────────────────────────────────────────────────────
/** 20 态，顺序即计划给定顺序，不得重排。 */
export const SYNC_PHASES = [
    'idle',
    'detecting',
    'scanning',
    'comparing',
    'planning',
    'validating',
    'snapshotting',
    'merging',
    'uploading',
    'downloading',
    'verifying',
    'committing',
    'completed',
    'partially_completed',
    'conflict',
    'retrying',
    'paused',
    'cancelled',
    'failed',
    'recovering',
];
/**
 * 穷举转移表：每个状态列出**全部**合法出边。
 *
 * 分组（本表口径）：
 * - 主链进行中态 11 个：detecting → scanning → comparing → planning → validating →
 *   snapshotting → merging → uploading/downloading → verifying → committing；
 * - 控制态 3 个：retrying / paused / recovering；
 * - 终态 4 个：completed / partially_completed / conflict / cancelled；
 * - idle（任务未开始）、failed（可经 recovering 复活）。
 *
 * 落表依据（计划 §6.3 原文，逐句对位）：
 * 1. 主链：`idle → detecting → … → committing → completed`。
 * 2. 「任意进行中态可 → failed | cancelled | paused | retrying | conflict」——
 *    本表把 retrying / paused / recovering 也算进「进行中态」（它们既非 idle、非 failed、
 *    非终态），否则暂停/重试/恢复中的任务没有任何取消出口，只能靠伪造一次「恢复」再取消。
 * 3. 「retrying → 回到失败前那一态」——失败前那一态可能是主链 11 个进行中态中的任意一个，
 *    故 retrying 的出边枚举这 11 个；具体回到哪个由运行时按持久化的失败点决定，
 *    不在表里表达「哪一个」（表是判定白名单，不是决策器）。
 * 4. 「failed → recovering → 回到 idle 或续跑态」——recovering 出边 = idle + 主链 11 态。
 * 5. 「终态（completed/partially_completed/conflict/cancelled）不得跳回进行中态，
 *    只能经新任务（recovering/detecting）」——四个终态的出边只有 detecting 与 recovering。
 * 6. 「paused」的恢复目标与 retrying 同理：回到暂停前那一态，故枚举主链 11 态。
 *
 * 表里**不含自环**：同态赋值不是转移；`canTransition(x, x)` 由 core/fsm.ts 的判定函数按本表得 `false`。
 */
export const LEGAL_TRANSITIONS = {
    idle: ['detecting'],
    detecting: ['scanning', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    scanning: ['comparing', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    comparing: ['planning', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    planning: ['validating', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    validating: ['snapshotting', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    snapshotting: ['merging', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    merging: ['uploading', 'downloading', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    uploading: ['verifying', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    downloading: ['verifying', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    verifying: ['committing', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
    committing: [
        'completed',
        'partially_completed',
        'failed',
        'cancelled',
        'paused',
        'retrying',
        'conflict',
    ],
    // 终态：只能经新任务回到 detecting / recovering（计划 §6.3 末句）。
    completed: ['detecting', 'recovering'],
    partially_completed: ['detecting', 'recovering'],
    conflict: ['detecting', 'recovering'],
    cancelled: ['detecting', 'recovering'],
    // 失败态不是终态：唯一出边是 recovering（计划 §6.3 倒数第二句）。
    failed: ['recovering'],
    // 重试：回到失败前那一态（枚举全部主链进行中态）+ 进行中态共有的五个转移。
    retrying: [
        'detecting',
        'scanning',
        'comparing',
        'planning',
        'validating',
        'snapshotting',
        'merging',
        'uploading',
        'downloading',
        'verifying',
        'committing',
        'failed',
        'cancelled',
        'paused',
        'conflict',
    ],
    // 暂停：恢复到暂停前那一态（同 retrying 口径）+ 进行中态共有的五个转移。
    paused: [
        'detecting',
        'scanning',
        'comparing',
        'planning',
        'validating',
        'snapshotting',
        'merging',
        'uploading',
        'downloading',
        'verifying',
        'committing',
        'failed',
        'cancelled',
        'retrying',
        'conflict',
    ],
    // 恢复：回到 idle 或续跑态（主链 11 态）+ 进行中态共有的五个转移。
    recovering: [
        'idle',
        'detecting',
        'scanning',
        'comparing',
        'planning',
        'validating',
        'snapshotting',
        'merging',
        'uploading',
        'downloading',
        'verifying',
        'committing',
        'failed',
        'cancelled',
        'paused',
        'retrying',
        'conflict',
    ],
};
//# sourceMappingURL=contracts.js.map