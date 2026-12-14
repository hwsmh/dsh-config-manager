/**
 * 路径是否存在。
 *
 * 任何 `stat` 失败都按「不存在」处理 —— 调用方只在「要不要改名避免覆盖」这类
 * **非结论性**判断上用它（结论性的「读不出来」必须另行如实上报，见各命令自己的错误分支）。
 */
export declare function pathExists(p: string): Promise<boolean>;
/** 4 字节随机十六进制后缀（与宿主导出命名风格一致；动态 import 让 CLI 冷启动不拉 crypto） */
export declare function randomHex4(): Promise<string>;
