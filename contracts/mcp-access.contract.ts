import type { McpAccessRequirements } from '../plugins/access/mcp-policy.ts';

export default {
  post(result: boolean, input: McpAccessRequirements): true | string {
    const failed = Object.values(input).filter(value => value !== true);
    return (result === (failed.length === 0)) || 'A missing authorization requirement must deny the tool';
  },
};
