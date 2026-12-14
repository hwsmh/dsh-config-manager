export interface ZipEntryMeta {
    name: string;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
    crc32: number;
    isDirectory: boolean;
    /** 本地文件头在 ZIP 字节流中的偏移 */
    localOffset: number;
}
export interface ZipSafetyLimits {
    maxEntries?: number;
    maxTotalBytes?: number;
    maxCompressedBytes?: number;
    maxSingleBytes?: number;
    maxRatio?: number;
}
export declare const DEFAULT_ZIP_SAFETY_LIMITS: Required<ZipSafetyLimits>;
/** 整包上限：2 GiB（`BUNDLE_ZIP_LIMITS` 的单一事实源，也是各闸门注释里的引用点）。 */
export declare const BUNDLE_MAX_BYTES: number;
/**
 * 解压数据累计上限 = 2 GiB + 64 MiB。
 *
 * 为什么不是 2 GiB：整包上限说的是 **ZIP 文件字节数**，而解压总量 = 包内各条目明文之和。
 * 一个 2 GiB 的包必然包含 payload 2 GiB **加上** manifest / checksums / 元数据，所以解压累计
 * 一定略超 2 GiB（实测 2 GiB payload 包：payload 2 147 483 648 B + 元数据若干 KB）。
 * 64 MiB 也给「多条目 + 元数据」的 2 GiB 包留足余量，同时仍然挡住真·解压炸弹（200× 上限
 * 由 `maxRatio` 守，条目数由 `maxEntries` 守）。
 */
export declare const BUNDLE_MAX_TOTAL_BYTES: number;
/**
 * 压缩数据累计上限 = 2 GiB + 64 MiB。
 *
 * 为什么不是 2 GiB：deflate 对**不可压缩**数据会略微膨胀（每 64 KiB 块 5 B + 头），实测
 * 2 GiB 随机 payload 的单条目包 2 148 139 857 B（比明文多 656 209 B ≈ +0.03%）。把压缩闸也钉在
 * 2 GiB 会让「2 GiB 的包」在 parse 阶段就被拒（`compressedTotalExceeded`），而解压侧闸才是
 * 真正限制内存的那道。64 MiB 覆盖 2 GiB 级包的全部膨胀余量，仍能挡住「压缩流远大于声明」的怪包。
 */
export declare const BUNDLE_MAX_COMPRESSED_BYTES: number;
/**
 * 本插件**备份包**这条路径专用的 ZIP 限额（导出写侧 / 导入读侧 / 加密容器解锁共用）。
 *
 * 为什么另立一份而不是改 `DEFAULT_ZIP_SAFETY_LIMITS`：后者是「外部来源 ZIP」的读侧默认值 ——
 * 市场包（`market/prepare.ts`、`market/security.ts`）、恢复包、外部来源合成（`consult-source.ts`）、
 * CLI 审计都靠它守 500/200/100 MiB。把这些外部包一起放宽到 2 GiB 等于单方面扩大攻击面，
 * 而本插件自己的备份包是**用户自己的数据、由自己导出**，才有「整包 2 GiB」的需求。
 *
 * 三个值的取法（缺一条都会把 >256 MiB 的包判死）：
 *  - `maxTotalBytes`：解压后累计 —— 2 GiB 包 = payload + 元数据，必然略超 2 GiB（留 64 MiB）；
 *  - `maxCompressedBytes`：ZIP 内压缩数据累计 —— 旧值 200 MiB 必拒；2 GiB 级包再留 64 MiB 膨胀余量；
 *  - `maxSingleBytes`：单条目解压后上限 —— 单个大会话日志可超 100 MiB。
 * `maxEntries` / `maxRatio` **不动**（zip bomb 防护靠这两条，与体积上限无关）。
 */
