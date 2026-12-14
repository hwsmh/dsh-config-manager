import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.js';
/** 与 `src/schema/types.ts` 的 `SectionId` 逐一对应（顺序按该文件给出）。 */
const SECTION_IDS = [
    'settings',
    'ui',
    'providers',
    'plugins',
    'mcp',
    'prompts',
    'skills',
    'agentPresets',
    'agentInstructions',
    'workspaces',
    'pluginFiles',
    'credentialsStatus',
    'secrets',
    'sessions',
    'self',
    'pluginData',
    'pluginAssets',
    'attachments',
    'extras',
];
/** 稳定可读的假摘要（形状与 `ContentHash` 一致：`sha256:` + 64 hex）。 */
export function hashOf(seed) {
    return `sha256:${seed.toString(16).padStart(64, '0')}`;
}
export function makeManifest(knobs = {}) {
    const objectCount = knobs.objects ?? 10;
    const sectionCount = knobs.sections ?? 8;
    const encrypted = knobs.encrypted ?? false;
    const objects = {};
    for (let index = 0; index < objectCount; index += 1) {
        const path = `sections/o${index}.json`;
        objects[path] = { path, hash: hashOf(index + 1), size: 32, kind: 'file' };
    }
    const sections = {};
    for (const sectionId of SECTION_IDS.slice(0, sectionCount)) {
        sections[sectionId] = { hash: hashOf(900), objectCount: 1, encrypted };
    }
    return {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: 'group-a',
        generation: 3,
        parentGeneration: 2,
        createdAt: '2026-12-02T00:00:00.000Z',
        deviceId: 'device-a',
        providerId: 'provider-a',
        objects,
        tombstones: {},
        // 19 个键全必填，夹具只造前 N 个；断言只依赖计数，所以这里显式标注来源。
        sections: sections,
        capabilitiesUsed: [],
    };
}
/** 一个满足 `SyncProvider` 契约的替身：只有能力位与方法存在性，没有网络。 */
export function makeProvider(id, capabilities) {
    const capabilitySet = new Set(capabilities);
    return {
        id,
        kind: 'rest',
        capabilities: capabilitySet,
        async connect() {
            return;
        },
        async test() {
            return { ok: true, message: 'ok', capabilities: capabilitySet };
        },
        async list(_prefix) {
            return [];
        },
        async read(_ref) {
            return new Uint8Array();
        },
        async write(key, _body) {
            return { key };
        },
        async remove(_key) {
            return;
        },
        async getVersion(_key) {
            return undefined;
        },
        async checkIntegrity(_ref, _expected) {
            return 'ok';
        },
    };
}
//# sourceMappingURL=test-fixtures.js.map