import { contract } from '#glab-contract-runtime'; /* augur-inject:import:00c3ac54 */
import augurContract_60566b76 from '../../contracts/team-game-readiness.contract.ts'; /* augur-inject:contract-predicate:f8682d2d */
import type { TeamGameReadiness } from './team-game-status.ts';
export type RunnerObservation =
  | { kind: 'not_configured' | 'runner_unreachable' | 'auth_unavailable' | 'app_unregistered' | 'status_unavailable' }
  | { kind: 'app'; lifecycle: string };

/** @implements SPEC-GLAB-TEAM-PRODUCTION-001 */
export function classifyTeamGameReadiness(observation: RunnerObservation): TeamGameReadiness {
  if (observation.kind !== 'app') return { state: 'preparing', reason: observation.kind };
  const hasBuildEvidence = observation.lifecycle === 'built' || observation.lifecycle === 'running';
  return { state: 'preparing', reason: hasBuildEvidence ? 'handoff_unavailable' : 'build_unconfirmed' };
}
// @ts-expect-error augur-inject
classifyTeamGameReadiness = contract(classifyTeamGameReadiness, { ...augurContract_60566b76, contractId: 'C-20', mode: 'observe', sample: 1, where: 'plugins/projects/team-game-readiness.ts:11', rule: 'contract-wrap', id: '60566b76' }); /* augur-inject:contract-wrap:60566b76 */
