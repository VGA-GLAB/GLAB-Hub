import type { AuthIdentity } from '../../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../data.ts';
import { canSee, parseAudience, resolveRoles } from '../roles/audience.ts';
import type { EventRow } from './store.ts';

export function visibleEvents(db: SqlDb, identity: AuthIdentity, rows: EventRow[]): EventRow[] {
  const roles = resolveRoles(db, identity.userId);
  return rows.filter(event => canSee(parseAudience(event.audience_roles), roles, event.created_by === identity.userId, identity.isAdmin));
}
