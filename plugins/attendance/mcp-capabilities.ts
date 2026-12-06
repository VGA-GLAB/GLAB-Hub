import type { CorpusContext } from '../../corpus/server/hub/sdk.ts';
import { registerReadOnlyCapability } from '../access/read-only-capability.ts';
import { readOwnAttendance } from './own-history.ts';

export function registerAttendanceMcp(ctx: CorpusContext): void {
  registerReadOnlyCapability(ctx, {
    id: 'own_history', title: '自分の出席履歴', description: 'ログイン中の部員自身の直近30日分の出席履歴を取得します。',
    read(db, identity) {
      const rows = readOwnAttendance(db, identity.userId, Date.now());
      return { attendance: rows.map(row => ({ id: row.id, date: row.date, checkedInAt: row.checked_in_at,
        facilityId: row.facility_id, source: row.source, assurance: row.assurance })) };
    },
  });
}
