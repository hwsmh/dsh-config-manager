/**
 * 分析器（`analyzer.ts`）的纯类型：包、分区提取产出、分析产出。
 *
 * 为什么单独一份：`analyzer.ts` 撞体量棘轮（`tests/file-size-ratchet.test.ts`），
 * 这些声明零运行时、零行为，搬出来只让那个文件少 30 行；没有第二份定义、也没有转发层，
 * 使用者直接从本模块 import（`analyzer.ts` 不 re-export，避免出现「两个 import 路径」）。
 */
export {};
//# sourceMappingURL=bundle-types.js.map