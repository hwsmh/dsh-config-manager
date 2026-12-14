import { redact as redactText, redactValue as redactObject } from '../../../utils/logger.js';
import { isSealedBlobError } from './errors.js';
import { contentHashOfCiphertext } from './sealed-blob.js';
/** 文本脱敏（错误消息、日志行）。 */
export function redactSecurityText(text, extra = []) {
    return redactText(text, extra);
}
/** 对象脱敏（报告、日志 meta）。 */
export function redactSecurityValue(value, extra = []) {
    return redactObject(value, extra);
}
/** 错误 → 可安全渲染的三元组；`code` 只在密封层错误上出现。 */
export function redactSecurityError(error, extra = []) {
    if (error instanceof Error) {
        const redacted = {
            name: error.name,
            message: redactSecurityText(error.message, extra),
        };
        if (isSealedBlobError(error))
            redacted.code = error.code;
        return redacted;
    }
    return { name: 'UnknownError', message: redactSecurityText(String(error), extra) };
}
/**
 * 密封对象 → 可进日志/报告/UI 的视图。
 *
 * 不复制 `ciphertext` 原文：完整性诊断只需要长度与 hash；把载荷塞进日志既无必要，
 * 也会让「日志体积」与「误传明文」的风险成倍上升。
 */
export function sealedBlobReport(blob, extra = []) {
    let contentHash = null;
    try {
        contentHash = contentHashOfCiphertext(blob);
    }
    catch {
        contentHash = null;
    }
    let nonceBytes = -1;
    try {
        nonceBytes = Buffer.from(blob.nonce, 'base64').byteLength;
    }
    catch {
        nonceBytes = -1;
    }
    let ciphertextBytes = -1;
    try {
        ciphertextBytes = Buffer.from(blob.ciphertext, 'base64').byteLength;
    }
    catch {
        ciphertextBytes = -1;
    }
    return {
        format: blob.format,
        formatVersion: blob.formatVersion,
        keyId: blob.keyId,
        keyVersion: blob.keyVersion,
        nonceBytes,
        ciphertextBytes,
        contentHash,
        aad: blob.aad === undefined ? null : redactSecurityText(blob.aad, extra),
    };
}
/**
 * 密钥环状态的报告视图：只含描述符，天然可外泄。
 *
 * 仍然返回副本，避免调用方拿到内部对象的引用后意外改写。
 */
export function keyringStateReport(state) {
    return {
        active: { keyId: state.active.keyId, keyVersion: state.active.keyVersion },
        keys: state.keys.map(({ keyId, keyVersion }) => ({ keyId, keyVersion })),
    };
}
//# sourceMappingURL=redaction.js.map