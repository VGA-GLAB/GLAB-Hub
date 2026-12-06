import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireAuth, startAuth } from '../corpus/server/auth.ts';
import { openDb } from '../corpus/server/db.ts';
import { installHostAccessPolicy } from '../corpus/server/host-access-policy.ts';
import { Hono, type CorpusContext } from '../corpus/server/hub/sdk.ts';
import type { HubRegistry } from '../corpus/server/hub/registry.ts';
import { makeMcpTokenIntrospector } from '../corpus/server/mcp-oauth.ts';
import { installMcpMetadata } from '../corpus/server/routes/mcp-metadata.ts';
import { makeMcpRouter } from '../corpus/server/routes/mcp.ts';
import { glabMcpPolicy } from '../plugins/access/mcp-policy.ts';
import { saveMcpConnector } from '../plugins/access/mcp-connector-store.ts';
import { glabOperationPolicy } from '../plugins/access/operation-policy.ts';
import { configureAdmissionPolicy, memberAccessPolicy } from '../plugins/access/policy.ts';
import { ensureSchema } from '../plugins/data.ts';
import { registerDashboardMcp } from '../plugins/dashboard/mcp-capabilities.ts';

test('Corpus MCP applies live GLAB approvals and connector grants to OAuth discovery and calls', async t => {
  const previousNoAuth = process.env.CORPUS_NO_AUTH;
  delete process.env.CORPUS_NO_AUTH;
  t.after(() => {
    if (previousNoAuth === undefined) delete process.env.CORPUS_NO_AUTH;
    else process.env.CORPUS_NO_AUTH = previousNoAuth;
  });

  const db = openDb(':memory:');
  t.after(() => db.close());
  ensureSchema(db);
  configureAdmissionPolicy(db);
  const userId = 'member';
  const toolName = 'dashboard__summary';
  const permission = 'mcp:dashboard:read';
  const connectorId = 'client';
  const origin = 'https://glab.example';
  const issuer = 'https://cernere.example';
  const bearer = 'crma_' + 'a'.repeat(38);
  let permissions = [permission];

  const stopAuth = startAuth({
    db, issuer, publicOrigin: origin, adminIds: new Set(), operationPolicy: glabOperationPolicy,
    sessions: { resolve: async () => null, run: async () => { throw new Error('Unexpected Composite operation'); } },
    delegations: { run: async () => { throw new Error('Unexpected delegated operation'); } },
    introspectMcpToken: makeMcpTokenIntrospector({
      baseUrl: issuer, resource: `${origin}/mcp`, projectKey: 'glab', clientId: 'glab', clientSecret: 'fixture',
    }, async () => Response.json({
      active: true, project_key: 'glab', sub: userId, client_id: 'client', connector_id: connectorId,
      scope: permission, permissions,
    })),
  });
  t.after(stopAuth);

  const capabilities: Parameters<CorpusContext['registerCapability']>[0][] = [];
  const registration: Pick<CorpusContext, 'moduleId' | 'registerCapability'> = {
    moduleId: 'dashboard',
    registerCapability: capability => { capabilities.push(capability); },
  };
  registerDashboardMcp(registration as CorpusContext);
  const [summary] = capabilities;
  assert.ok(summary);
  const invokeCapability = t.mock.fn<HubRegistry['invokeCapability']>(async (_module, _id, args, identity) =>
    summary.invoke(args, { db, identity, logger: console }));
  const registry: Pick<HubRegistry, 'invokeCapability' | 'listCapabilities'> = {
    invokeCapability,
    listCapabilities: () => [{ ...summary, moduleId: 'dashboard', capabilityId: summary.id }],
  };
  const app = new Hono();
  installMcpMetadata(app, origin, issuer, glabMcpPolicy);
  app.use('/mcp', requireAuth);
  app.use('/mcp/*', requireAuth);
  installHostAccessPolicy(app, memberAccessPolicy);
  app.route('/mcp', makeMcpRouter(registry as HubRegistry, glabMcpPolicy));

  const rpc = (method: string, authenticated = true, params?: object) => app.request('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(authenticated && { authorization: `Bearer ${bearer}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const call = () => rpc('tools/call', true, { name: toolName });
  const saveConnector = (isActive: boolean) => saveMcpConnector(db, connectorId, {
    displayName: 'Client', isActive, permissions: { [permission]: true },
  }, 'admin', '2026-12-06T00:00:00Z');
  const expectToolDenied = async () => {
    const list = await rpc('tools/list');
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).result.tools, []);
    const response = await call();
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'mcp_tool_forbidden' });
  };

  const unauthenticated = await rpc('tools/list', false);
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get('www-authenticate'),
    `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`);

  saveConnector(true);
  for (const response of [await rpc('tools/list'), await call()]) {
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'glab_approval_required');
  }
  db.prepare("UPDATE glab_admission SET status = 'approved' WHERE user_id = ?").run(userId);

  saveConnector(false);
  await expectToolDenied();
  saveConnector(true);
  permissions = [];
  await expectToolDenied();
  assert.equal(invokeCapability.mock.callCount(), 0);

  permissions = [permission];
  const list = await rpc('tools/list');
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).result.tools.map((tool: { name: string }) => tool.name), [toolName]);
  const response = await call();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.structuredContent.admission, 'approved');
  assert.equal(invokeCapability.mock.calls[0]?.arguments[3].userId, userId);
});
