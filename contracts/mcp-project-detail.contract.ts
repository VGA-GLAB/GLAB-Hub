import type { SqlDb } from '../plugins/data.ts';
import type { readMcpProjectDetail } from '../plugins/projects/mcp-capabilities.ts';

export default {
  post(result: ReturnType<typeof readMcpProjectDetail>, db: SqlDb, userId: string, id: string): true | string {
    const project = db.prepare("SELECT 1 FROM glab_project WHERE id = ? AND status = 'active'").get(id);
    if (!project) return (result === null) || 'Inactive projects must not be returned';
    const member = db.prepare('SELECT 1 FROM glab_project_member WHERE project_id = ? AND user_id = ?').get(id, userId);
    return (result !== null && ('repoUrl' in result) === Boolean(member)) || 'Private detail must follow current membership';
  },
};
