import { z } from 'zod';
import { MCP_PERMISSION_KEYS } from './mcp-catalog.ts';
import { contract } from '#glab-contract-runtime'; /* augur-inject:import:22aaa552 */
import augurContract_4a07c8fc from '../../contracts/mcp-connector-input.contract.ts'; /* augur-inject:contract-predicate:1a14b342 */

export const MCP_SETTINGS_BODY_LIMIT = 16 * 1024;
export const MCP_CONNECTOR_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

const settings = z.object({
  displayName: z.string().trim().min(1).max(120),
  isActive: z.boolean(),
  notes: z.string().trim().max(1_000).nullable().optional(),
  permissions: z.partialRecord(z.enum(MCP_PERMISSION_KEYS), z.boolean()),
}).strict();

export type McpConnectorSettings = z.infer<typeof settings>;

export function parseConnectorSettings(input: unknown): ReturnType<typeof settings.safeParse> {
  return settings.safeParse(input);
}
// @ts-expect-error augur-inject
parseConnectorSettings = contract(parseConnectorSettings, { ...augurContract_4a07c8fc, contractId: 'C-22', mode: 'observe', sample: 1, where: 'plugins/access/mcp-connector-input.ts:16', rule: 'contract-wrap', id: '4a07c8fc' }); /* augur-inject:contract-wrap:4a07c8fc */
