import type { McpAuthContext, McpTool } from '../corpus/server/hub/sdk.ts';
import { isMcpToolName, MCP_TOOL_PERMISSIONS } from '../plugins/access/mcp-catalog.ts';

export default {
  post(result: McpTool[], tools: McpTool[], auth: McpAuthContext): true | string {
    return result.every(tool => tools.includes(tool) && tool.annotations.readOnlyHint &&
      isMcpToolName(tool.name) && (auth.authMethod !== 'mcp_oauth' ||
        auth.permissions.includes(MCP_TOOL_PERMISSIONS[tool.name]))) || 'MCP exposed a tool outside the caller permissions';
  },
};
