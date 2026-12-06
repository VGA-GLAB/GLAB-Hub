import { MCP_PERMISSION_KEYS } from '../plugins/access/mcp-catalog.ts';
import type { parseConnectorSettings } from '../plugins/access/mcp-connector-input.ts';

export default {
  post(result: ReturnType<typeof parseConnectorSettings>, input: unknown): true | string {
    if (input && typeof input === 'object' && 'permissions' in input && input.permissions && typeof input.permissions === 'object') {
      const known = new Set<string>(MCP_PERMISSION_KEYS);
      if (Object.keys(input.permissions).some(key => !known.has(key))) {
        return !result.success || 'An unknown permission must reject the entire update';
      }
    }
    return true;
  },
};
