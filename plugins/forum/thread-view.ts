import type { AuthIdentity } from '../../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../data.ts';
import { canSee, parseAudience, resolveRoles } from '../roles/audience.ts';
import { listThreads, type ForumThreadRow } from './store.ts';

export function visible(thread: ForumThreadRow, viewer: AuthIdentity, roles: string[]): boolean {
  return canSee(parseAudience(thread.audience_roles), roles, thread.created_by === viewer.userId, viewer.isAdmin);
}

export function view(thread: ForumThreadRow): Record<string, unknown> {
  return { id: thread.id, title: thread.title, body: thread.body, audienceRoles: parseAudience(thread.audience_roles) ?? [],
    pinned: Boolean(thread.pinned), createdBy: thread.created_by, createdAt: thread.created_at };
}

export function visibleThreads(db: SqlDb, identity: AuthIdentity, query?: string, role?: string): Record<string, unknown>[] {
  const roles = resolveRoles(db, identity.userId);
  return listThreads(db, query).filter(thread => visible(thread, identity, roles))
    .filter(thread => !role || (parseAudience(thread.audience_roles) ?? []).includes(role)).map(view);
}
