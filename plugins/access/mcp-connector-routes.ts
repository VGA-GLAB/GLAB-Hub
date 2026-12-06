import { getIdentity, requireAdmin } from '../../corpus/server/hub/sdk.ts';
import type { Hono, MiddlewareHandler } from '../../corpus/server/hub/sdk.ts';
import type { SqlDb } from '../data.ts';
import { BodyTooLargeError, readBodyWithinLimit } from '../vantan-user/bounded-body.ts';
import { isMcpApproved } from './mcp-admission.ts';
import { MCP_PERMISSION_KEYS } from './mcp-catalog.ts';
import { MCP_CONNECTOR_ID, MCP_SETTINGS_BODY_LIMIT, parseConnectorSettings } from './mcp-connector-input.ts';
import { listMcpConnectors, saveMcpConnector } from './mcp-connector-store.ts';

export function registerMcpConnectorRoutes(router: Hono, db: SqlDb): void {
  const requireApproved: MiddlewareHandler = async (c, next) => {
    if (!isMcpApproved(db, getIdentity(c))) return c.json({ error: 'glab_approval_required' }, 403);
    await next();
  };
  router.get('/mcp-connectors', requireAdmin, requireApproved, c =>
    c.json({ connectors: listMcpConnectors(db), permissionKeys: MCP_PERMISSION_KEYS }));
  router.put('/mcp-connectors/:connectorId', requireAdmin, requireApproved, async c => {
    const id = c.req.param('connectorId');
    if (!MCP_CONNECTOR_ID.test(id)) return c.json({ error: 'invalid_mcp_connector_id' }, 400);
    let input: unknown;
    try {
      const bytes = await readBodyWithinLimit(c.req.raw, MCP_SETTINGS_BODY_LIMIT);
      input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (error) {
      if (error instanceof BodyTooLargeError) return c.json({ error: 'body_too_large' }, 413);
      return c.json({ error: 'invalid_mcp_connector_settings' }, 400);
    }
    const parsed = parseConnectorSettings(input);
    if (!parsed.success) return c.json({ error: 'invalid_mcp_connector_settings' }, 400);
    const actor = getIdentity(c);
    if (!isMcpApproved(db, actor)) return c.json({ error: 'glab_approval_required' }, 403);
    saveMcpConnector(db, id, parsed.data, actor.userId, new Date().toISOString());
    return c.json({ ok: true });
  });
}
