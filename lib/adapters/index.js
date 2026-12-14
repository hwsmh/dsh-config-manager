import { SettingsAdapter } from './settings.js';
import { UiAdapter } from './ui.js';
import { ProvidersAdapter } from './providers.js';
import { PluginsAdapter } from './plugins.js';
import { McpAdapter } from './mcp.js';
import { PromptsAdapter } from './prompts.js';
import { SkillsAdapter } from './skills.js';
import { AgentPresetsAdapter } from './agent-presets.js';
import { AgentInstructionsAdapter } from './agent-instructions.js';
import { WorkspacesAdapter } from './workspaces.js';
import { CredentialsAdapter } from './credentials.js';
import { PluginFilesAdapter } from './plugin-files.js';
import { SessionsAdapter } from './sessions.js';
import { AttachmentsAdapter } from './attachments.js';
import { SelfAdapter } from './self.js';
import { PluginDataAdapter } from './plugin-data.js';
import { ExtrasAdapter } from './extras.js';
import { claimedDshHomeTopLevels, dshHomePrefixInOsHome } from '../core/plugin-data-registry.js';
/** 组装默认 adapter 列表（pluginFiles/sessions 恒挂载但 defaultIncluded=false，用户勾选才导出） */
export function createAdapters(options = {}) {
    const namespaces = options.namespaces ?? [];
    const adapters = [
        new SettingsAdapter(namespaces),
        new UiAdapter(namespaces),
        new ProvidersAdapter(),
        new PluginsAdapter(options.selfPluginName, options.localPluginPack),
        new McpAdapter(),
        new PromptsAdapter(),
        new SkillsAdapter(),
        new AgentPresetsAdapter(),
        new AgentInstructionsAdapter(),
        new WorkspacesAdapter(),
        new CredentialsAdapter({ namespaces, refs: options.credentialsRefs }),
        new PluginFilesAdapter(options.pluginFiles, options.pluginFilesDir),
        // 第三方插件数据（两个分区：配置类 / 大资产类；均 defaultIncluded=false，用户显式勾选）
        new PluginDataAdapter('pluginData'),
        new PluginDataAdapter('pluginAssets'),
    ];
    // self 分区：插件自身配置（同步/市场/偏好），portable 默认包含；'' = 不挂载
    if (options.selfDir !== '') {
        adapters.push(new SelfAdapter(options.selfDir ?? 'dsh-config-manager'));
    }
    if (options.includeSessions) {
        adapters.push(new SessionsAdapter());
        // P1：附件必须排在 sessions **之后** —— 它的收集面由「本次选中的会话」决定，
        // 顺序反了不会报错，只会静默把所有会话都当成「未收窄」的全集。
        adapters.push(new AttachmentsAdapter());
    }
    // extras（附加文件）：**必须排最后** —— 计划 D9 的扫描顺序就是本数组顺序（core/exporter.ts:331），
    // 它只收「未被其它分区归属」的条目，排在前面会让归属判定与收集顺序互相打脸。
    adapters.push(new ExtrasAdapter(undefined, {
        // 按本机换算：`$DSH_HOME` 可能在系统家目录里（默认 `~/.dsh`），那时 osHome 区域
        // 落在 dshHome 命名空间内，必须同样让位，否则同一块数据被 pluginData 与 extras 双收。
        claimedTopLevel: (ctx) => claimedDshHomeTopLevels(undefined, dshHomePrefixInOsHome(ctx.osHomeDir, ctx.homeDir)),
    }));
    return adapters;
}
export { SettingsAdapter } from './settings.js';
export { UiAdapter, isUiNamespace, KNOWN_UI_NAMESPACE_PREFIXES, uiMigrationNotes } from './ui.js';
export { ProvidersAdapter, DEFAULT_PROVIDER_NAMESPACES } from './providers.js';
export { PluginsAdapter, USER_PATCH_FILE } from './plugins.js';
export { McpAdapter, extractMcpServers, buildMcpPatchLine } from './mcp.js';
export { PromptsAdapter, extractPrompts, mergePromptIntoLine, buildPromptLine } from './prompts.js';
export { SkillsAdapter } from './skills.js';
export { AgentPresetsAdapter } from './agent-presets.js';
export { AgentInstructionsAdapter } from './agent-instructions.js';
export { WorkspacesAdapter } from './workspaces.js';
export { CredentialsAdapter, defaultCredentialRefs } from './credentials.js';
export { PluginFilesAdapter, DEFAULT_PLUGIN_FILE_WHITELIST } from './plugin-files.js';
export { SessionsAdapter } from './sessions.js';
export { AttachmentsAdapter } from './attachments.js';
export { ExtrasAdapter, isExtrasMemberRel } from './extras.js';
export { SelfAdapter, SELF_CONFIG_FILES } from './self.js';
export { PluginDataAdapter } from './plugin-data.js';
export { FileCollectionAdapter } from './file-collection.js';
/* JSON 分区共享校验骨架（本导出是其接入点）。收敛轨迹：
 *  · t31 抽出骨架，settings / ui / providers / plugins / mcp / prompts / credentials /
 *    pluginFiles 八个分区的样板并入；
 *  · t7 接上 workspaces.ts 与 file-collection.ts 基类的 version 守卫 + 形状检查收尾；
 *  · t11 给骨架加了可选第 6 参 `objectMessageKey`（object 错误的文案键，缺省
 *    `adapter.validate.object`），file-collection 的 object 守卫也并入并沿用文件类分区原专用键
 *    `adapter.validate.fileSection`，故 5 个文件类分区的用户可见报错文案逐字不变。
 * 现状：**9 个分区全部走共享骨架**（settings / ui / providers / plugins / mcp / prompts /
 * credentialsStatus / pluginFiles / workspaces），文件类基类（skills / agentPresets /
 * agentInstructions / sessions / self）同样走它 —— src/adapters 下不再有任何手写 validate 样板。 */
export { validateJsonSection } from './json-section.js';
//# sourceMappingURL=index.js.map