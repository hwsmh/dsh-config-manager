import { importRoutes } from './import.js';
import { snapshotRoutes } from './snapshots.js';
import { profileRoutes } from './profiles.js';
import { backupRoutes } from './backup.js';
import { consultRoutes } from './consult.js';
import { foreignRoutes } from './foreign.js';
import { syncRoutes } from './sync.js';
import { syncV2Routes } from './sync-v2.js';
import { prefsRoutes } from './prefs.js';
import { marketRoutes } from './market.js';
import { meRoutes } from './me.js';
import { historyRoutes } from './history.js';
import { recoveryRoutes } from './recovery.js';
import { sessionExportRoutes } from './session-export.js';
import { pathBrowseRoutes } from './path-browse.js';
import { auditRoutes } from './audit.js';
import { scheduleAttachmentRefWarmup } from '../adapters/attachments.js';
export function buildRoutes(env) {
    // 挂载时在后台预热「附件引用面」索引（见 adapters/attachments.ts 的 scheduleAttachmentRefWarmup）：
    // 它是预览里唯一要整份解压会话日志的一段（本机约 7–9 s），落在用户第一次打开「历史对话」时
    // 就是一次明显的卡顿。这里只排期、不等待，失败静默；`DCM_DISABLE_PREVIEW_WARMUP=1` 可关。
    scheduleAttachmentRefWarmup(env.host);
    return [
        ...importRoutes(env),
        ...snapshotRoutes(env),
        ...profileRoutes(env),
        ...backupRoutes(env),
        ...consultRoutes(env),
        ...foreignRoutes(env),
        ...syncRoutes(env),
        ...syncV2Routes(env),
        ...prefsRoutes(env),
        ...marketRoutes(env),
        ...meRoutes(env),
        ...historyRoutes(env),
        ...recoveryRoutes(env),
        ...sessionExportRoutes(env),
        ...pathBrowseRoutes(env),
        ...auditRoutes(env),
    ];
}
//# sourceMappingURL=index.js.map