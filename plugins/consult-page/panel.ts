// Consult ページ参加申請のパネル。 本人の申請欄と、 管理者だけに見える申請一覧。
// @implements SPEC-GLAB-CONSULT-PAGE-001
import { el, ensureStyles, fmtDateTime, requireVantanUserRegistration, section, type PanelContext } from '../panel-kit.ts';

interface SelfRequest { claudeEmail: string; note: string; status: Status; requestedAt: number; decidedAt: number | null; }
interface AdminRequest extends SelfRequest { userId: string; name: string | null; }
type Status = 'pending' | 'invited' | 'declined';

const STATUS_LABEL: Record<Status, string> = { pending: '招待待ち', invited: '招待済み', declined: '見送り' };
const json = { 'content-type': 'application/json' };

export async function mount(container: HTMLElement, ctx: PanelContext): Promise<void> {
  ensureStyles();
  if (!await requireVantanUserRegistration(container, ctx)) return;
  const render = async (): Promise<void> => {
    container.replaceChildren(el('h2', undefined, '🤝 Consult ページ参加'));
    container.appendChild(el('p', 'gl-muted',
      'Consult と遊びの相談のページは、開いた人自身の Claude アカウントで動く招待制のページです。'
      + '参加したい人は、招待を受け取る Claude アカウントのメールアドレスを送ってください。運営者が確認して招待します。'));
    await renderSelf(container, ctx, render);
    await renderAdmin(container, ctx, render);
  };
  await render();
}

async function renderSelf(container: HTMLElement, ctx: PanelContext, rerender: () => Promise<void>): Promise<void> {
  const sec = section('参加申請');
  const response = await ctx.api('/request');
  if (!response.ok) { sec.body.appendChild(el('p', 'error', '申請の状態を読めませんでした。')); container.appendChild(sec.wrap); return; }
  const current = (await response.json() as { request: SelfRequest | null }).request;
  if (current) {
    sec.body.appendChild(el('p', undefined, `状態: ${STATUS_LABEL[current.status]}（${fmtDateTime(current.requestedAt)} に申請）`));
    if (current.status === 'invited') sec.body.appendChild(el('p', 'gl-muted', 'Claude から届く招待メールのリンクから開いてください。'));
  }
  const email = el('input', 'gl-input') as HTMLInputElement;
  email.type = 'email'; email.placeholder = 'Claude アカウントのメールアドレス'; email.value = current?.claudeEmail ?? '';
  const note = el('textarea', 'gl-textarea') as HTMLTextAreaElement;
  note.placeholder = 'ひとこと（任意。使いたい相談の種類など）'; note.maxLength = 500; note.value = current?.note ?? '';
  const submit = el('button', 'gl-btn', current?.status === 'pending' ? '申請を直す' : current ? 'もう一度申請する' : '参加を申請する');
  const message = el('p', 'gl-muted');
  submit.onclick = async () => {
    submit.disabled = true;
    const result = await ctx.api('/request', { method: 'PUT', headers: json, body: JSON.stringify({ claudeEmail: email.value.trim(), note: note.value.trim() }) });
    if (result.ok) { await rerender(); return; }
    submit.disabled = false;
    message.textContent = result.status === 400 ? 'メールアドレスの形を確かめてください。'
      : result.status === 429 ? '少し待ってからもう一度申請してください。' : '申請できませんでした。';
  };
  sec.body.append(email, note, submit);
  if (current?.status === 'pending') {
    const withdraw = el('button', 'gl-btn', '申請を取り下げる');
    withdraw.onclick = async () => {
      withdraw.disabled = true;
      const result = await ctx.api('/request', { method: 'DELETE' });
      if (result.ok) await rerender(); else { withdraw.disabled = false; message.textContent = '取り下げられませんでした。'; }
    };
    sec.body.appendChild(withdraw);
  }
  sec.body.append(message, el('p', 'gl-muted',
    '送ったメールアドレスとひとことは、GLAB の管理者だけが見ます。管理者には Discord で申請があったことだけが届き、'
    + 'メールアドレスは Discord に書かれません。'));
  container.appendChild(sec.wrap);
}

async function renderAdmin(container: HTMLElement, ctx: PanelContext, rerender: () => Promise<void>): Promise<void> {
  const response = await ctx.api('/requests');
  if (!response.ok) return; // 管理者以外には一覧を出さない。
  const sec = section('申請一覧（管理者）');
  sec.body.appendChild(el('p', 'gl-muted',
    'claude.ai の Consult ページの共有画面で、このメールアドレスを「参加者」として招待してから「招待した」を押してください。'));
  const requests = (await response.json() as { requests: AdminRequest[] }).requests;
  if (!requests.length) sec.body.appendChild(el('p', 'gl-muted', '申請はまだありません。'));
  for (const row of requests) {
    const card = el('article', 'gl-card');
    card.append(
      el('strong', undefined, row.name || row.userId),
      el('p', undefined, `${row.claudeEmail}　${STATUS_LABEL[row.status]}　${fmtDateTime(row.requestedAt)}`),
    );
    if (row.note) card.appendChild(el('p', 'gl-muted', row.note));
    for (const [status, label] of [['invited', '招待した'], ['declined', '見送る']] as const) {
      const button = el('button', 'gl-btn', label);
      button.disabled = row.status === status;
      button.onclick = async () => {
        button.disabled = true;
        const result = await ctx.api(`/requests/${encodeURIComponent(row.userId)}`, {
          method: 'PUT', headers: json, body: JSON.stringify({ status, requestedAt: row.requestedAt }),
        });
        if (result.ok) { await rerender(); return; }
        button.disabled = false;
        card.appendChild(el('p', 'error', result.status === 409 ? '申請が変わりました。読み込み直してください。' : '記録できませんでした。'));
      };
      card.appendChild(button);
    }
    sec.body.appendChild(card);
  }
  container.appendChild(sec.wrap);
}
