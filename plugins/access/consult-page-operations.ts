/** Claude Consult page join requests: subject-bound self operations and admin review.
 * @implements SPEC-GLAB-BOUND-AUTH-001
 * @implements SPEC-GLAB-CONSULT-PAGE-001
 */
import type { ServiceOperationPolicy } from '../../corpus/server/hub/sdk.ts';
import { readConsultPageRequest } from '../consult-page/store.ts';
import { currentAdmissionDatabase } from './policy.ts';
import { approved, classify } from './operation-classification.ts';

const SELF_ACTIONS: Record<string, [string, 'sensitive_read' | 'important']> = {
  GET: ['consult-page.request.self.read', 'sensitive_read'],
  PUT: ['consult-page.request.self.submit', 'important'],
  DELETE: ['consult-page.request.self.withdraw', 'important'],
};

export const consultPageOperationPolicy: ServiceOperationPolicy = c => {
  const path = c.req.path, method = c.req.method;
  if (path === '/api/x/consult-page/request') {
    const action = SELF_ACTIONS[method];
    if (!action) return null;
    // The endpoint only reads/writes the row keyed by this verified subject.
    return classify(action[0], action[1], (_context, identity) => approved(identity) && identity.userId.length > 0, 4 * 1024);
  }
  if (path === '/api/x/consult-page/requests' && method === 'GET') {
    return classify('consult-page.requests.read', 'sensitive_read', (_context, identity) => approved(identity) && identity.isAdmin);
  }
  const match = /^\/api\/x\/consult-page\/requests\/([^/]+)$/.exec(path);
  if (!match || method !== 'PUT') return null;
  let userId: string;
  try { userId = decodeURIComponent(match[1] ?? ''); } catch { return null; }
  if (!userId || userId.includes('/')) return null;
  return classify('consult-page.request.decide', 'important', (_context, identity) =>
    approved(identity) && identity.isAdmin && readConsultPageRequest(currentAdmissionDatabase(), userId) !== null, 4 * 1024);
};
