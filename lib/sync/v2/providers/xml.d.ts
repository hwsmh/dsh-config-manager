/**
 * 极简 XML 提取（WebDAV PROPFIND / S3 ListObjectsV2 响应）。
 *
 * 为什么不引 XML 库：仓库运行时依赖只允许 `js-yaml`（AGENTS.md「依赖」条），
 * 且这里只需要「按标签名取出扁平层级」这一件事，不涉及 DTD / 命名空间继承 / 混合内容。
 * 限制写明：只做单层标签提取，同名嵌套取最内层，不做 schema 校验；
 * 因此**解析不出结构时必须报 corrupt 而不是当成空**（R-03）。
 */
/** 解 XML 文本实体（够用即可：五个预定义实体 + 数字实体）。 */
export declare function decodeXmlText(raw: string): string;
/**
 * 结构是否闭合：每个起始标签都要有成对闭合（且嵌套正确）。
 *
 * 为什么需要这一层（R-03）：只做「有没有根元素」的检查时，
 * `<ListBucketResult><Name>b</Name>` 这种**缺闭合标签**的响应会因为有根元素被当成
 * 「格式正确、零条目」⇒ 「索引读不懂」被冒充成「远端什么都没有」。这里补的是
 * 纯结构判定，字段提取逻辑不变。
 *
 * 跳过注释、CDATA、处理指令与 DOCTYPE，所以注释/CDATA 里出现 `</tag>` 不会被误判；
 * 自闭合标签（`<Foo/>`）不要求闭合标签。
 */
export declare function isWellFormedXml(xml: string): boolean;
/** 取第一个匹配标签的**内层原文**（未解实体）；自闭合标签返回 ''。 */
export declare function firstElementText(xml: string, tag: string): string | undefined;
/** 取第一个匹配标签的解码后文本。 */
export declare function firstElementDecoded(xml: string, tag: string): string | undefined;
/** 取所有匹配标签的内层原文（扁平提取，不跟踪嵌套深度）。 */
export declare function allElementTexts(xml: string, tag: string): string[];
/** 判断某段 XML 里是否存在某标签（含自闭合）。 */
export declare function hasElement(xml: string, tag: string): boolean;
/** WebDAV 单个 `<response>` 的可提取字段。 */
export interface DavResponseEntry {
    href: string;
    isCollection: boolean;
    contentLength?: number;
    etag?: string;
}
/**
 * 解析 WebDAV 多状态响应。
 *
 * 返回 `undefined` 表示「**响应里没有任何 `<response>` 结构，或整体未闭合**」——
 * 调用方必须当成 corrupt（R-03：读不懂 ≠ 空目录）。合法的空目录会有一个指向自身的
 * `<response>`，因此不会走到这里。
 */
export declare function parseDavResponses(xml: string): DavResponseEntry[] | undefined;
/** ETag 去掉包裹引号与 W/ 前缀（比较与回填条件头都统一用裸值）。 */
export declare function stripEtagQuotes(raw: string): string;
/** S3 ListObjectsV2 单个对象。 */
export interface S3ListEntry {
    key: string;
    etag?: string;
    size?: number;
}
/** S3 ListObjectsV2 一页结果。 */
export interface S3ListPage {
    entries: S3ListEntry[];
    isTruncated: boolean;
    nextToken?: string;
}
/**
 * 解析 S3 ListObjectsV2 一页。
 *
 * 返回 `undefined` = 结构不符（整体未闭合，或既没有 `<Contents>` 也没有
 * `<ListBucketResult>` 根）—— 调用方必须报 corrupt。**合法的空桶**有根元素、成对闭合
 * 且 `KeyCount=0`，能被正确识别为空。
 */
export declare function parseS3ListPage(xml: string): S3ListPage | undefined;
/**
 * 取 S3 错误响应里的 `<Code>`（如 NoSuchBucket / AccessDenied）。
 *
 * 只取错误码，不取 `<Message>`：message 可能回显请求细节，落日志等于绕过脱敏。
 */
export declare function parseS3ErrorCode(xml: string): string | undefined;
