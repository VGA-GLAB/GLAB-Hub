// claude.ai の Consult ページ (招待制) への参加申請。
//
// Consult ページは各自の Claude アカウントで動く claude.ai のページで、招待は
// 運営者が claude.ai の共有画面から「参加者」として行う。 GLAB は Cernere ログイン済みの
// 部員から招待先の Claude アカウントのメールを受け取り、 管理者へ Discord で知らせ、
// 招待した / 見送ったを記録するだけ。 claude.ai 側の共有設定は GLAB から変えない。
// @implements SPEC-GLAB-CONSULT-PAGE-001

import { Hono, getIdentity, requireAdmin } from '../../corpus/server/hub/sdk.ts';
import type { CorpusContext, CorpusModule } from '../../corpus/server/hub/sdk.ts';
import { z } from 'zod';
import { ensureSchema } from '../data.ts';
import { createCernereProjectClient } from '../cernere/create-client.ts';
import { getVantanUserProfile } from '../vantan-user/profile-client.ts';
import {
  decideConsultPageRequest,
  listConsultPageRequests,
  readConsultPageRequest,
  submitConsultPageRequest,
  withdrawConsultPageRequest,
  type ConsultPageRequestRow,
} from './store.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const requestSchema = z.object({
  claudeEmail: z.string().trim().min(3).max(254).regex(EMAIL),
  note: z.string().trim().max(500).default(''),
}).strict();
const decisionSchema = z.object({
  status: z.enum(['invited', 'declined']),
  requestedAt: z.number().int().nonnegative(),
}).strict();

function selfView(row: ConsultPageRequestRow | null): Record<string, unknown> | null {
  if (!row || row.status === 'withdrawn') return null;
  return { claudeEmail: row.claude_email, note: row.note, status: row.status, requestedAt: row.requested_at, decidedAt: row.decided_at };
}

function adminView(row: ConsultPageRequestRow, name: string | null): Record<string, unknown> {
  return { userId: row.user_id, name, claudeEmail: row.claude_email, note: row.note, status: row.status, requestedAt: row.requested_at, decidedAt: row.decided_at };
}

const consultPageModule: CorpusModule = {
  id: 'consult-page', title: 'Consult ページ参加', icon: '🤝',
  setup(ctx: CorpusContext) {
    ensureSchema(ctx.db);
    const client = createCernereProjectClient(ctx);
    const r = new Hono();
    r.use('*', async (c, next) => { c.header('cache-control', 'private, no-store'); await next(); });

    r.get('/request', (c) => c.json({ request: selfView(readConsultPageRequest(ctx.db, getIdentity(c).userId)) }));
    r.put('/request', async (c) => {
      const parsed = requestSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'invalid_request' }, 400);
      const result = submitConsultPageRequest(ctx.db, {
        userId: getIdentity(c).userId, claudeEmail: parsed.data.claudeEmail, note: parsed.data.note, at: Date.now(),
      });
      if (!result.ok) return c.json({ error: result.error }, 429);
      return c.json({ request: selfView(result.row), notified: result.notified });
    });
    r.delete('/request', (c) => {
      const changed = withdrawConsultPageRequest(ctx.db, getIdentity(c).userId);
      return changed ? c.json({ ok: true }) : c.json({ error: 'not_pending' }, 409);
    });

    r.use('/requests', requireAdmin);
    r.use('/requests/*', requireAdmin);
    r.get('/requests', async (c) => {
      const requests = await Promise.all(listConsultPageRequests(ctx.db).map(async (row) => {
        try { return adminView(row, (await getVantanUserProfile(client, row.user_id)).name ?? null); }
        catch { return adminView(row, null); /* Cr unavailable: keep the stable subject for review. */ }
      }));
      return c.json({ requests });
    });
    r.put('/requests/:userId', async (c) => {
      const parsed = decisionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'invalid_decision' }, 400);
      const changed = decideConsultPageRequest(ctx.db, {
        userId: c.req.param('userId'), status: parsed.data.status, requestedAt: parsed.data.requestedAt,
        actor: getIdentity(c).userId, at: Date.now(),
      });
      return changed ? c.json({ ok: true }) : c.json({ error: 'request_changed_reload' }, 409);
    });

    ctx.registerRoute(r);
    ctx.registerPanel({ title: 'Consult ページ参加', icon: '🤝' });
  },
};

export default consultPageModule;
