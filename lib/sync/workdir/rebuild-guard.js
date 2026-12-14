import { GitTransportError, busyMessageParams } from '../git/git-transport.js';
import { readWorkdirLockHolder, WorkdirLockError } from '../../utils/workdir-lock.js';
/**
 * 执行重建并做收尾自检；自检撞锁时抛**可判别**错误（`code='workdir-busy'`）。
 *
 * 为什么抛错而不是返回 busy 标记：唯一调用方拿到返回值只会写 200，标记会被原样吞掉、
 * 界面照样报成功；抛错走的是路由与客户端**已经存在**的 catch（路由 500 + busy 文案、
 * 客户端错误 toast），零新增返回形状。错误形状与 v1 写路径
 * （`git/git-transport.ts` 的 `GitTransportError` + `workdirBusy` 文案）同口径。
 */
export async function rebuildWorkdirChecked(transport, mode, t) {
    await transport.rebuildWorkDir(mode);
    const facts = await transport.inspectWorkDir();
    if (facts.busy === undefined)
        return facts;
    // 尽力补上「谁在占」：锁可能在这两步之间被释放，读不到就让文案退化成「未知」，绝不因此抛错。
    const holder = await readWorkdirLockHolder(facts.path);
    const lockError = new WorkdirLockError(facts.path, facts.busy.waitedMs, holder);
    throw new GitTransportError(t('sync.git.workdirBusy', busyMessageParams(facts.path, lockError)), { kind: 'conflict', retryable: true, code: 'workdir-busy' });
}
//# sourceMappingURL=rebuild-guard.js.map