export declare const BUNDLE_ZIP_LIMITS: ZipSafetyLimits;
export declare class ZipSafetyError extends Error {
    constructor(message: string);
}
export declare function crc32(data: Uint8Array): number;
export interface ZipWriteEntry {
    name: string;
    data: Uint8Array;
}
/**
 * 写出前校验条目数（导出侧上限）。
 * - **写侧上限恒不高于读侧默认上限**（t36）：`limits.maxEntries` 只允许**收紧**，传入更大的值会被
 *   钳到 `DEFAULT_ZIP_SAFETY_LIMITS.maxEntries`。改动前只与 UInt16 物理上限取 min，于是显式传
 *   `maxEntries: 20_000` 的调用方能写出 10001 条的 ZIP —— 而默认读侧解析器（10_000）必然拒绝它，
 *   即「导出成功却导不回」（市场通道的测试此前正是靠这个不对称缺口构造样本）。
 * - 再与 UInt16 物理上限取 min：EOCD 的条目数字段只有 16 位，越过它会落到
 *   `Buffer.writeUInt16LE` 的裸 RangeError（无上下文、非 ZipSafetyError）。当前 10_000 < 0xFFFF，
 *   故该项**恒由读侧上限先行决定** —— 但它**不是死代码，勿删**：保留为防御性第二因子，万一读侧
 *   默认上限被调高到 16 位之上，仍不会写出物理上非法的 ZIP（该大小关系由 zip.test.ts 的
 *   `ZIP_MAX_WRITABLE_ENTRIES > DEFAULT_ZIP_SAFETY_LIMITS.maxEntries` 断言钉住）。
 * - 超限抛 ZipSafetyError（可读文案，含实际条目数与上限）。
 */
export declare function assertZipEntryCount(count: number, limits?: ZipSafetyLimits): void;
/** 组装 ZIP 字节（全部条目 method=8 deflate，UTF-8 文件名，含中央目录与 EOCD）。
 *  `limits.maxEntries` 缺省 = 读侧默认上限（10_000），且**只允许收紧**：传入更大值会被钳到该上限，
 *  确保产物恒能被默认解析器读回（t36）。 */
export declare function zipToBuffer(entries: ZipWriteEntry[], limits?: ZipSafetyLimits): Uint8Array;
/**
 * 写出 ZIP 文件（t46：**流式 + 异步压缩**）。
 *
 * 改动前是 `zipToBuffer(entries) → atomicWriteFile(zipPath, buf)`，两个已复核的问题：
 *  1. **整块驻留**：整个 ZIP（本地头 + 压缩数据 + 中央目录）先拼进内存再落盘 —— 输入 N 字节时
 *     峰值约 3N（entries 本身 + chunks 数组 + Buffer.concat 的成品），大 home 下即「整块载荷同时驻留」；
 *  2. **阻塞事件循环**：deflateRawSync 是全仓唯一的同步压缩点（本机 32MB 夹具实测阻塞 583ms）。
 * 现在：逐条 `await deflateRaw`（libuv 线程池）→ 顺序写入**目标同目录的 tmp 文件**，内存里只留中央目录
 * 与当前这一条；全部写完 fsync 后 rename 原子发布。
 *
 * 原子性与权限语义与改动前的 atomicWriteFile 一致：同目录 tmp → fsync → rename（带重试）→
 * 父目录 best-effort fsync；目标已存在则继承其权限位，并跟随符号链接（等价 symlink:'follow'）。
 * 未直接复用 atomic-write.ts：它不在 t46 inScope，且只接受「整块字节」、不支持流式写入。
 *
 * 限额口径与 zipToBuffer 完全相同（assertZipEntryCount：写侧上限恒 ≤ 读侧上限）。
 */
