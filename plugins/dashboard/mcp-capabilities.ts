import type { CorpusContext } from '../../corpus/server/hub/sdk.ts';
import { registerReadOnlyCapability } from '../access/read-only-capability.ts';
import { listMemberRoles, readActivityStats } from './activity.ts';

export function registerDashboardMcp(ctx: CorpusContext): void {
  registerReadOnlyCapability(ctx, {
    id: 'summary', title: 'ダッシュボード概要', description: 'ログイン中の部員の承認状態、役職、活動件数を取得します。',
    read(db, identity) {
      return {
        admission: 'approved',
        roles: listMemberRoles(db, identity.userId),
        stats: readActivityStats(db, identity.userId, Date.now() - 30 * 86_400_000),
      };
    },
  });
}
