import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthIdentity, Context } from '../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../plugins/data.ts';
import { configureAdmissionPolicy } from '../plugins/access/policy.ts';
import { glabOperationPolicy } from '../plugins/access/operation-policy.ts';

const identity: AuthIdentity = { userId: 'viewer', externalId: 'mapped', role: 'general', displayName: 'Viewer', projectKey: 'glab', isAdmin: false };
const context = (method: string, path: string): Context => ({ req: { method, path } } as unknown as Context);
function fixture() {
  const state = { admitted: true, exists: true };
  configureAdmissionPolicy({ prepare: (sql: string) => ({
    get: () => {
      if (sql.includes('glab_admission')) return { status: state.admitted ? 'approved' : 'pending' };
      if (sql.includes('glab_consult_page_request')) return state.exists ? { user_id: 'someone' } : undefined;
      throw new Error('Unexpected resource query');
    },
    all: () => { throw new Error('Unexpected list query'); },
  }) } as unknown as SqlDb);
  return state;
}

test('own join request operations are subject-bound and need GLab approval', async () => {
  const state = fixture();
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const c = context(method, '/api/x/consult-page/request'), operation = glabOperationPolicy(c); assert.ok(operation);
    assert.equal(operation.risk, method === 'GET' ? 'sensitive_read' : 'important');
    assert.equal(await operation.authorizeResource(c, identity), true);
    assert.equal(await operation.authorizeResource(c, { ...identity, userId: '' }), false);
    state.admitted = false; assert.equal(await operation.authorizeResource(c, identity), false); state.admitted = true;
  }
  assert.equal(glabOperationPolicy(context('POST', '/api/x/consult-page/request')), null);
});

test('reviewing join requests is admin-only and needs an existing request', async () => {
  const state = fixture();
  const list = context('GET', '/api/x/consult-page/requests'), listOperation = glabOperationPolicy(list); assert.ok(listOperation);
  assert.equal(await listOperation.authorizeResource(list, identity), false);
  assert.equal(await listOperation.authorizeResource(list, { ...identity, isAdmin: true }), true);
  const decide = context('PUT', '/api/x/consult-page/requests/someone'), decideOperation = glabOperationPolicy(decide); assert.ok(decideOperation);
  assert.equal(decideOperation.risk, 'important');
  assert.equal(await decideOperation.authorizeResource(decide, identity), false);
  assert.equal(await decideOperation.authorizeResource(decide, { ...identity, isAdmin: true }), true);
  state.exists = false; assert.equal(await decideOperation.authorizeResource(decide, { ...identity, isAdmin: true }), false);
  assert.equal(glabOperationPolicy(context('DELETE', '/api/x/consult-page/requests/someone')), null);
  assert.equal(glabOperationPolicy(context('PUT', '/api/x/consult-page/requests/a%2Fb')), null);
});
