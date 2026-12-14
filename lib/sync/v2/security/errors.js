/**
 * 密封对象与密钥层的统一错误面（WS-D）。
 *
 * 为什么单独一层：`SnapshotCipher.open` 的契约只写「校验失败必须抛，不返回半截」
 * （`contracts.ts` §6.6），没有规定错误的机器可判定形状。上层要做三件事：
 *   1. 完整性复核（`IntegrityVerdict`）时把「密文被改」「密钥缺失」「封装形状坏了」
 *      分流成不同的可见结论（R-02 要求加密对象的完整性检查不得被跳过）；
 *   2. 报告与日志只允许出现可安全外泄的字段（keyId / keyVersion / code），
 *      密钥字节与明文一律不进 message（AGENTS.md「凭据值与密码绝不回读/落盘/落日志」）；
 *   3. 篡改必须**显式**暴露（brief 第 4 条：不得静默降级），因此不用 `false` 之类的
 *      返回值表达失败，一律抛本文件的错误类。
 *
 * 与冻结契约的关系：不新增/修改 `contracts.ts` 的联合成员；`code` 是本 WS 的实现内约定，
 * 只通过 `isSealedBlobError()` 暴露稳定判定。
 */
/**
 * 密封/密钥层错误。
 *
 * `detail` 只允许写「可安全外泄」的诊断：字段名、长度、keyId、版本号、错误分类。
 * 任何密钥字节、明文片段、密码都不得进入这里（报告渲染前仍会过 `redact` 兜底）。
 */
export class SealedBlobError extends Error {
    code;
    detail;
    constructor(code, detail) {
        super(`sealed blob error (${code}): ${detail}`);
        this.name = 'SealedBlobError';
        this.code = code;
        this.detail = detail;
    }
}
/** 判定是否为密封层错误（跨模块只认这个函数，不直接比 `instanceof` 以外的字符串）。 */
export function isSealedBlobError(err) {
    return err instanceof SealedBlobError;
}
//# sourceMappingURL=errors.js.map