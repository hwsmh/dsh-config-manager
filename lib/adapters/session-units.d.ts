/** 相对路径归一化为 POSIX（反斜杠 → 正斜杠）；与单元 id 规则共用同一份实现。 */
export declare function normalizeSessionRelPath(relPath: string): string;
/**
 * 单个文件相对路径 → 会话单元 id（`<projectKey>/<sessionDir>`）。
 *
 * 与 `SessionsAdapter.unitIdOf` 逐字同源（该方法现在只是转调本函数）；浅路径（段数 < 2，
 * 含空串）原样返回归一化后的整串，**不抛错**。
 */
export declare function sessionUnitIdOf(relPath: string): string;
/**
 * 相对路径清单 → 会话单元 id 列表（**按首次出现顺序去重**）。
 *
 * 入参是纯字符串清单（`string[]`），形状守卫由调用方做完再交进来 —— 生产侧唯一消费者是
 * `src/sync/companion-sections.ts` 的 `attachmentWhitelist`（它逐条判 `typeof ... === 'string'`）。
 * 输入可以是真实盘面清单（导出侧）也可以是包里声明的路径（导入/白名单侧）：每个文件都必须归到
 * 某个单元，因此这里不做「是不是会话日志」的过滤 —— 那是 `core/session-select.ts` 的职责。
 */
export declare function sessionUnitIdsOf(relPaths: readonly string[]): string[];