export declare function writeZip(zipPath: string, entries: ZipWriteEntry[], limits?: ZipSafetyLimits): Promise<void>;
/** 写侧复核的跳过原因码（机器码；人不读这些串，界面/报告按码翻译）。 */
export type ZipBudgetSkipReason = 'single-too-large' | 'ratio-too-high' | 'compressed-total-too-large' | 'uncompressed-total-too-large' | 'too-many-entries';
/** 一个被写侧复核剔除的**预算单元**（单元原子：任一条超限则整单元不进包）。 */
export interface ZipBudgetSkip {
    /** 触发剔除的代表条目名（`name` 原样，调用方按需剥前缀） */
    name: string;
    /** 该条目所属的预算单元（`unitOf` 的返回值） */
    unit: string;
    /** 该单元原始字节合计 */
    bytes: number;
    /** 原因码 */
    reason: ZipBudgetSkipReason;
}
/** `planZipWrite` 的产出 = 保留的条目 + 剔除清单 + 复核后的累计量。 */
export interface ZipWritePlan {
    kept: ZipWriteEntry[];
    skipped: ZipBudgetSkip[];
    /** 保留条目的解压后累计字节 */
    bytes: number;
    /** 保留条目的压缩数据累计字节 */
    compressedBytes: number;
}
/** 条目 → 预算单元；返回 `undefined` 表示该条目**不受预算约束**（既有分区用这个形态）。 */
export type ZipUnitOf = (name: string) => string | undefined;
/**
 * 写侧预算复核（计划 §3h / RT4-2）：把「默认解析器读不回」的单元在**组装 manifest / checksums
 * 之前**剔掉，让包仍然可交付、可 `parseZip` 读回。
 *
 * 为什么需要一次额外的压缩度量：压缩比只有压完才知道，而 manifest 与 checksums 必须在写盘前定稿
 * （读侧按 checksums 逐条校验，少一条就是坏包）。代价 = 被复核的条目压缩两遍（本函数度量一遍、
 * `writeZip` 写一遍）；调用方**只在本包真的含 extras 条目时**才调用，既有分区零开销。
 *
 * 边界语义（三条，缺一条就会改坏既有行为）：
 *  1) `unitOf(name) === undefined` 的条目**永不剔除**，但仍计入累计体积 / 条目数 —— 否则
 *     「别的分区已经吃满 500 MiB」会被复核当成 0，再把 extras 塞进去凑出读不回的包；
 *  2) 单元原子：单元内任一条超限 ⇒ 整单元剔除（与 `FileCollectionAdapter` 的字节闸门同口径）；
 *  3) 上限 = `DEFAULT_ZIP_SAFETY_LIMITS` 叠加调用方 `limits`（`...DEFAULT, ...limits` 覆盖式合并）：
 *     读侧必须用**同一份** `limits` 才读得回 —— 本插件备份包传 `BUNDLE_ZIP_LIMITS`，
 *     外部来源（市场包 / 恢复包 / 审计）保持 DEFAULT。
 */
export declare function planZipWrite(entries: ZipWriteEntry[], limits?: ZipSafetyLimits, unitOf?: ZipUnitOf): Promise<ZipWritePlan>;
/**
 * 单个 ZIP 的条目数物理上限：EOCD 条目数字段是 UInt16（任何限额都不得越过它）。
 *
 * ⚠ **不要当死代码删除**（t36 复核意见）：读侧默认上限 10_000 < 0xFFFF，故在 assertZipEntryCount
 * 里它当前恒不先于读侧上限生效；它是**防御性第二因子** —— 若将来有人把读侧默认上限调高越过 16 位，
 * 它仍能挡住物理非法的 ZIP。该大小关系由 zip.test.ts 的断言钉住，删它会同时红。
 */
export declare const ZIP_MAX_WRITABLE_ENTRIES = 65535;
/** 流式解压的 I/O 块大小（与单条目上限无关，只决定一次驻留多少字节）。 */
export declare const STREAM_CHUNK_BYTES: number;
/** 读当前计数（ACC-6 的唯一数据源）。 */
export declare function benchCounters(): {
    readRangeCalls: number;
    metaLookups: number;
};
/** 清零计数（每轮基准开始前调用）。 */
export declare function resetBenchCounters(): void;
/**
 * `scripts/bench-zip.mjs` 的探测口：该脚本只认 `DCM_BENCH` 这一个导出名
 * （number / 返回 number 的函数 / 带 `readRangeCalls` 的对象三选一），不认 `benchCounters()`。
 *
 * getter 形式是为了让脚本读到**当前值**而不是模块加载时的快照。模块级只分配这一个
 * 常量对象，热路径上不分配。
 */
