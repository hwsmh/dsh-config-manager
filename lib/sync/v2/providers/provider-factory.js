import { SyncTransportError } from '../../transport.js';
import { GitProvider } from './git-provider.js';
import { WebDavProvider } from './webdav-provider.js';
import { S3Provider } from './s3-provider.js';
import { GistProvider } from './gist-provider.js';
import { GitHubRestProvider } from './github-rest-provider.js';
import { RestProvider } from './rest-provider.js';
/** 全部受支持的通道种类（顺序即 UI 展示顺序）。 */
export const PROVIDER_KINDS = [
    'git',
    'webdav',
    's3',
    'gist',
    'github-rest',
    'rest',
];
/**
 * 按 spec 构造 provider。
 *
 * 未知 kind 抛 `kind:'config'`（永远不要「猜一个默认通道」——那会让同步写进用户没配置的地方）。
 */
export function createProvider(spec) {
    switch (spec.kind) {
        case 'git':
            return new GitProvider(spec);
        case 'webdav':
            return new WebDavProvider(spec);
        case 's3':
            return new S3Provider(spec);
        case 'gist':
            return new GistProvider(spec);
        case 'github-rest':
            return new GitHubRestProvider(spec);
        case 'rest':
            return new RestProvider(spec);
        default: {
            const kind = spec;
            throw new SyncTransportError(`unknown sync channel kind: ${String(kind.kind)}`, {
                kind: 'config',
                retryable: false,
                code: 'provider-kind-unknown',
            });
        }
    }
}
/** 判断某个字符串是不是受支持的通道种类（配置文件来源用）。 */
export function isProviderKind(value) {
    return typeof value === 'string' && PROVIDER_KINDS.includes(value);
}
/**
 * 期望能力 vs 实际能力。
 *
 * 协调层拿它决定「能不能用条件写 / 能不能端到端复核」，并把 `missing` 如实写进提示，
 * 禁止在这里做「差不多能用」的替换。
 */
export function capabilityDiff(provider, expected) {
    const satisfied = [];
    const missing = [];
    for (const capability of expected) {
        if (provider.capabilities.has(capability))
            satisfied.push(capability);
        else
            missing.push(capability);
    }
    return { satisfied, missing };
}
/** 构造并核对期望能力：缺任何一项都抛错（用于「该场景必须有条件写」这类硬要求）。 */
export function createProviderRequiring(spec, required) {
    const provider = createProvider(spec);
    const diff = capabilityDiff(provider, required);
    if (diff.missing.length > 0) {
        throw new SyncTransportError(`channel ${provider.kind} lacks required capabilities: ${diff.missing.join(', ')}`, { kind: 'config', retryable: false, code: 'provider-unsupported' });
    }
    return provider;
}
//# sourceMappingURL=provider-factory.js.map