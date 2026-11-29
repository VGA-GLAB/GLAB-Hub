import type { ProductionActor, ProductionProject } from '../plugins/projects/team-production-access.ts';

export default {
  post: (result: boolean, actor: ProductionActor | null, project: ProductionProject): true | string => (
    result === Boolean(
      actor?.userId.trim() && project.status === 'active'
      && (actor.isAdmin || project.members.some(member => member.user_id === actor.userId))
    ) || 'Team production visibility must match active project membership or administrator access'
  ),
};