export declare const DCM_BENCH: {
    readonly readRangeCalls: number;
    readonly metaLookups: number;
};
/** ZIP 归档：构造时校验全部条目名与上限；读取时逐条解压 + CRC/尺寸/比预算校验 */
export declare class ZipArchive {
    private readonly buf;
    /**
     * 名字 → 元数据（**唯一**数据源）：`has()` / `metaOf()` 走 O(1)，不再线性扫描。
     *
     * 顺序 = Map 插入序 = 中央目录序，`names()` / `entries()` 的输出顺序由它决定。下游
     * （analyzer 的文件分区装配、`safeExtract` 的落盘顺序、conformance 的清单比对）依赖
     * 这个顺序逐字不变 ⇒ 只能按中央目录顺序 `set`，不得排序、不得换成 Set+索引两套结构。
     */
    private readonly metaByName;
    readonly limits: Required<ZipSafetyLimits>;
    private totalUncompressed;
    /** 已计入 `totalUncompressed` 的条目名：同一 entry 被重读时**不再**累加（见 accept 的注释）。 */
    private readonly countedEntries;
    /**
     * 文件后端（`openZipFile` 构造）：整包字节**不在内存里**，每次按需从盘上读区间。
     *
     * 为什么要有它：2 GiB 包的整包 Buffer 本身就是 2 GiB 常驻，与「条目流式落盘」叠加后
     * 峰值下不来。内存后端（`parseZip`）保持不变 —— 小包（≤64 MiB）仍走它，文件后端只用于大包。
     */
    private readonly source?;
    /**
     * 句柄租约（仅文件后端）：`acquireFd()` 惰性打开并计数，最后一个 `releaseFd()` 把关闭
     * 排到下一个宏任务 —— 期间任何新的租用都复用同一个 fd。
     *
     * 为什么需要：Windows 上每次 `openSync`+`closeSync` 实测 ≈100 µs（Defender 的打开扫描），
     * 9000 条目 × 2 次 ≈ 1.8 s，比解压本身还贵。为什么不是「一直持有」：fd 会随对象寿命
     * 泄漏（归档对象可能被直接丢弃）。排到宏任务 ⇒ 最迟一轮事件循环后关闭：同步批量循环
     * 只 open 一次，异步流式在 await 间隙也不会关掉又重开，而不读时不会长期占着句柄。
     *
     * 每个 `acquireFd()` 都必须配一次 `try/finally` 里的 `releaseFd()`（见 readRange /
     * compressedChunks）—— 这是「不泄漏」的唯一保证，不靠 GC。
     */
    private leaseFd;
    private leaseDepth;
    private leaseClose;
    constructor(buf: Uint8Array, metaByName: Map<string, ZipEntryMeta>, limits: Required<ZipSafetyLimits>, source?: {
        filePath: string;
        byteLength: number;
    });
    /** 归档总字节（内存后端 = buffer 长度；文件后端 = 盘上文件大小）。 */
    private get byteLength();
    /** 文件后端标记：调用方据此决定大条目是否走落盘旁路（内存后端全在内存，无需落盘）。 */
    get isFileBacked(): boolean;
    /** 取得（必要时打开）租约 fd；每次都必须配一次 `releaseFd()`。 */
    private acquireFd;
    /** 归还租约 fd：最后一个归还不立刻关，排到下一个宏任务（批量读只 open 一次，且不会漏关）。 */
    private releaseFd;
    /**
     * 读取归档内的一段原始字节（内存后端 subarray；文件后端按需 pread，不整包驻留）。
     *
     * 每批**真实 I/O** 记进基准计数器（`DCM_BENCH=1` 时）：ACC-6 的 `readRangeCalls` 与
     * 「open/close 次数是否下降」都以它为准。内存后端是 subarray、不产生系统调用，故不计数。
     */
    private readRange;
    /**
     * 精确 pread：读满 `length` 或到 EOF（返回值可能短于请求，由调用方按长度判定）。
     *
     * 单次 `read` 的 length 必须是 int32 正数：2 GiB 压缩段（不可压缩数据）会越过 2^31-1
     * ⇒ 按 STREAM_CHUNK_BYTES 切块，否则报 `length is out of range ... Received -2146...`。
     * 返回的 Buffer 是新分配的（不复用调用方的缓冲），可以安全交给下游异步消费。
     */
    private readAt;
    /**
     * 中央目录声明的解压总量（**不读数据、不解压**）。
     *
     * 用途：内存峰值估算的真实口径是 `包字节 + Σ解压字节`，而 `maxRatio` 是**条目级**闸
     * ⇒ Σ 可达 200×包字节。只有 parse 之后的这个值才能给出上界；调用方（Analyzer）在
     * 解压任何条目之前用它做内存判据。
     */
    get declaredUncompressedTotal(): number;
    /**
     * 中央目录里**最大单条目**的声明解压字节（不读数据、不解压）。
     *
     * 用途：单条目解码时压缩输入与解压输出同时驻留，实测 2 GiB 单条目导入的峰值 RSS 是
     * `包字节 + Σ解压` 的 2.57×（8×256 MiB 只有 1.22×）⇒ 内存估算必须单列这一项，
     * 见 `src/core/bundle-memory.ts` 的 `BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR`。
     */
    get maxEntryUncompressed(): number;
    /** 条目名列表（**顺序 = 中央目录序**，有调用方按它装配分区/落盘，不得重排）。 */
    names(): string[];
    /** 条目元数据副本列表（**顺序 = 中央目录序**；返回浅拷贝，调用方改动不回灌）。 */
    entries(): ZipEntryMeta[];
    has(name: string): boolean;
    /** 读取并解压单条目（带 CRC32 / 尺寸 / 体积预算 / 压缩比校验） */
    readEntry(name: string): Uint8Array;
    /**
     * `readEntry` 的**异步**版本：同一套判据（本地文件头 / 越界 / 尺寸 / CRC / 预算 / 压缩比），
     * 逐字节同结果，只是解压交给 libuv 线程池。
     *
     * 为什么必须有它：`inflateRawSync` 会整段阻塞事件循环 —— 实测本机 29 MiB 归档全量解压
     * 阻塞 108 ms（导入向导 analyze→plan→execute 会各来一次，大备份就是几秒的界面冻结）。
     * 导入的完整性校验是**唯一**需要逐条解压全部条目的地方，它必须走这条异步路径。
     */
    readEntryAsync(name: string): Promise<Uint8Array>;
    /** 条目元数据查找（不存在 → 抛错）。解压前后的判据由调用方共享。 */
    private metaOf;
    /**
     * 本地文件头校验 + 取回压缩字节（文件后端**一次 pread** 取回「头 + 压缩段」）。
     *
     * 为什么合并：原来头 30 B 与压缩段各走一次 `readRange` = 每条目两次 open + 两次 pread。
     * 合并后 9000 条目少掉 9000 次系统调用（本机实测 open/close ≈100 µs/次）。
     *
     * 头长度 = 30 + nameLen + extraLen，后两项要先读到头才知道 ⇒ 一次 span 读里给它们留
     * `LOCAL_HEAD_PROBE_BYTES` 余量；余量不够（extra 字段异常大）时退回一次精确第二读，
     * 结果不受影响。span 收窄到文件末尾，所以末尾条目也只读一次。
     */
    private rawBytes;
    /** 压缩字节区间起点与长度（流式读取用；与 `rawBytes` 同一套本地文件头校验）。 */
    private dataRange;
    /** 逐条解压的公共验收：尺寸 → CRC32 → 解压总量预算 → 压缩比（zip bomb）。 */
    private acceptMeta;
    /** 解压后的验收：尺寸 → CRC32 → 解压总量预算 → 压缩比（zip bomb）。两处解压路径共用同一套判据。 */
    private accept;
    /** 压缩字节流（文件后端走租约 fd 的 pread；内存后端按块切）。 */
    private compressedChunks;
    /**
     * 流式解压一个条目：分块 inflate → 逐块回调（可写盘 / 算摘要），全程只驻留一个块。
     *
     * 为什么不复用 `readEntryAsync`：后者把整条解压结果放进一个 Buffer（`maxOutputLength`），
     * 2 GiB 条目就是 2 GiB 常驻 —— 这正是要压掉的峰值来源。
     *
     * 为什么是**每条目一个** inflate 实例、而不是跨条目复用一个：Node 24 的 zlib 流没有
     * `reset()`，`end()` 之后再 `write()` 直接抛 `ERR_STREAM_WRITE_AFTER_END`（本机实测）；
     * 参见 `docs/evidence/` 里 T2 的记录。可省的常数不在这里，而在三个地方：
     * ①压缩段走租约 fd（每条目一次 open、块缓冲按剩余量分配，不再恒 64 MiB）；
     * ②CRC32 走内置 `zlib.crc32`（95 MiB：421 ms → 18 ms）；③`onChunk` 在解压线程池
     * 交付的块上直接累加，不额外拷贝。
     *
     * `chunkBytes` 只是 I/O 块大小，与 `maxSingleBytes`（单条目总量上限）无关：
     * 输出累计超过上限即中止，绝不为「先把整条解出来再比」而放大内存。
     */
    private inflateEntry;
    /**
     * 流式解压到文件（`pipeline` 语义），返回落盘字节数与 SHA-256。
     *
     * `onChunk` 是同一次解压的旁路消费者（导出大条目同时喂给文本扫描用），在写盘之后
     * 逐块调用；它不改变返回值，也不额外 inflate 一遍。
     */
    readEntryToFile(name: string, destPath: string, chunkBytes?: number, onChunk?: (chunk: Buffer) => void): Promise<{
        size: number;
        sha256: string;
    }>;
    /** 流式解压并只返回摘要（不落盘、不留整条）：完整性校验用。 */
    readEntryDigest(name: string, chunkBytes?: number): Promise<{
        size: number;
        sha256: string;
    }>;
    /** 流式解压成只读块序列（调用方逐块消费；验收在流结束后做，失败即抛）。 */
    readEntryStream(name: string, chunkBytes?: number): AsyncGenerator<Buffer>;
    readEntryText(name: string): string;
    /** 读取并深度保护解析 JSON 条目 */
    readEntryJson(name: string): unknown;
}
/**
 * 解析 ZIP —— **默认即最严解析器**（无需调用方注入强化版）。
 * 安全校验：条目名 isPathSafe / 重复条目名 / symlink 条目 / 本地文件头越界 /
 * 条目数与压缩体积上限（DEFAULT_ZIP_SAFETY_LIMITS 唯一来源）。
 * 任何一项不满足即 throw ZipSafetyError（整体拒绝，不部分接受）。
 */
