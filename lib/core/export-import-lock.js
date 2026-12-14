/**
 * 冲突的**机器码**（宿主把它放进 409 响应的 `code`，客户端按码换文案，不解析中文串）。
 *
 * 放在 core 而不是各路由文件里：导出侧（`src/index.ts`）与导入侧（`src/routes/import.ts`）
 * 必须回同一个码 —— 两处各写一份字符串字面量，改一处就会漂。
 */
export const EXPORT_IMPORT_BUSY_CODE = 'export-import-busy';
let state = null;
/** 只读预览共享锁（`/export-preview`）：多个预览之间、以及预览与只读配置盘面的真导出之间允许共存，仅与写盘操作（import/restore）互斥。 */
const readLocks = new Set();
let seqCounter = 0;
/** 当前持锁方（无锁 → null）。只读，供路由层生成 409 文案与诊断。 */
export function exportImportLockHolder() {
    if (state !== null)
        return state.holder;
    return readLocks.size > 0 ? 'export' : null;
}
/**
 * 是否正忙（任一排他锁或只读预览锁持有都算忙）。
 *
 * `kind` 只为调用方表达意图，不改变判定 —— 旧实现对白名单枚举做判断，加 `'restore'` 之后
 * `isExportImportBusy('restore')` 会**错答「不忙」**（导出持锁时恢复照跑），那正是 P1-7 要堵的洞。
 * 现在判据只有一条：有没有人持锁。
 */
export function isExportImportBusy(_kind) {
    return state !== null || readLocks.size > 0;
}
/** 尝试取得排他锁（同步、无 IO）：成功返回 release，冲突返回 busy。 */
export function tryAcquireExportLock(kind) {
    if (state !== null)
        return { ok: false, code: 'busy', holder: state.holder };
    // 写盘操作（import / restore）不得与正在读盘的只读预览并发；真导出只读源配置、只写 exports/，允许与预览共存。
    if (kind !== 'export' && readLocks.size > 0)
        return { ok: false, code: 'busy', holder: 'export' };
    seqCounter += 1;
    const mine = { holder: kind, seq: seqCounter, at: Date.now() };
    state = mine;
    let released = false;
    return {
        ok: true,
        release: () => {
            // 幂等：重复 release（如 finally + 显式调用）不得把别人的锁放掉
            if (released)
                return;
            released = true;
            if (state === mine)
                state = null;
        },
    };
}
/**
 * 尝试取得只读预览共享锁（`/export-preview` 用）：
 *  - 导入 / 恢复写盘期间一律拒绝（防止预览读到半写盘面）；
 *  - 多个只读预览之间、以及只读预览与真导出之间允许并发（两者均不改写源配置，避免导出页并发拉清单或与真导出自撞 409）。
 */
export function tryAcquireExportReadLock() {
    if (state !== null && state.holder !== 'export') {
        return { ok: false, code: 'busy', holder: state.holder };
    }
    const token = Symbol('export-read');
    readLocks.add(token);
    let released = false;
    return {
        ok: true,
        release: () => {
            if (released)
                return;
            released = true;
            readLocks.delete(token);
        },
    };
}
/**
 * 持锁执行 `fn`（用户口径的 API）。
 *
 * 与 {@link tryAcquireExportLock} 的分工：`withExportLock` 适合「短、可包成一次 async 调用」的
 * 临界区；HTTP 处理函数体很长且有多处 `return`/`throw`，用 tryAcquire + 既有 `finally` 释放更不容易
 * 漏释放（少一层缩进，也让「锁只覆盖真正的工作段」在 diff 里一目了然）。
 */
export async function withExportLock(kind, fn) {
    const acquired = tryAcquireExportLock(kind);
    if (!acquired.ok)
        return acquired;
    try {
        return { ok: true, value: await fn() };
    }
    finally {
        acquired.release();
    }
}
/**
 * 冲突文案（本地化；调用方决定 HTTP 状态码，本模块只管说人话）。
 *
 * `requested` = 被拒绝的那一项（只影响「持锁方未知」时的兜底措辞）：
 * 持锁方可知时按**持锁方**说话 —— 「导入正在进行，本次导出已拒绝」，用户才知道该等谁。
 */
export function exportImportBusyMessage(msg, requested) {
    const holder = exportImportLockHolder();
    if (holder === 'import' && (requested === undefined || requested === 'export'))
        return msg('core.lock.busyImport');
    if (holder === 'export' && (requested === undefined || requested === 'import'))
        return msg('core.lock.busyExport');
    // holder === 'restore'：专用键（「恢复正在进行，本次导出已拒绝」）—— 通用兜底说的是
    // 「导出 / 导入正在进行」，会漏掉真正挡人的那个操作，用户不知道该等谁。
    if (holder === 'restore' && (requested === undefined || requested === 'export'))
        return msg('core.lock.busyRestore');
    if (holder !== null && requested !== undefined) {
        return msg('core.lock.busyPair', {
            holder: msg(`core.lock.kind.${holder}`),
            requested: msg(`core.lock.kind.${requested}`),
        });
    }
    return msg('core.lock.busyGeneric', requested === undefined ? {} : { kind: requested });
}
/**
 * 测试专用：清空锁状态。
 *
 * 生产代码**不得**调用 —— 放掉一把别人持着的锁会让互斥失效（正是本模块存在的理由）。
 * 只为「一个测试文件里多组用例」提供干净起点，与其它 `*ForTests` 钩子同风格。
 */
export function resetExportImportLockForTests() {
    state = null;
    readLocks.clear();
}
//# sourceMappingURL=export-import-lock.js.map