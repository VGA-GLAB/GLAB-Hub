import { contract } from '#glab-contract-runtime'; /* augur-inject:import:b950ca83 */
import augurContract_4b405e23 from '../../contracts/team-production-access.contract.ts'; /* augur-inject:contract-predicate:93295d42 */
export interface ProductionActor {
  userId: string;
  isAdmin: boolean;
}

export interface ProductionProject {
  status: string;
  members: ReadonlyArray<{ user_id: string }>;
}

/** @implements SPEC-GLAB-TEAM-PRODUCTION-001 */
export function canViewTeamProduction(actor: ProductionActor | null, project: ProductionProject): boolean {
  if (!actor?.userId.trim() || project.status !== 'active') return false;
  return actor.isAdmin || project.members.some(member => member.user_id === actor.userId);
}
// @ts-expect-error augur-inject
canViewTeamProduction = contract(canViewTeamProduction, { ...augurContract_4b405e23, contractId: 'C-19', mode: 'observe', sample: 1, where: 'plugins/projects/team-production-access.ts:12', rule: 'contract-wrap', id: '4b405e23' }); /* augur-inject:contract-wrap:4b405e23 */
