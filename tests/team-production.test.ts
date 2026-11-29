import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Hono } from '../corpus/server/hub/sdk.ts';
import { createProject, ensureSchema, upsertProjectMember } from '../plugins/data.ts';
import { canViewTeamProduction } from '../plugins/projects/team-production-access.ts';
import { readTeamGameReadiness } from '../plugins/projects/team-game-probe.ts';
import { productionRepoKey, readTeamProductionEntries, runnerOrigin } from '../plugins/projects/team-production-config.ts';
import { registerTeamProductionRoutes } from '../plugins/projects/team-production-routes.ts';

test('team production grants active team access to members and authenticated administrators only', () => {
  const team = { status: 'active', members: [{ user_id: 'team-member' }] };
  const member = { userId: 'team-member', isAdmin: false };
  const admin = { userId: 'admin', isAdmin: true };
  assert.equal(canViewTeamProduction(member, team), true);
  assert.equal(canViewTeamProduction(admin, team), true);
  assert.equal(canViewTeamProduction({ userId: 'other-member', isAdmin: false }, team), false);
  assert.equal(canViewTeamProduction(null, team), false);
  assert.equal(canViewTeamProduction({ userId: '', isAdmin: true }, team), false);
  assert.equal(canViewTeamProduction(admin, { ...team, status: 'archived' }), false);
});

test('team URLs are optional configuration and do not accept credentials or ambiguous repository keys', () => {
  const projectRepo = 'https://github.com/example/clicker';
  const key = productionRepoKey('https://github.com/Example/Clicker.git/');
  assert.equal(key, '/example/clicker');
  const entries = readTeamProductionEntries(JSON.stringify([
    { projectRepo, appId: 'clicker-test', actio: 'https://actio.example/board' },
    { projectRepo: 'https://github.com/example/another' },
  ]));
  assert.equal(entries.size, 2);
  assert.equal(entries.get('/example/clicker')?.actio, 'https://actio.example/board');
  assert.equal(entries.get('/example/clicker')?.notion, undefined);
  assert.equal(readTeamProductionEntries(undefined).size, 0);
  for (const url of ['not a URL', 'javascript:alert(1)', 'https://user:secret@example.test/board']) {
    assert.throws(() => readTeamProductionEntries(JSON.stringify([{ projectRepo, notion: url }])), /GLAB_TEAM_PRODUCTION_ENTRIES/);
  }
  assert.throws(() => readTeamProductionEntries(JSON.stringify([
    { projectRepo }, { projectRepo: 'https://github.com/EXAMPLE/clicker.git' },
  ])), /Duplicate repository/);
  assert.equal(runnerOrigin('http://127.0.0.1:7676/'), 'http://127.0.0.1:7676');
  assert.throws(() => runnerOrigin('http://runner.example'), /Invalid/);
  assert.throws(() => runnerOrigin('https://runner.example/path'), /Invalid/);
});

test('the list and direct game routes protect configured teams and recheck membership', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  ensureSchema(db);
  const repoUrl = 'https://github.com/example/clicker';
  const project = createProject(db, { name: 'Clicker', repoUrl, description: null });
  upsertProjectMember(db, project.id, 'member', 'member');
  const router = new Hono();
  router.use('*', async (c, next) => {
    const userId = c.req.header('x-test-user');
    if (userId) {
      c.set('auth', { userId, isAdmin: userId === 'admin' });
      c.set('serviceUserSession', { token: 'local-test-session' });
    }
    await next();
  });
  registerTeamProductionRoutes(router, {
    db,
    env: name => name === 'GLAB_TEAM_PRODUCTION_ENTRIES'
      ? JSON.stringify([{ projectRepo: repoUrl, praeforma: 'https://pf.example/team' }])
      : undefined,
    tokenProvider: { mode: 'test', authorize: async () => assert.fail('runner was not configured') },
  });
  const list = '/team-production';
  const game = list + '/' + project.id + '/game';
  assert.equal((await router.request(list)).status, 401);
  assert.equal((await router.request(game)).status, 401);
  const outsider = { headers: { 'x-test-user': 'outsider' } };
  assert.deepEqual(await (await router.request(list, outsider)).json(), { teams: [] });
  assert.equal((await router.request(game, outsider)).status, 404);
  for (const userId of ['member', 'admin']) {
    const init = { headers: { 'x-test-user': userId } };
    const response = await router.request(list, init);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), { teams: [{
      id: project.id, name: 'Clicker', links: { github: repoUrl, praeforma: 'https://pf.example/team' },
    }] });
    assert.deepEqual(await (await router.request(game, init)).json(), {
      game: { state: 'preparing', reason: 'not_configured' },
    });
  }
  db.prepare('DELETE FROM glab_project_member WHERE project_id = ?').run(project.id);
  assert.equal((await router.request(game, { headers: { 'x-test-user': 'member' } })).status, 404);
});

const origin = 'https://runner.example';
const authorize = async (_path: string, init: RequestInit): Promise<RequestInit> => ({
  ...init,
  headers: { authorization: 'Cernere-Delegation test-credential' },
});

test('unconfigured and unreachable runners prepare without requesting app metadata', async () => {
  const appId = 'clicker-a';
  const fetcher: typeof fetch = async () => { throw new Error('offline'); };
  assert.deepEqual(await readTeamGameReadiness({ appId, authorize, fetcher }), {
    state: 'preparing', reason: 'not_configured',
  });
  assert.deepEqual(await readTeamGameReadiness({
    origin, appId, authorize: async () => assert.fail('app request was authorized before health succeeded'), fetcher,
  }), { state: 'preparing', reason: 'runner_unreachable' });
});

test('app status uses only the configured origin and separates missing apps, missing builds and unavailable handoff', async () => {
  const appId = 'clicker-a';
  for (const [body, status, reason] of [
    [{ error: 'unknown app' }, 404, 'app_unregistered'],
    [{ error: 'not found' }, 404, 'status_unavailable'],
    [{ error: 'unauthorized' }, 401, 'auth_unavailable'],
    [{ config: { id: appId }, status: { lifecycle: 'idle' } }, 200, 'build_unconfirmed'],
    [{ config: { id: appId }, status: { lifecycle: 'built' } }, 200, 'handoff_unavailable'],
  ] as const) {
    const fetcher: typeof fetch = async (url, init) => {
      assert.equal(init?.redirect, 'error');
      if (url === origin + '/api/health') {
        assert.equal(new Headers(init?.headers).has('authorization'), false);
        return Response.json({ service: 'custos' });
      }
      assert.equal(url, origin + '/api/apps/' + appId);
      assert.equal(new Headers(init?.headers).get('authorization'), 'Cernere-Delegation test-credential');
      return Response.json(body, { status });
    };
    assert.deepEqual(await readTeamGameReadiness({ origin, appId, authorize, fetcher }), { state: 'preparing', reason });
  }
});

test('unavailable delegation leaves the app endpoint uncalled', async () => {
  const fetcher: typeof fetch = async url => {
    assert.equal(url, origin + '/api/health');
    return Response.json({ service: 'custos' });
  };
  assert.deepEqual(await readTeamGameReadiness({
    origin, appId: 'clicker-a', authorize: async () => null, fetcher,
  }), { state: 'preparing', reason: 'auth_unavailable' });
});
