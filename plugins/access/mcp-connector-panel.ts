import { el, type PanelContext } from '../panel-kit.ts';
import type { McpConnector, McpPermission } from './mcp-catalog.ts';

const permissionLabels: Record<McpPermission, string> = {
  'mcp:dashboard:read': 'ダッシュボード概要',
  'mcp:events:read': 'イベント',
  'mcp:attendance:read': '自分の出席履歴',
  'mcp:projects:read': 'プロジェクト',
  'mcp:forum:read': 'フォーラム',
  'mcp:consult:read': '相談',
  'mcp:quests:read': 'クエスト',
  'mcp:profile:read': '自分のプロフィール',
};

function label(text: string, input: HTMLElement): HTMLLabelElement {
  const element = el('label');
  element.append(text, ' ', input);
  return element;
}

function connectorForm(ctx: PanelContext, keys: McpPermission[], reload: () => Promise<void>, row?: McpConnector): HTMLElement {
  const form = el('form', 'gl-card');
  const id = el('input');
  id.value = row?.connectorId ?? '';
  id.required = true;
  id.readOnly = Boolean(row);
  id.maxLength = 128;
  id.pattern = '[a-zA-Z0-9][a-zA-Z0-9._\\-]{0,127}';
  const name = el('input');
  name.value = row?.displayName ?? '';
  name.required = true;
  name.maxLength = 120;
  const notes = el('textarea');
  notes.value = row?.notes ?? '';
  notes.maxLength = 1_000;
  const active = el('input');
  active.type = 'checkbox';
  active.checked = row?.isActive ?? false;
  const permissions = el('fieldset');
  permissions.append(el('legend', undefined, '読み取り権限'));
  const checks = keys.map(key => {
    const input = el('input');
    input.type = 'checkbox';
    input.checked = row?.permissions[key] === true;
    const option = el('div');
    option.append(label(permissionLabels[key] ?? key, input));
    permissions.append(option);
    return [key, input] as const;
  });
  const save = el('button', 'gl-btn', '保存');
  save.type = 'submit';
  const status = el('p');
  status.setAttribute('role', 'status');
  form.append(el('h3', undefined, row?.displayName ?? 'コネクタを追加'),
    label('コネクタ ID', id), label('表示名', name), label('備考', notes), label('有効', active), permissions, save, status);
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    status.textContent = '';
    try {
      const response = await ctx.api(`/mcp-connectors/${encodeURIComponent(id.value)}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
          displayName: name.value, notes: notes.value || null, isActive: active.checked,
          permissions: Object.fromEntries(checks.map(([key, input]) => [key, input.checked])),
        }),
      });
      if (!response.ok) {
        status.textContent = '保存できませんでした。権限と入力内容を確認してください。';
        return;
      }
      await reload();
    } catch {
      status.textContent = '保存結果を確認できません。画面を再読み込みしてください。';
    } finally { save.disabled = false; }
  };
  return form;
}

export async function mountMcpConnectorPanel(section: HTMLElement, ctx: PanelContext): Promise<void> {
  const response = await ctx.api('/mcp-connectors');
  const heading = el('h2', undefined, 'MCP コネクタの権限');
  if (!response.ok) {
    section.replaceChildren(heading, el('p', undefined, 'MCP コネクタの設定を取得できませんでした。承認状態を確認してください。'));
    return;
  }
  const { connectors, permissionKeys } = await response.json() as { connectors: McpConnector[]; permissionKeys: McpPermission[] };
  const reload = () => mountMcpConnectorPanel(section, ctx);
  section.replaceChildren(heading, ...connectors.map(row => connectorForm(ctx, permissionKeys, reload, row)),
    connectorForm(ctx, permissionKeys, reload));
}