export declare function parseZip(buf: Uint8Array, limits?: ZipSafetyLimits): ZipArchive;
/**
 * 打开盘上的 ZIP：只读 **EOCD + 中央目录**，不把整包读进内存。
 *
 * 为什么需要它：2 GiB 包的整包 Buffer 本身就是 2 GiB 常驻；大包导入峰值要压到 1.5 GiB
 * 以下，整包必须先不做 Buffer。条目读取改走 `readEntryStream` / `readEntryToFile` /
 * `readEntryDigest`（分块 pread + 流式 inflate）。
 *
 * 校验项与内存后端**完全一致**（同一 `parseCentralDirectory`）：条目名安全、重复名、
 * symlink、localOffset 越界、条目数、压缩总量。`localOffset` 上界用文件大小而不是 buffer 长度。
 */
export declare function openZipFile(filePath: string, limits?: ZipSafetyLimits): ZipArchive;
/**
 * 安全解压到受控目录（对齐设计 §13.4 safeExtract 签名）。
 * 返回条目相对路径列表；任何越界/损坏即整体拒绝（不部分落盘）。
 * m4 的 zip-security 可替换/强化本实现。
 */
export declare function safeExtract(zipPath: string, destDir: string, limits?: ZipSafetyLimits): Promise<string[]>;
