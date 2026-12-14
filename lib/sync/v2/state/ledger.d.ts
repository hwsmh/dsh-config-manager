import type { ChangeRecord, ContentHash } from '../contracts.ts';
import type { StateWriteLockGuard } from './state-lock.ts';
export declare const LEDGER_DIR_NAME: 'ledger';
export declare const LEDGER_BLOBS_DIR_NAME: 'blobs';
export declare const LEDGER_TX_ID_PATTERN: RegExp;
export type SyncV2LedgerErrorCode = 'invalid-tx-id' | 'invalid-hash' | 'ledger-corrupt' | 'ledger-blob-corrupt';
export declare class SyncV2LedgerError extends Error {
    readonly code: SyncV2LedgerErrorCode;
    constructor(code: SyncV2LedgerErrorCode, detail: string, options?: {
        cause?: unknown;
    });
}
export interface SyncV2LedgerOptions {
    /** 同步根目录；账本落在 `<syncDir>/v2/ledger/`。 */
    readonly syncDir: string;
    /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
    readonly writeLock?: StateWriteLockGuard;
}
export interface SyncV2Ledger {
    /** 把字节写入对象库并返回其 `sha256:<64-hex>`（幂等：同 hash 已存在则不重写）。 */
    putBlob(bytes: Uint8Array): Promise<ContentHash>;
    /** 按 hash 读回字节并校验 sha256；不存在返回 `null`，字节损坏抛 `ledger-blob-corrupt`。 */
    readBlob(hash: ContentHash): Promise<Uint8Array | null>;
    /** 追加一条变更记录到 `<txId>.jsonl`（调用方须先 putBlob 再 append）。 */
    appendRecord(txId: string, record: ChangeRecord): Promise<void>;
    /** 写入 `<txId>.done` 完成标记（事务从此对 `readRecords` 可见）。 */
    commitTx(txId: string): Promise<void>;
    /** 读取已提交事务的全部记录；缺 `.done` 返回 `null`（绝不做部分撤销）。 */
    readRecords(txId: string): Promise<readonly ChangeRecord[] | null>;
    /** 列出所有已提交（带 `.done`）的事务 id（按修改时间降序）。 */
    listCommittedTxIds(): Promise<readonly string[]>;
}
export declare function createSyncV2Ledger(options: SyncV2LedgerOptions): SyncV2Ledger;
