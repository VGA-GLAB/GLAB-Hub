import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../corpus/server/db.ts';
import { ensureSchema } from '../plugins/data.ts';
import {
  claimConsultPageNotice,
  consultPageRequestsPendingNotice,
  decideConsultPageRequest,
  listConsultPageRequests,
  markConsultPageNoticeSent,
  readConsultPageRequest,
  RESUBMIT_WINDOW_MS,
  submitConsultPageRequest,
  withdrawConsultPageRequest,
} from '../plugins/consult-page/store.ts';

function withDb(fn: (db: ReturnType<typeof openDb>) => void): void {
  const db = openDb(':memory:');
  try { ensureSchema(db); fn(db); } finally { db.close(); }
}

test('a pending edit does not re-notify; a later resubmission becomes a new pending request', () => withDb(db => {
  const first = submitConsultPageRequest(db, { userId: 'u1', claudeEmail: 'a@example.com', note: '', at: 1_000 });
  assert.ok(first.ok); assert.equal(first.notified, true);
  assert.deepEqual(consultPageRequestsPendingNotice(db).map(row => row.user_id), ['u1']);
  assert.equal(claimConsultPageNotice(db, 'u1'), true);
  assert.equal(claimConsultPageNotice(db, 'u1'), false);
  markConsultPageNoticeSent(db, 'u1', 'm1');
  const edit = submitConsultPageRequest(db, { userId: 'u1', claudeEmail: 'b@example.com', note: '就活', at: 2_000 });
  assert.ok(edit.ok); assert.equal(edit.notified, false);
  assert.equal(readConsultPageRequest(db, 'u1')?.notification_state, 'sent');
  assert.equal(readConsultPageRequest(db, 'u1')?.claude_email, 'b@example.com');
  assert.equal(decideConsultPageRequest(db, { userId: 'u1', status: 'declined', requestedAt: 1_000, actor: 'admin', at: 3_000 }), true);
  assert.deepEqual(submitConsultPageRequest(db, { userId: 'u1', claudeEmail: 'b@example.com', note: '', at: 1_000 + RESUBMIT_WINDOW_MS - 1 }), { ok: false, error: 'rate_limited' });
  const again = submitConsultPageRequest(db, { userId: 'u1', claudeEmail: 'c@example.com', note: '', at: 1_000 + RESUBMIT_WINDOW_MS });
  assert.ok(again.ok); assert.equal(again.notified, true);
  const row = readConsultPageRequest(db, 'u1');
  assert.equal(row?.status, 'pending'); assert.equal(row?.notification_state, 'pending'); assert.equal(row?.decided_by, null);
}));

test('decisions compare the request version and never decide a withdrawn request', () => withDb(db => {
  submitConsultPageRequest(db, { userId: 'u2', claudeEmail: 'a@example.com', note: '', at: 5_000 });
  assert.equal(decideConsultPageRequest(db, { userId: 'u2', status: 'invited', requestedAt: 4_999, actor: 'admin', at: 6_000 }), false);
  assert.equal(decideConsultPageRequest(db, { userId: 'u2', status: 'invited', requestedAt: 5_000, actor: 'admin', at: 6_000 }), true);
  assert.equal(readConsultPageRequest(db, 'u2')?.decided_by, 'admin');
  assert.equal(withdrawConsultPageRequest(db, 'u2'), false);
  submitConsultPageRequest(db, { userId: 'u3', claudeEmail: 'z@example.com', note: '', at: 7_000 });
  assert.equal(withdrawConsultPageRequest(db, 'u3'), true);
  assert.equal(readConsultPageRequest(db, 'u3')?.notification_state, 'skipped');
  assert.equal(claimConsultPageNotice(db, 'u3'), false);
  assert.equal(decideConsultPageRequest(db, { userId: 'u3', status: 'invited', requestedAt: 7_000, actor: 'admin', at: 8_000 }), false);
  assert.deepEqual(listConsultPageRequests(db).map(row => row.user_id), ['u2']);
}));
