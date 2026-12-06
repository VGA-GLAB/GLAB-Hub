import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono, type AuthIdentity, type Context, type McpAuthContext, type McpTool } from '../corpus/server/hub/sdk.ts';
import { MCP_PERMISSION_KEYS } from '../plugins/access/mcp-catalog.ts';
import { registerMcpConnectorRoutes } from '../plugins/access/mcp-connector-routes.ts';
import { listMcpConnectors, saveMcpConnector } from '../plugins/access/mcp-connector-store.ts';
import { decideMcpAccess, glabMcpPolicy } from '../plugins/access/mcp-policy.ts';
import { glabOperationPolicy } from '../plugins/access/operation-policy.ts';
import { configureAdmissionPolicy, memberAccessPolicy } from '../plugins/access/policy.ts';
import { openTempDb } from './sqlite-fixture.ts';

const settings = { displayName: 'Client', isActive: true, permissions: { 'mcp:dashboard:read': true } };
const identity: AuthIdentity = { userId: 'member', externalId: 'external', role: 'member', displayName: null, projectKey: 'glab', isAdmin: false };
const oauth: McpAuthContext = {
  identity, authMethod: 'mcp_oauth', connectorId: 'client', permissions: ['mcp:dashboard:read'],
  scopes: [], clientId: 'client', deviceId: null,
};
const summary: McpTool = {
  name: 'dashboard__summary', title: 'Summary', description: 'Read the dashboard', inputSchema: { type: 'object' },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

test('all four independent MCP authorization requirements must hold', () => {
  const allow = { readOnlyTool: true, connectorGranted: true, tokenGranted: true, memberApproved: true };
  assert.equal(decideMcpAccess(allow), true);
  for (const key of Object.keys(allow)) assert.equal(decideMcpAccess({ ...allow, [key]: false }), false);
});

test('MCP policy filters and calls use current connector, scope, explicit tool and admission', async t => {
  const { db, close } = openTempDb('glab-mcp-policy-');
  t.after(close);
  configureAdmissionPolicy(db);
  const save = (id: string, active: boolean) => saveMcpConnector(db, id, { ...settings, isActive: active }, 'admin', '2026-12-06T00:00:00Z');
  const check = (auth = oauth, tool = summary.name) => glabMcpPolicy.authorizeToolCall(tool, {}, auth);
  const tools = [summary, { ...summary, name: 'constructor' }, { ...summary, name: 'profile__self' },
    { ...summary, annotations: { ...summary.annotations, readOnlyHint: false } }];
  const approved = 'INSERT INTO glab_admission (user_id, requested_at, status) VALUES (?, 1, ?)';
  db.prepare(approved).run(identity.userId, 'pending');
  save('client', true);
  assert.deepEqual(glabMcpPolicy.filterTools(tools, oauth), []);
  assert.equal((await check()).allowed, false);
  db.prepare("UPDATE glab_admission SET status = 'approved' WHERE user_id = ?").run(identity.userId);
  assert.deepEqual(glabMcpPolicy.filterTools(tools, oauth), [summary]);
  assert.equal((await check()).allowed, true);
  assert.equal((await check(oauth, 'constructor')).allowed, false);
  assert.equal((await check({ ...oauth, permissions: [] })).allowed, false);
  assert.equal((await check({ ...oauth, connectorId: 'missing' })).allowed, false);
  assert.deepEqual(glabMcpPolicy.scopesSupported(), MCP_PERMISSION_KEYS);
  save('client', false);
  assert.equal((await check()).allowed, false);
  save('default', true);
  assert.equal((await glabMcpPolicy.authorizeToolCall(summary.name, {}, {
    ...oauth, connectorId: null, authMethod: 'service_session', permissions: [],
  })).allowed, true);
  assert.equal((await check()).allowed, false);
  db.prepare("UPDATE glab_admission SET status = 'rejected' WHERE user_id = ?").run(identity.userId);
  save('client', true);
  assert.equal((await check({ ...oauth, identity: { ...identity, isAdmin: true } })).allowed, false);
});

test('admin API validates live approval, body size and catalog before replacing grants', async t => {
  const { db, close } = openTempDb('glab-mcp-admin-');
  t.after(close);
  configureAdmissionPolicy(db);
  const path = '/api/x/access/mcp-connectors';
  const router = new Hono();
  registerMcpConnectorRoutes(router, db);
  const app = new Hono();
  let actor = identity;
  app.use('*', async (c, next) => { c.set('auth', actor); await next(); });
  app.route('/api/x/access', router);
  const put = (body: unknown) => app.request(`${path}/client`, { method: 'PUT', body: JSON.stringify(body) });
  db.prepare("INSERT INTO glab_admission (user_id, requested_at, status) VALUES (?, 1, 'approved')").run(actor.userId);
  assert.equal((await app.request(path)).status, 403);
  actor = { ...actor, isAdmin: true };
  assert.equal((await put(settings)).status, 200);
  assert.equal((await app.request(path)).status, 200);
  assert.equal(listMcpConnectors(db)[0]?.permissions['mcp:dashboard:read'], true);
  assert.equal((await put({ ...settings, permissions: { 'mcp:unknown:read': true } })).status, 400);
  assert.equal((await put({ ...settings, notes: '文'.repeat(6_000) })).status, 413);
  assert.equal(listMcpConnectors(db)[0]?.permissions['mcp:dashboard:read'], true);
  assert.equal((await put({ ...settings, permissions: {} })).status, 200);
  assert.equal(listMcpConnectors(db)[0]?.permissions['mcp:dashboard:read'], false);
  const context = { req: { path: `${path}/client`, method: 'PUT' } } as Context;
  const write = glabOperationPolicy(context);
  assert.equal(write?.action, 'mcp.connectors.update');
  assert.equal(write?.risk, 'important');
  assert.equal(write?.maximumBodyBytes, 16 * 1024);
  const read = glabOperationPolicy({ req: { path, method: 'GET' } } as Context);
  assert.equal(read?.action, 'mcp.connectors.read');
  assert.equal(read?.risk, 'sensitive_read');
  assert.equal(await write?.authorizeResource(context, actor), true);
  db.prepare("UPDATE glab_admission SET status = 'rejected' WHERE user_id = ?").run(actor.userId);
  assert.equal(await write?.authorizeResource(context, actor), false);
  assert.equal((await put(settings)).status, 403);
  assert.equal((await app.request(path)).status, 403);
});

test('legacy MCP and generic HTTP capability calls cannot bypass connector policy', () => {
  const app = new Hono();
  app.use('*', memberAccessPolicy);
  app.all('*', c => c.json({ exposed: true }));
  return Promise.all(['/mcp', '/api/capabilities', '/api/capabilities/profile/self/invoke'].map(async path => {
    assert.equal((await app.request(path, { method: 'POST' })).status, 403);
  }));
});
