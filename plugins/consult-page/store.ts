// consult-page モジュールのデータ層。
//
// claude.ai の Consult ページ (招待制) への参加申請を 1 人 1 行で持つ。
// glab_consult_page_request に触る SQL はここだけに置く。 テーブル定義は
// CLAUDE.md のとおり plugins/data.ts に集約したまま。
// @implements SPEC-GLAB-CONSULT-PAGE-001

import type { SqlDb } from '../data.ts';

export type ConsultPageRequestStatus = 'pending' | 'invited' | 'declined' | 'withdrawn';

export interface ConsultPageRequestRow {
  user_id: string;
  claude_email: string;
  note: string;
  status: ConsultPageRequestStatus;
  requested_at: number;
  decided_at: number | null;
  decided_by: string | null;
  notification_state: 'pending' | 'sending' | 'sent' | 'skipped';
  notification_id: string | null;
}

/** 同じ人が申請し直せるまでの間隔。 管理者への通知が連続しないようにする。 */
export const RESUBMIT_WINDOW_MS = 60_000;

export function readConsultPageRequest(db: SqlDb, userId: string): ConsultPageRequestRow | null {
  return (db.prepare('SELECT * FROM glab_consult_page_request WHERE user_id = ?').get(userId) as ConsultPageRequestRow | undefined) ?? null;
}

export type SubmitResult = { ok: true; row: ConsultPageRequestRow; notified: boolean } | { ok: false; error: 'rate_limited' };

/**
 * 申請を作る / 直す。 承認待ちのあいだの修正は通知し直さない。
 * 招待済み・見送り・取り下げ済みからの申請し直しは新しい申請として承認待ちに戻し、通知する
 * (宛先を変えたなら招待もし直しになるため)。
 */
export function submitConsultPageRequest(db: SqlDb, input: { userId: string; claudeEmail: string; note: string; at: number }): SubmitResult {
  const current = readConsultPageRequest(db, input.userId);
  if (!current) {
    db.prepare(`INSERT INTO glab_consult_page_request (user_id, claude_email, note, status, requested_at, notification_state)
      VALUES (?, ?, ?, 'pending', ?, 'pending')`).run(input.userId, input.claudeEmail, input.note, input.at);
    return { ok: true, row: readConsultPageRequest(db, input.userId) as ConsultPageRequestRow, notified: true };
  }
  if (current.status === 'pending') {
    db.prepare(`UPDATE glab_consult_page_request SET claude_email = ?, note = ? WHERE user_id = ? AND status = 'pending'`)
      .run(input.claudeEmail, input.note, input.userId);
    return { ok: true, row: readConsultPageRequest(db, input.userId) as ConsultPageRequestRow, notified: false };
  }
  if (input.at - current.requested_at < RESUBMIT_WINDOW_MS) return { ok: false, error: 'rate_limited' };
  db.prepare(`UPDATE glab_consult_page_request SET claude_email = ?, note = ?, status = 'pending', requested_at = ?,
    decided_at = NULL, decided_by = NULL, notification_state = 'pending', notification_id = NULL WHERE user_id = ?`)
    .run(input.claudeEmail, input.note, input.at, input.userId);
  return { ok: true, row: readConsultPageRequest(db, input.userId) as ConsultPageRequestRow, notified: true };
}

/** 承認待ちだけ取り下げられる。 まだ通知していなければ通知もしない。 */
export function withdrawConsultPageRequest(db: SqlDb, userId: string): boolean {
  return db.prepare(`UPDATE glab_consult_page_request SET status = 'withdrawn',
    notification_state = CASE notification_state WHEN 'pending' THEN 'skipped' ELSE notification_state END
    WHERE user_id = ? AND status = 'pending'`).run(userId).changes > 0;
}

/** 承認待ちを先に、 新しい順。 */
export function listConsultPageRequests(db: SqlDb): ConsultPageRequestRow[] {
  return db.prepare(`SELECT * FROM glab_consult_page_request WHERE status != 'withdrawn'
    ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, requested_at DESC`).all() as ConsultPageRequestRow[];
}

/**
 * 管理者の記録。 requested_at を版として照合し、 見ていたのと違う申請 (申請し直し後) を
 * 決めてしまわない。 取り下げ済みは決められない。
 */
export function decideConsultPageRequest(db: SqlDb, input: {
  userId: string; status: 'invited' | 'declined'; requestedAt: number; actor: string; at: number;
}): boolean {
  return db.prepare(`UPDATE glab_consult_page_request SET status = ?, decided_at = ?, decided_by = ?
    WHERE user_id = ? AND requested_at = ? AND status IN ('pending', 'invited', 'declined')`)
    .run(input.status, input.at, input.actor, input.userId, input.requestedAt).changes > 0;
}

/** bot 用。 通知前の承認待ちを古い順に。 */
export function consultPageRequestsPendingNotice(db: SqlDb, limit = 10): Array<{ user_id: string }> {
  return db.prepare(`SELECT user_id FROM glab_consult_page_request
    WHERE notification_state = 'pending' AND status = 'pending' ORDER BY requested_at LIMIT ?`).all(limit) as Array<{ user_id: string }>;
}

/** 送信前に sending を確保する。 送れたか不明なものは自動で再送しない。 */
export function claimConsultPageNotice(db: SqlDb, userId: string): boolean {
  return db.prepare(`UPDATE glab_consult_page_request SET notification_state = 'sending'
    WHERE user_id = ? AND notification_state = 'pending' AND status = 'pending'`).run(userId).changes === 1;
}

export function markConsultPageNoticeSent(db: SqlDb, userId: string, messageId: string): void {
  db.prepare(`UPDATE glab_consult_page_request SET notification_state = 'sent', notification_id = ?
    WHERE user_id = ? AND notification_state = 'sending'`).run(messageId, userId);
}
