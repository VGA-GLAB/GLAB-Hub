import type { RunnerObservation } from '../plugins/projects/team-game-readiness.ts';
import type { TeamGameReadiness } from '../plugins/projects/team-game-status.ts';

export default {
  post(result: TeamGameReadiness, observation: RunnerObservation): true | string {
    const reason = observation.kind === 'app'
      ? (['built', 'running'].includes(observation.lifecycle) ? 'handoff_unavailable' : 'build_unconfirmed')
      : observation.kind;
    return (result.state === 'preparing' && result.reason === reason) || 'Runner diagnostics must preserve the observed reason';
  },
};
