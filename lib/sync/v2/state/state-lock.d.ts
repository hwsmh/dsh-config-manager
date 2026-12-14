import type { MutationLockPort } from '../../../utils/env-lock.ts';
export type StateWriteLockGuard = <T>(run: () => Promise<T>) => Promise<T>;
export type MutationLockSource = MutationLockPort | (() => MutationLockPort | undefined);
export declare function createStateWriteLockGuard(source: MutationLockSource | undefined, op: string): StateWriteLockGuard | undefined;
