import type { AuthIdentity, CapabilitySchema, CorpusContext } from '../../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../data.ts';
import { isMcpApproved } from './mcp-admission.ts';
import { isMcpToolName } from './mcp-catalog.ts';

export interface McpReader {
  id: string;
  title: string;
  description: string;
  inputSchema?: CapabilitySchema;
  read(db: SqlDb, identity: AuthIdentity, input: Record<string, unknown>): Promise<unknown> | unknown;
}

export function registerReadOnlyCapability(ctx: CorpusContext, reader: McpReader): void {
  if (!isMcpToolName(`${ctx.moduleId}__${reader.id}`)) throw new Error('mcp_tool_not_cataloged');
  const inputSchema: CapabilitySchema = { ...reader.inputSchema, type: 'object', additionalProperties: false };
  ctx.registerCapability({
    id: reader.id,
    title: reader.title,
    description: reader.description,
    inputSchema,
    readOnly: true,
    async invoke(input, { db, identity }) {
      if (!isMcpApproved(db, identity)) throw new Error('glab_approval_required');
      if (Object.keys(input).some(key => !Object.hasOwn(inputSchema.properties ?? {}, key)) ||
          inputSchema.required?.some(key => !Object.hasOwn(input, key))) throw new Error('invalid_tool_arguments');
      let result: unknown;
      try {
        result = await reader.read(db, identity, input);
      } catch {
        // Store and upstream errors may contain private data or request details.
        throw new Error('mcp_read_unavailable');
      }
      if (!isMcpApproved(db, identity)) throw new Error('glab_approval_required');
      return result;
    },
  });
}
