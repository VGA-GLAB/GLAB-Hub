import type { AuthIdentity } from '../../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../data.ts';
import { readAdmission } from './store.ts';

export function isMcpApproved(db: SqlDb, identity: AuthIdentity): boolean {
  return Boolean(identity.userId.trim()) && readAdmission(db, identity.userId)?.status === 'approved';
}
