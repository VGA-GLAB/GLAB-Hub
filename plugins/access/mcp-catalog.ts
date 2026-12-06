export const MCP_TOOL_PERMISSIONS = {
  dashboard__summary: 'mcp:dashboard:read',
  events__list: 'mcp:events:read',
  attendance__own_history: 'mcp:attendance:read',
  projects__list: 'mcp:projects:read',
  projects__detail: 'mcp:projects:read',
  forum__threads_list: 'mcp:forum:read',
  consult__list: 'mcp:consult:read',
  quests__published_list: 'mcp:quests:read',
  quests__own_list: 'mcp:quests:read',
  profile__self: 'mcp:profile:read',
} as const;

export type McpToolName = keyof typeof MCP_TOOL_PERMISSIONS;
export type McpPermission = typeof MCP_TOOL_PERMISSIONS[McpToolName];
export const MCP_PERMISSION_KEYS = [...new Set(Object.values(MCP_TOOL_PERMISSIONS))];

export interface McpConnector {
  connectorId: string;
  displayName: string;
  isActive: boolean;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: string;
  permissions: Partial<Record<McpPermission, boolean>>;
}

export function isMcpToolName(name: string): name is McpToolName {
  return Object.prototype.hasOwnProperty.call(MCP_TOOL_PERMISSIONS, name);
}
