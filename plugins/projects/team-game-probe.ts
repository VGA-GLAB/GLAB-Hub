import { classifyTeamGameReadiness, type RunnerObservation } from './team-game-readiness.ts';
import type { TeamGameReadiness } from './team-game-status.ts';

interface TeamGameProbe {
  origin?: string;
  appId?: string;
  authorize: (path: string, init: RequestInit) => Promise<RequestInit | null>;
  fetcher?: typeof fetch;
}

async function observeRunner(probe: TeamGameProbe): Promise<RunnerObservation> {
  if (!probe.origin || !probe.appId) return { kind: 'not_configured' };
  const fetcher = probe.fetcher ?? fetch;
  const init: RequestInit = {
    method: 'GET',
    headers: { 'cache-control': 'no-store' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(2_500),
  };
  try {
    const health = await fetcher(probe.origin + '/api/health', init);
    if (!health.ok) return { kind: 'runner_unreachable' };
    const payload = await health.json() as { service?: string } | null;
    if (payload?.service !== 'custos') return { kind: 'runner_unreachable' };
  } catch {
    return { kind: 'runner_unreachable' };
  }

  const path = '/api/apps/' + encodeURIComponent(probe.appId);
  try {
    const authorized = await probe.authorize(path, { ...init, signal: AbortSignal.timeout(2_500) });
    if (!authorized) return { kind: 'auth_unavailable' };
    const response = await fetcher(probe.origin + path, { ...authorized, redirect: 'error' });
    if (response.status === 401 || response.status === 403) return { kind: 'auth_unavailable' };
    if (response.status === 404) {
      const body = await response.json() as { error?: string } | null;
      return { kind: body?.error === 'unknown app' ? 'app_unregistered' : 'status_unavailable' };
    }
    if (!response.ok) return { kind: 'status_unavailable' };
    const body = await response.json() as { config?: { id?: string }; status?: { lifecycle?: string } } | null;
    if (body?.config?.id !== probe.appId || typeof body.status?.lifecycle !== 'string') return { kind: 'status_unavailable' };
    return { kind: 'app', lifecycle: body.status.lifecycle };
  } catch {
    return { kind: 'status_unavailable' };
  }
}

/** @implements SPEC-GLAB-TEAM-PRODUCTION-001 */
export async function readTeamGameReadiness(probe: TeamGameProbe): Promise<TeamGameReadiness> {
  return classifyTeamGameReadiness(await observeRunner(probe));
}
