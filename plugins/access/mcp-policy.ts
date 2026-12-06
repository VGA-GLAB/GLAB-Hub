import type { AuthIdentity } from '../../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../data.ts';
import { isMcpApproved } from './mcp-admission.ts';
import { isMcpToolName, MCP_PERMISSION_KEYS, MCP_TOOL_PERMISSIONS } from './mcp-catalog.ts';
import { enabledMcpPermissions } from './mcp-connector-store.ts';
import { currentAdmissionDatabase } from './policy.ts';
import { contract } from '#glab-contract-runtime'; /* augur-inject:import:4e0cb312 */
import augurContract_e4b4605f from '../../contracts/mcp-access.contract.ts'; /* augur-inject:contract-predicate:a4bb0a5e */

// Structural subset of Corpus's pending MCP SDK contract. Both the old and
// new Corpus revisions can compile this module without changes to the gitlink.
interface McpAuthContext {
  identity: AuthIdentity;
  connectorId: string | null;
  authMethod: 'mcp_oauth' | 'service_session';
  permissions: readonly string[];
}

interface McpTool {
  name: string;
  annotations: { readOnlyHint: boolean };
}

type Decision = { allowed: true } | { allowed: false; status: 403 | 503; error: string };

export interface McpAccessRequirements {
  readOnlyTool: boolean;
  connectorGranted: boolean;
  tokenGranted: boolean;
  memberApproved: boolean;
}

export function decideMcpAccess(requirements: McpAccessRequirements): boolean {
  return requirements.readOnlyTool && requirements.connectorGranted && requirements.tokenGranted && requirements.memberApproved;
}
// @ts-expect-error augur-inject
decideMcpAccess = contract(decideMcpAccess, { ...augurContract_e4b4605f, contractId: 'C-21', mode: 'observe', sample: 1, where: 'plugins/access/mcp-policy.ts:31', rule: 'contract-wrap', id: 'e4b4605f' }); /* augur-inject:contract-wrap:e4b4605f */

function toolAuthorizer(db: SqlDb, auth: McpAuthContext): (toolName: string, readOnly: boolean) => boolean {
  const memberApproved = isMcpApproved(db, auth.identity);
  const enabled = enabledMcpPermissions(db, auth.connectorId ?? 'default');
  return (toolName, readOnly) => {
    const permission = isMcpToolName(toolName) ? MCP_TOOL_PERMISSIONS[toolName] : undefined;
    return decideMcpAccess({
      readOnlyTool: readOnly && permission !== undefined,
      memberApproved,
      connectorGranted: permission !== undefined && enabled.has(permission),
      tokenGranted: auth.authMethod === 'service_session' ||
        (auth.authMethod === 'mcp_oauth' && permission !== undefined && auth.permissions.includes(permission)),
    });
  };
}

export const glabMcpPolicy = {
  scopesSupported(): string[] {
    return [...MCP_PERMISSION_KEYS];
  },
  filterTools<T extends McpTool>(tools: T[], auth: McpAuthContext): T[] {
    try {
      const allows = toolAuthorizer(currentAdmissionDatabase(), auth);
      return tools.filter(tool => allows(tool.name, tool.annotations.readOnlyHint === true));
    } catch {
      // Unavailable policy data must not expose tool metadata.
      return [];
    }
  },
  async authorizeToolCall(toolName: string, _args: Record<string, unknown>, auth: McpAuthContext): Promise<Decision> {
    try {
      // Only the read-only registration helper owns names in the explicit catalog.
      if (toolAuthorizer(currentAdmissionDatabase(), auth)(toolName, true)) return { allowed: true };
      return { allowed: false, status: 403, error: 'mcp_tool_forbidden' };
    } catch {
      return { allowed: false, status: 503, error: 'mcp_policy_unavailable' };
    }
  },
};
