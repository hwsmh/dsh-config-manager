/**
 * 会话日志导出重打包：首帧逐字节原样，其余帧按 4 MiB 明文块重编码（zstd L9 + checksum）。
 *
 * 为什么要做：DSH 的会话日志是**拼接的多帧 zstd 容器**（首帧 = header 行，后续帧 = 每条事件
 * 一个小帧，帧边界刻意不合并）。逐事件小帧的压缩率很差，导出包里会话日志往往占大头。
 * 但整份重编码会连首帧一起搬走 —— DSH 读日志时断言首帧必须是一份合法的单行 header
 * （`assertZstdHeaderFrame`），首帧必须逐字节不动，所以这里只合并首帧之后的数据帧。
 *
 * 全部判定按字节做：切块只允许落在 `0x0A` 之后，不得经过 UTF-8 字符串（日志正文可以是任意
 * 字节序列，CRLF 与非 UTF-8 片段都要原样保留）。
 *
 * 分层纪律：本模块是纯函数（零 IO、零 DSH 依赖），只由宿主适配器在**导出侧**调用；任何无法
 * 自证的形态一律整文件原样搬运并给出 `reason`（导出不中断，导入结果不变）。13 条降级原因见
 * `REPACK_REASONS`。
 *
 * 编码必须走异步 API：导出链上有几十上百 MB 的日志，同步编码会卡住宿主事件循环。
 */
import { Buffer } from 'node:buffer';
/** 数据块目标明文体积（与 DSH 的落盘块同量级；过大则标题窗口装不下，过小则压缩率变差）。 */
export declare const REPACK_BLOCK_BYTES: number;
/** zstd 压缩级别（DSH 自身用 3；导出是离线一次性动作，取 9 换体积）。 */
export declare const REPACK_LEVEL = 9;
/**
 * 单文件输入闸门：达到这个体积就不重打包（解帧 + 重编码的峰值成本太高）。
 *
 * 512 MiB（原 64 MiB）：整包上限抬到 2 GiB 后，单个大会话日志压缩态动辄上百 MB，
 * 旧值会让这些日志**几乎全部**走「原样搬运」—— 包体积没省下来，用户以为开了压缩。
 * 注意这是**单文件**闸门，不是整包闸门；越限仍然原样搬运（不丢数据），见 `kept('too-large')`。
 */
export declare const REPACK_MAX_INPUT_BYTES: number;
/**
 * 单文件累计明文闸门（流式累计，跨文件不共享计数器：一个超大日志不连坐其他日志）。
 *
 * 512 MiB（原 256 MiB）：与输入闸门同值 —— 输入 512 MiB 的 zstd 日志解开后本来就可能超过 256 MiB，
 * 两者不同值会让「输入放行、明文拒绝」变成一个必然踩中的半开闸门。越限同样原样搬运。
 */
export declare const REPACK_MAX_PLAINTEXT_BYTES: number;
/**
 * DSH 读会话标题时只读日志前缀 1 MiB（`src/core/session-title.ts` 的 `SESSION_TITLE_SCAN_BYTES`）。
 * 这里就地复制该常量，避免 utils 反向依赖 core；两者一致性由 `zstd-repack.test.ts` 钉住。
 */
export declare const SESSION_TITLE_WINDOW_BYTES: number;
/** 标题窗口内必须装下的上限：1 MiB 减去 64 KiB 余量（首个数据块 + 首帧都可能压不动）。 */
export declare const TITLE_WINDOW_LIMIT_BYTES: number;
/** 首块超窗口时最多回推重编几次（每次首块帧数减半）。 */
export declare const TITLE_WINDOW_ADJUST_LIMIT = 4;
/**
 * 整文件原样搬运的原因（命中即降级，导出不中断）。
 *
 * 顺序即检查顺序：越前面的判定越便宜、越基础。
 */
export type RepackReason = 'not-zstd' | 'no-zstd' | 'no-frames' | 'torn-tail' | 'header-not-single-line' | 'header-only' | 'decode-failed' | 'too-large' | 'title-window' | 'plaintext-too-large' | 'frame-not-on-record-boundary' | 'no-gain' | 'roundtrip-mismatch';
/** 13 条降级原因的完整清单（导出侧计数与测试点齐用，顺序 = 检查顺序）。 */
export declare const REPACK_REASONS: readonly RepackReason[];
/** 「压不动」：本来就没有收益或本来就没什么可压（报告里与真降级分开计数）。 */
export declare const REPACK_NO_GAIN_REASONS: readonly RepackReason[];
/** 该原因属于「压不动」还是「降级原样保留」。 */
export declare function isNoGainReason(reason: RepackReason): boolean;
/**
 * zstd 编解码入口（可注入）。
 *
 * 注入只为一件事：让 `no-zstd`/`too-large`/`plaintext-too-large`/`no-gain`/`roundtrip-mismatch`
 * 能在测试里确定性构造，而不是去改模块常量或依赖运行时环境。
 */
/** 解码上限：交给解码器的 maxOutputLength，超限时 node:zlib 抛 ERR_BUFFER_TOO_LARGE。 */
export interface ZstdDecodeOptions {
    /** 单帧允许解出的最大字节数（解压预算必须在解压**之前**生效，见 ADV-3）。 */
    maxOutputLength?: number;
}
export interface ZstdCodec {
    compress(data: Uint8Array): Promise<Uint8Array>;
    decompress(frame: Uint8Array, options?: ZstdDecodeOptions): Uint8Array;
    available(): boolean;
}
export interface RepackDeps {
    /** 缺省用 node:zlib（异步 compress + 同步单帧 decompress）。 */
    zstd?: ZstdCodec;
    /** 测试注入用：覆盖 `REPACK_MAX_INPUT_BYTES`（生产不传 ⇒ 用常量）。 */
    maxInputBytes?: number;
    /** 测试注入用：覆盖 `REPACK_MAX_PLAINTEXT_BYTES`（生产不传 ⇒ 用常量）。 */
    maxPlaintextBytes?: number;
}
/** 一次重打包的计量（全部是原始整数；`null` 语义一律不出现）。 */
export interface RepackStats {
    /** 输入字节 */
    bytesBefore: number;
    /** 产出字节（= `data.length`；降级时等于输入） */
    bytesAfter: number;
    /** 数据帧明文总字节（不含首帧） */
    plaintextBytes: number;
    /** 产出总帧数（含首帧；降级为整文件搬运时为 0） */
    frames: number;
    /** 数据块帧数 */
    dataFrames: number;
    /** 首帧字节（逐字节搬运，长度不变） */
    headerFrameBytes: number;
    /** 首个数据块编码后字节（标题窗口判据的一半） */
    firstBlockEncodedBytes: number;
}
export interface RepackResult extends RepackStats {
    /** 成功 = 重打包字节；降级 = 输入原样（同一份 Buffer，不复制） */
    data: Buffer;
    /** 缺省 = 真的改写了；有值 = 整文件原样搬运的原因 */
    reason?: RepackReason;
}
/**
 * 重打包一份会话日志。
 *
 * 成功：首帧逐字节原样 + 其余帧按 4 MiB 明文块重编码，且输出严格更小、解帧拼接与输入逐字节
 * 相等；其余一切情况整文件原样搬运并给出 `reason`。
 */
export declare function repackSessionLogZstd(bytes: Uint8Array, deps?: RepackDeps): Promise<RepackResult>;
