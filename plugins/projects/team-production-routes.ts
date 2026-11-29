import { getIdentity, getUserSession, type CorpusContext, type Hono } from '../../corpus/server/hub/sdk.ts';
import { listProjectsWithMembers } from '../data.ts';
import { canViewTeamProduction, type ProductionActor } from './team-production-access.ts';
import { productionRepoKey, readTeamProductionEntries, runnerOrigin } from './team-production-config.ts';
import { readTeamGameReadiness } from './team-game-probe.ts';

/** @implements SPEC-GLAB-TEAM-PRODUCTION-001 */
export function registerTeamProductionRoutes(router: Hono, ctx: Pick<CorpusContext, 'db' | 'env' | 'tokenProvider'>): void {
  const entries = readTeamProductionEntries(ctx.env('GLAB_TEAM_PRODUCTION_ENTRIES'));
  const origin = runnerOrigin(ctx.env('GLAB_TEAM_PRODUCTION_RUNNER_ORIGIN'));
  const projectKey = ctx.env('GLAB_TEAM_PRODUCTION_RUNNER_PROJECT_KEY');

  function visibleTeams(actor: ProductionActor) {
    if (!entries.size) return [];
    const projects = listProjectsWithMembers(ctx.db)
      .map(project => ({ project, key: productionRepoKey(project.repo_url) }));
    const counts = new Map<string, number>();
    for (const { key } of projects) {
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return projects.flatMap(({ project, key }) => {
      const entry = key && counts.get(key) === 1 ? entries.get(key) : undefined;
      return entry && canViewTeamProduction(actor, project) ? [{ project, entry }] : [];
    });
  }

  router.get('/team-production', c => {
    c.header('Cache-Control', 'private, no-store');
    if (!getUserSession(c)) return c.json({ error: 'authentication_required' }, 401);
    const teams = visibleTeams(getIdentity(c)).map(({ project, entry }) => ({
      id: project.id,
      name: project.name,
      links: {
        github: entry.projectRepo,
        praeforma: entry.praeforma,
        actio: entry.actio,
        notion: entry.notion,
        discord: entry.discord,
      },
    }));
    return c.json({ teams });
  });

  router.get('/team-production/:id/game', async c => {
    c.header('Cache-Control', 'private, no-store');
    const session = getUserSession(c);
    if (!session) return c.json({ error: 'authentication_required' }, 401);
    const team = visibleTeams(getIdentity(c)).find(({ project }) => project.id === c.req.param('id'));
    if (!team) return c.json({ error: 'team_unavailable' }, 404);
    const game = await readTeamGameReadiness({
      origin,
      appId: team.entry.appId,
      authorize: async (path, init) => {
        if (!origin || !projectKey) return null;
        const target = { service: 'odeum-runner', projectKey, baseUrl: origin };
        const authorized = await ctx.tokenProvider.authorize(session, target, { path, action: 'read', init });
        return authorized?.init ?? null;
      },
    });
    return c.json({ game });
  });
}
