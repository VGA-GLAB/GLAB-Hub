import type { CorpusContext } from '../../corpus/server/hub/sdk.ts';
import { registerReadOnlyCapability } from '../access/read-only-capability.ts';
import { getEventStore, type EventRow } from './store.ts';
import { visibleEvents } from './visible-events.ts';

type ListEvents = () => Promise<EventRow[]>;

export function registerEventsMcp(ctx: CorpusContext, listEvents: ListEvents = () => getEventStore().list({})): void {
  registerReadOnlyCapability(ctx, {
    id: 'list', title: '参加対象のイベント', description: '現在の所属ロールで閲覧できる今後のイベントを取得します。',
    async read(db, identity) {
      const rows = visibleEvents(db, identity, await listEvents());
      return { events: rows.map(row => ({ id: row.id, title: row.title, body: row.body,
        startsAt: row.starts_at, endsAt: row.ends_at, location: row.location })) };
    },
  });
}
