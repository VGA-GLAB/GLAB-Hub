import type { SqlDb } from '../data.ts';
import { MCP_PERMISSION_KEYS, type McpConnector, type McpPermission } from './mcp-catalog.ts';
import type { McpConnectorSettings } from './mcp-connector-input.ts';

interface ConnectorRow {
  connector_id: string;
  display_name: string;
  is_active: number;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
  permission_key: string | null;
  enabled: number | null;
}

export function listMcpConnectors(db: SqlDb): McpConnector[] {
  const rows = db.prepare(`SELECT c.*, p.permission_key, p.enabled FROM glab_mcp_connectors c
    LEFT JOIN glab_mcp_connector_permissions p USING (connector_id) ORDER BY c.connector_id, p.permission_key`).all() as ConnectorRow[];
  const connectors = new Map<string, McpConnector>();
  const keys = new Map<string, McpPermission>(MCP_PERMISSION_KEYS.map(key => [key, key]));
  for (const row of rows) {
    let connector = connectors.get(row.connector_id);
    if (!connector) {
      connector = {
        connectorId: row.connector_id, displayName: row.display_name, isActive: row.is_active === 1,
        notes: row.notes, updatedBy: row.updated_by, updatedAt: row.updated_at, permissions: {},
      };
      connectors.set(row.connector_id, connector);
    }
    const key = row.permission_key && keys.get(row.permission_key);
    if (key) connector.permissions[key] = row.enabled === 1;
  }
  return [...connectors.values()];
}

export function saveMcpConnector(db: SqlDb, id: string, settings: McpConnectorSettings, actor: string, updatedAt: string): void {
  db.exec('SAVEPOINT glab_mcp_connector_settings');
  try {
    db.prepare(`INSERT INTO glab_mcp_connectors (connector_id, display_name, is_active, notes, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(connector_id) DO UPDATE SET display_name = excluded.display_name,
      is_active = excluded.is_active, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(id, settings.displayName, Number(settings.isActive), settings.notes ?? null, actor, updatedAt);
    const savePermission = db.prepare(`INSERT INTO glab_mcp_connector_permissions
      (connector_id, permission_key, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)`);
    // Replace the complete grant set so removed keys cannot become active after a catalog change.
    db.prepare('DELETE FROM glab_mcp_connector_permissions WHERE connector_id = ?').run(id);
    for (const key of MCP_PERMISSION_KEYS) savePermission.run(id, key, Number(settings.permissions[key] === true), actor, updatedAt);
    db.exec('RELEASE glab_mcp_connector_settings');
  } catch (error) {
    db.exec('ROLLBACK TO glab_mcp_connector_settings');
    db.exec('RELEASE glab_mcp_connector_settings');
    throw error;
  }
}

export function enabledMcpPermissions(db: SqlDb, id: string): Set<string> {
  const rows = db.prepare(`SELECT permission_key FROM glab_mcp_connector_permissions
    JOIN glab_mcp_connectors USING (connector_id) WHERE connector_id = ? AND is_active = 1 AND enabled = 1`)
    .all(id) as Array<{ permission_key: string }>;
  return new Set(rows.map(row => row.permission_key));
}
