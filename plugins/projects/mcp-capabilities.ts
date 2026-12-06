import type { CorpusContext } from '../../corpus/server/hub/sdk.ts';
import { registerReadOnlyCapability } from '../access/read-only-capability.ts';
import { getProjectWithMembers, listProjects, type ProjectRow, type SqlDb } from '../data.ts';
import { contract } from '#glab-contract-runtime'; /* augur-inject:import:138bade6 */
import augurContract_b828b737 from '../../contracts/mcp-project-detail.contract.ts'; /* augur-inject:contract-predicate:a3b81fbf */

function projectSummary(row: ProjectRow) {
  return { id: row.id, name: row.name, status: row.status };
}

export function readMcpProjectDetail(db: SqlDb, userId: string, id: string):
  (ReturnType<typeof projectSummary> & { description?: string | null; repoUrl?: string | null }) | null {
  const project = getProjectWithMembers(db, id);
  if (!project || project.status !== 'active') return null;
  const summary = projectSummary(project);
  if (!project.members.some(member => member.user_id === userId)) return summary;
  return { ...summary, description: project.description, repoUrl: project.repo_url };
}
// @ts-expect-error augur-inject
readMcpProjectDetail = contract(readMcpProjectDetail, { ...augurContract_b828b737, contractId: 'C-23', mode: 'observe', sample: 1, where: 'plugins/projects/mcp-capabilities.ts:9', rule: 'contract-wrap', id: 'b828b737' }); /* augur-inject:contract-wrap:b828b737 */

export function registerProjectsMcp(ctx: CorpusContext): void {
  registerReadOnlyCapability(ctx, {
    id: 'list', title: '活動中のプロジェクト', description: '活動中のプロジェクトの一覧を取得します。',
    read: db => ({ projects: listProjects(db, { status: 'active' }).map(projectSummary) }),
  });
  registerReadOnlyCapability(ctx, {
    id: 'detail', title: 'プロジェクト詳細', description: '活動中のプロジェクトの概要を取得します。説明とリポジトリは所属メンバーに表示します。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string', minLength: 1, maxLength: 200 } }, required: ['projectId'] },
    read(db, identity, { projectId }) {
      if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 200) return { error: 'invalid_project_id' };
      return { project: readMcpProjectDetail(db, identity.userId, projectId) };
    },
  });
}
