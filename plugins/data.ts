// GLAB 共有データ層 — ユーザ参照 / 出席状況 / イベント / 就活情報。
//
// このファイルは Web hub プラグイン (plugins/vantan-user, attendance, events, jobs。 Corpus の
// `ctx.db` を使う) と Discord Bot (bot/。 better-sqlite3 を直接開く) の *両方* から
// import される。 両者は同じ SQLite ファイル (`data/corpus.db`、 WAL) を共有するため、
// スキーマとクエリをここに一元化して齟齬を防ぐ (DESIGN.md §4)。
//
// import 結合を避けるため、 DB は構造的な最小インターフェース (SqlDb) で受ける。
// Corpus の CorpusDb も better-sqlite3 の Database もこれを満たす。

import { randomUUID } from 'node:crypto';
import { ensureJobOwnerSchema } from './jobs/owner-schema.ts';

/** prepared statement の最小形。 */
export interface SqlStatement {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { lastInsertRowid: number | bigint; changes: number | bigint };
}

/** better-sqlite3 / CorpusDb が満たす最小 DB インターフェース。 */
export interface SqlDb {
  prepare(sql: string): SqlStatement;
  exec(sql: string): unknown;
  close?(): void;
}

export interface EventAttendanceApproval {
  event_id: number; occurrence_start: number; user_id: string; requested_at: number;
  approved_by: string | null; approved_at: number | null;
}

export function requestEventAttendance(db: SqlDb, eventId: number, startsAt: number, userId: string, now: number): void {
  db.prepare(`INSERT INTO glab_event_attendance_approval (event_id, occurrence_start, user_id, requested_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(event_id, occurrence_start, user_id) DO NOTHING`).run(eventId, startsAt, userId, now);
}

export function eventAttendanceApprovals(db: SqlDb, eventId: number, startsAt: number): EventAttendanceApproval[] {
  return db.prepare('SELECT * FROM glab_event_attendance_approval WHERE event_id = ? AND occurrence_start = ? ORDER BY requested_at')
    .all(eventId, startsAt) as EventAttendanceApproval[];
}

export function approveEventAttendance(db: SqlDb, eventId: number, startsAt: number, userId: string, organizer: string, now: number): boolean {
  return Number(db.prepare(`UPDATE glab_event_attendance_approval SET approved_by = ?, approved_at = ?
    WHERE event_id = ? AND occurrence_start = ? AND user_id = ? AND approved_at IS NULL`)
    .run(organizer, now, eventId, startsAt, userId).changes) > 0;
}

export const GLAB_SCHEMA = `
CREATE TABLE IF NOT EXISTS glab_software_library (
  id TEXT PRIMARY KEY,
  metadata TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS glab_work_binary (
  project_id TEXT PRIMARY KEY REFERENCES glab_project(id),
  name TEXT NOT NULL,
  content BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS glab_work_showcase (
  project_id TEXT PRIMARY KEY REFERENCES glab_project(id),
  introduction TEXT NOT NULL DEFAULT '',
  graduation_year INTEGER,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1))
);
CREATE TABLE IF NOT EXISTS glab_work_profile (
  project_id TEXT NOT NULL REFERENCES glab_project(id),
  user_id TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE TABLE IF NOT EXISTS glab_quest (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  contact TEXT NOT NULL,
  project_id TEXT,
  category TEXT NOT NULL CHECK(category IN ('team','urgent','personal')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending','published','withdrawn')),
  revision INTEGER NOT NULL DEFAULT 0,
  approved_by TEXT,
  approved_role TEXT,
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS glab_quest_owner ON glab_quest(owner_id, updated_at);
CREATE INDEX IF NOT EXISTS glab_quest_publication ON glab_quest(status, updated_at);
CREATE TABLE IF NOT EXISTS glab_admission_sync (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  cursor TEXT,
  enabled_at INTEGER NOT NULL
);
INSERT INTO glab_admission_sync(id, enabled_at) VALUES (1, CAST(strftime('%s','now') AS INTEGER) * 1000) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS glab_admission (
  user_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  requested_at INTEGER NOT NULL,
  decided_by TEXT,
  decided_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 0,
  notification_state TEXT NOT NULL DEFAULT 'pending' CHECK(notification_state IN ('pending','sending','sent')),
  notification_id TEXT
);
CREATE TABLE IF NOT EXISTS glab_mcp_connectors (
  connector_id TEXT PRIMARY KEY NOT NULL,
  display_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  notes TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS glab_mcp_connector_permissions (
  connector_id TEXT NOT NULL REFERENCES glab_mcp_connectors(connector_id),
  permission_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (connector_id, permission_key)
);
CREATE TABLE IF NOT EXISTS glab_event_attendance_approval (
  event_id INTEGER NOT NULL,
  occurrence_start INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  approved_by TEXT,
  approved_at INTEGER,
  PRIMARY KEY(event_id, occurrence_start, user_id)
);
CREATE TABLE IF NOT EXISTS glab_budget_item (
  id TEXT PRIMARY KEY,
  fiscal_year INTEGER NOT NULL,
  label TEXT NOT NULL,
  allocated_yen INTEGER NOT NULL CHECK (allocated_yen >= 0),
  spent_yen INTEGER NOT NULL CHECK (spent_yen >= 0),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS glab_user (
  user_id             TEXT PRIMARY KEY,
  attendance_status   TEXT NOT NULL DEFAULT 'unknown'
    CHECK (attendance_status IN ('unknown', 'present', 'absent', 'late', 'excused')),
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  updated_by          TEXT,
  attendance_event_id INTEGER,
  attendance_checked_in_at INTEGER
);
CREATE INDEX IF NOT EXISTS glab_user_attendance_status
  ON glab_user(attendance_status, updated_at);

CREATE TABLE IF NOT EXISTS glab_attendance (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  date          TEXT NOT NULL,
  facility_id   TEXT NOT NULL,
  checked_in_at INTEGER NOT NULL,
  source        TEXT NOT NULL CHECK (source IN
                  ('passkey', 'manual', 'face', 'face_passive', 'staff_override', 'session', 'password', 'gps')),
  assurance     TEXT,
  event_id      INTEGER,
  detail        TEXT,
  UNIQUE(user_id, date, facility_id)
);
CREATE INDEX IF NOT EXISTS glab_attendance_date ON glab_attendance(date);
CREATE INDEX IF NOT EXISTS glab_attendance_user ON glab_attendance(user_id);

CREATE TABLE IF NOT EXISTS glab_event_absence (
  event_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reported_at INTEGER NOT NULL,
  PRIMARY KEY(event_id, user_id)
);

CREATE TABLE IF NOT EXISTS glab_gateway (
  lan_id         TEXT PRIMARY KEY,
  facility_id    TEXT NOT NULL,
  public_key_pem TEXT NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS glab_attendance_nonce (
  nonce   TEXT PRIMARY KEY,
  used_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS glab_attendance_nonce_used_at ON glab_attendance_nonce(used_at);

-- GPS チェックインの写真 (spec/feature/gps-photo-checkin.md)。 Aedilis が 200 を返した
-- 写真だけを保存する。 本体は CORPUS_DATA/gps-photos/<sha256> のファイルで、 ここは
-- attendanceId (Aedilis) への紐付けと利用者・撮影時刻・SHA-256 だけを持つ。
CREATE TABLE IF NOT EXISTS glab_gps_photo (
  attendance_id TEXT PRIMARY KEY,
  ledger_id     TEXT,
  user_id       TEXT NOT NULL,
  captured_at   INTEGER NOT NULL,
  sha256        TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  byte_size     INTEGER NOT NULL,
  stored_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS glab_gps_photo_ledger ON glab_gps_photo(ledger_id);

CREATE TABLE IF NOT EXISTS glab_job (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  company       TEXT NOT NULL,
  position      TEXT,
  category      TEXT,
  url           TEXT,
  body          TEXT,
  deadline_at   INTEGER,
  status        TEXT NOT NULL DEFAULT 'open',
  posted_by     TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  deadline_notified_at INTEGER
);
CREATE INDEX IF NOT EXISTS glab_job_status ON glab_job(status, deadline_at);

CREATE TABLE IF NOT EXISTS glab_project (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  status      TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'closed')),
  repo_url    TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS glab_project_status ON glab_project(status, created_at);

-- project_member は Cernere user_id の参照のみを持つ (氏名等の個人属性は複製しない。
-- Cernere vantan_user が単一情報源。 表示名は corpus/server/db.ts の display-name
-- キャッシュを別途引く)。 Actio 側 tasks.project_id はこの id を不透明参照するだけで、
-- 逆方向 (このテーブルから Actio へ) のリンク列は持たない (最終裁定、pm-task-source.md)。
CREATE TABLE IF NOT EXISTS glab_project_member (
  project_id  TEXT NOT NULL REFERENCES glab_project(id),
  user_id     TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'member'
    CHECK (role IN ('producer', 'member')),
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS glab_project_member_user ON glab_project_member(user_id);

CREATE TABLE IF NOT EXISTS glab_tech_link (
  id          TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  title       TEXT NOT NULL,
  summary     TEXT,
  memo        TEXT,
  posted_by   TEXT NOT NULL,
  source      TEXT NOT NULL CHECK(source IN ('web', 'memoria')),
  source_ref  TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
-- 一覧は 「未削除を新着順」 が唯一のホットパスなので複合索引で受ける。
CREATE INDEX IF NOT EXISTS glab_tech_link_live ON glab_tech_link(deleted_at, created_at);
CREATE INDEX IF NOT EXISTS glab_tech_link_source_ref ON glab_tech_link(source, source_ref);

CREATE TABLE IF NOT EXISTS glab_tech_link_tag (
  link_id TEXT NOT NULL REFERENCES glab_tech_link(id),
  tag     TEXT NOT NULL,
  UNIQUE(link_id, tag)
);
CREATE INDEX IF NOT EXISTS glab_tech_link_tag_tag ON glab_tech_link_tag(tag);

CREATE TABLE IF NOT EXISTS glab_tech_link_comment (
  id         TEXT PRIMARY KEY,
  link_id    TEXT NOT NULL REFERENCES glab_tech_link(id),
  user_id    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS glab_tech_link_comment_link ON glab_tech_link_comment(link_id);

-- 部員名簿 (管理者のみ閲覧)。 PII の正本は Cernere vantan_user — GLAB が氏名を持つのは
-- 「Cernere 未登録の部員」の間だけで、 user_id をリンクした時点で display_name を NULL 化し
-- 以後の氏名・学科は Cernere から表示時に引く (正本の二重化を作らない)。
-- discord_user_id / discord_handle は bot 連携の機能データとして保持し続ける。
CREATE TABLE IF NOT EXISTS glab_member (
  id              TEXT PRIMARY KEY,
  user_id         TEXT UNIQUE,
  display_name    TEXT,
  discord_user_id TEXT UNIQUE,
  discord_handle  TEXT,
  status          TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'invited', 'alumni', 'suspended')),
  club_role       TEXT,
  joined_at       INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  updated_by      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS glab_member_status ON glab_member(status, updated_at);
`;

const ATTENDANCE_STATUSES = [
  'unknown',
  'present',
  'absent',
  'late',
  'excused',
] as const;

type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface GlabUserRow {
  user_id: string;
  attendance_status: AttendanceStatus;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
  attendance_event_id: number | null;
  attendance_checked_in_at: number | null;
}

/**
 * 出席が成立した経路。 Ostiarius の attestation `method` をそのまま台帳へ書く。
 * 'manual' は職員の手入力、 'passkey' は method を持たない旧 attestation の既定。
 */
export type AttendanceSource =
  | 'passkey' | 'manual' | 'face' | 'face_passive' | 'staff_override' | 'session' | 'password' | 'gps';

export interface AttendanceRow {
  id: string;
  user_id: string;
  date: string;
  facility_id: string;
  checked_in_at: number;
  source: AttendanceSource;
  assurance: string | null;
  event_id: number | null;
  detail: string | null;
}

interface GatewayRow {
  lan_id: string;
  facility_id: string;
  public_key_pem: string;
  updated_at: number;
}

export interface JobRow {
  id: number;
  company: string;
  position: string | null;
  category: string | null;
  url: string | null;
  body: string | null;
  deadline_at: number | null;
  status: string;
  posted_by: string;
  owner_user_id: string | null;
  owner_revision: number;
  created_at: number;
  deadline_notified_at: number | null;
}

/** Voluptas から受け取り、Discord へ未投稿のコミュニティ感想。 */
export interface ReviewRelayRow {
  reviewId: string;
  projectId: string | null;
  gameTitle: string;
  recommend: number | null;
  excerpt: string;
  author: string;
  url: string;
  createdAt: number;
  postedAt: number | null;
  messageId: string | null;
}

/** スキーマ初期化 (冪等)。 plugins は ctx.db で、 bot は自前接続で 1 度呼ぶ。 */
export function ensureSchema(db: SqlDb): void {
  db.exec(GLAB_SCHEMA);
  ensureColumns(db, 'glab_quest', [
    ['period', "TEXT NOT NULL DEFAULT ''"],
    ['conditions', "TEXT NOT NULL DEFAULT ''"],
    ['contact_type', "TEXT NOT NULL DEFAULT 'text'"],
  ]);
  ensureJobOwnerSchema(db);
  ensureDailyEngagementSchema(db);
  ensureAttendanceSourceValues(db);
  ensureAttendanceEventColumns(db);
  ensureProjectGitHubColumns(db);
  ensureReviewRelaySchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_project_release (
    project_id TEXT NOT NULL REFERENCES glab_project(id), release_id INTEGER NOT NULL,
    tag TEXT NOT NULL, name TEXT NOT NULL, published_at TEXT NOT NULL, assets_json TEXT NOT NULL,
    synced_at INTEGER NOT NULL, notified_at INTEGER, PRIMARY KEY (project_id, release_id)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS glab_project_release_project ON glab_project_release(project_id, published_at DESC)');
  ensureCommunitySchema(db);
  ensureCocoiruSchema(db);
  ensureOdeumSchema(db);
}

/** Hub と Bot が共有する日次コンテンツの最小永続状態。 */
function ensureDailyEngagementSchema(db: SqlDb): void {
  db.exec(`CREATE TABLE IF NOT EXISTS glab_daily_content (
    date_key TEXT PRIMARY KEY,
    quest_key TEXT NOT NULL,
    spotlight_project_id TEXT NULL REFERENCES glab_project(id),
    created_at INTEGER NOT NULL,
    discord_notified_at INTEGER NULL,
    discord_message_id TEXT NULL
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS glab_daily_content_spotlight
    ON glab_daily_content(spotlight_project_id, date_key)`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_daily_quest_completion (
    date_key TEXT NOT NULL REFERENCES glab_daily_content(date_key),
    user_id TEXT NOT NULL,
    completed_at INTEGER NOT NULL,
    PRIMARY KEY (date_key, user_id)
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS glab_daily_quest_completion_user
    ON glab_daily_quest_completion(user_id, completed_at)`);
}

function ensureCommunitySchema(db: SqlDb): void {
  db.exec(`CREATE TABLE IF NOT EXISTS glab_role_def (
    key TEXT PRIMARY KEY, label TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_member_role (
    user_id TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL,
    UNIQUE(user_id, role)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_forum_thread (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
    audience_roles TEXT, pinned INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL, notified_at INTEGER NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_forum_comment (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, body TEXT NOT NULL,
    created_by TEXT NOT NULL, created_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_consult (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('open', 'resolved')),
    thread_id TEXT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
    resolved_at INTEGER NULL, posted_at INTEGER NULL, invited_json TEXT NULL,
    resolved_posted_at INTEGER NULL
  )`);
  // 先行ブランチで resolved_posted_at 無しの表を作った DB 向けの追い付き。
  ensureColumns(db, 'glab_consult', [['resolved_posted_at', 'INTEGER']]);
  db.exec('CREATE INDEX IF NOT EXISTS glab_forum_comment_thread ON glab_forum_comment(thread_id)');
  db.exec('CREATE INDEX IF NOT EXISTS glab_consult_posted_at ON glab_consult(posted_at)');
  db.exec('CREATE INDEX IF NOT EXISTS glab_consult_status ON glab_consult(status)');
  db.exec('CREATE INDEX IF NOT EXISTS glab_consult_resolved_posted_at ON glab_consult(resolved_posted_at)');
  // 相談作成のレート制限が毎回引く (created_by, created_at) 用。
  db.exec('CREATE INDEX IF NOT EXISTS glab_consult_created_by ON glab_consult(created_by, created_at)');
  // claude.ai の Consult ページへの参加申請 (plugins/consult-page)。 1 人 1 行。
  // 名前は保管しない (Cernere glab profile が正本)。 claude_email は招待に使う宛先だけ。
  db.exec(`CREATE TABLE IF NOT EXISTS glab_consult_page_request (
    user_id TEXT PRIMARY KEY, claude_email TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('pending', 'invited', 'declined', 'withdrawn')),
    requested_at INTEGER NOT NULL, decided_at INTEGER NULL, decided_by TEXT NULL,
    notification_state TEXT NOT NULL DEFAULT 'pending' CHECK(notification_state IN ('pending', 'sending', 'sent', 'skipped')),
    notification_id TEXT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS glab_consult_page_request_notify ON glab_consult_page_request(notification_state, status)');
  for (const role of DEFAULT_ROLE_DEFS) {
    db.prepare(`INSERT INTO glab_role_def (key, label, sort) VALUES (?, ?, ?)
      ON CONFLICT(key) DO NOTHING`).run(role.key, role.label, role.sort);
  }
}

/**
 * Cocoiru 常駐アプリのバックエンド (plugins/cocoiru)。 在席 lease・呼び出し・
 * Discord ロビー secret だけを持ち、 名前などの個人情報は保存しない。
 */
function ensureCocoiruSchema(db: SqlDb): void {
  db.exec(`CREATE TABLE IF NOT EXISTS glab_cocoiru_availability (
    user_id TEXT PRIMARY KEY,
    available INTEGER NOT NULL CHECK(available IN (0, 1)),
    expires_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_cocoiru_call (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('call', 'tasukete')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_cocoiru_lobby (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    secret TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS glab_cocoiru_availability_expires ON glab_cocoiru_availability(expires_at)');
  db.exec('CREATE INDEX IF NOT EXISTS glab_cocoiru_call_recipient ON glab_cocoiru_call(recipient_id, expires_at)');
  db.exec('CREATE INDEX IF NOT EXISTS glab_cocoiru_call_sender ON glab_cocoiru_call(sender_id, kind, created_at)');
}

/**
 * Odeum ライブ発表のセッション台帳 (plugins/odeum)。 イベントの正本は GLAB
 * PostgreSQL (plugins/events) なので event_id は参照だけを持つ。 発表者は Cernere
 * user_id の参照のみで、 表示名などの個人属性は保存しない。
 * 状態は live → ended の一方向。 1 イベントに live は同時に 1 件まで。
 */
function ensureOdeumSchema(db: SqlDb): void {
  // Standalone streams have no synthetic event. Keep the existing event table and
  // program foreign keys intact; this additive table requires no data rewrite.
  db.exec(`CREATE TABLE IF NOT EXISTS glab_odeum_direct_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
    presenter_user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('live', 'ended')),
    started_at INTEGER NOT NULL,
    ended_at INTEGER NULL
  )`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS glab_odeum_direct_live_presenter
    ON glab_odeum_direct_sessions(presenter_user_id) WHERE status = 'live'`);
  db.exec(`CREATE TABLE IF NOT EXISTS glab_odeum_sessions (
    id TEXT PRIMARY KEY,
    event_id INTEGER NOT NULL,
    presenter_user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('live', 'ended')),
    started_at INTEGER NOT NULL,
    ended_at INTEGER NULL
  )`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS glab_odeum_sessions_live_event
    ON glab_odeum_sessions(event_id) WHERE status = 'live'`);
  db.exec('CREATE INDEX IF NOT EXISTS glab_odeum_sessions_status ON glab_odeum_sessions(status, started_at)');
  db.exec(`CREATE TABLE IF NOT EXISTS glab_odeum_programs (
    session_id TEXT PRIMARY KEY REFERENCES glab_odeum_sessions(id),
    project_id TEXT NOT NULL REFERENCES glab_project(id)
  )`);
}

const DEFAULT_ROLE_DEFS = [
  { key: 'instructor', label: '講師', sort: 5 },
  { key: 'lead', label: '運営', sort: 0 },
  { key: 'planner', label: '企画', sort: 1 },
  { key: 'programmer', label: 'プログラマ', sort: 2 },
  { key: 'designer', label: 'デザイナ', sort: 3 },
  { key: 'student', label: '学生', sort: 4 },
] as const;

function ensureReviewRelaySchema(db: SqlDb): void {
  db.exec(`CREATE TABLE IF NOT EXISTS glab_review_relay (
    review_id TEXT PRIMARY KEY,
    project_id TEXT NULL,
    game_title TEXT NOT NULL,
    recommend INTEGER NULL,
    excerpt TEXT NOT NULL,
    author TEXT NOT NULL,
    url TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    posted_at INTEGER NULL,
    message_id TEXT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS glab_review_relay_posted_at ON glab_review_relay(posted_at)');
}

export interface NewReviewRelay {
  reviewId: string;
  projectId: string | null;
  gameTitle: string;
  recommend: boolean | null;
  excerpt: string;
  author: string;
  url: string;
}

/** review_id を一意キーにして、再送 webhook を安全に無視する。 */
export function queueReviewRelay(db: SqlDb, review: NewReviewRelay): boolean {
  const result = db.prepare(
    `INSERT INTO glab_review_relay
      (review_id, project_id, game_title, recommend, excerpt, author, url, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(review_id) DO NOTHING`,
  ).run(
    review.reviewId,
    review.projectId,
    review.gameTitle,
    review.recommend === null ? null : review.recommend ? 1 : 0,
    review.excerpt,
    review.author,
    review.url,
    Date.now(),
  );
  return result.changes > 0;
}

/** 未投稿の感想を古い順に取得する。 */
export function reviewsForNotification(db: SqlDb, limit = 10): ReviewRelayRow[] {
  return db.prepare(
    `SELECT review_id AS reviewId, project_id AS projectId, game_title AS gameTitle,
      recommend, excerpt, author, url, created_at AS createdAt, posted_at AS postedAt,
      message_id AS messageId
     FROM glab_review_relay
     WHERE posted_at IS NULL
     ORDER BY created_at ASC
     LIMIT ?`,
  ).all(limit) as ReviewRelayRow[];
}

/** Discord API が成功を返した感想だけを投稿済みにする。 */
export function markReviewRelayPosted(db: SqlDb, reviewId: string, messageId: string): void {
  db.prepare(
    'UPDATE glab_review_relay SET posted_at = ?, message_id = ? WHERE review_id = ?',
  ).run(Date.now(), messageId, reviewId);
}

interface ForumNotificationRow {
  id: string;
  title: string;
  body: string;
  audience_roles: string | null;
}

/** All-audience forum threads are the only threads eligible for Discord broadcast. */
export function forumThreadsForNotification(db: SqlDb, limit = 10): ForumNotificationRow[] {
  return db.prepare(`SELECT id, title, body, audience_roles FROM glab_forum_thread
    WHERE notified_at IS NULL AND (audience_roles IS NULL OR audience_roles = '[]')
    ORDER BY created_at ASC LIMIT ?`).all(limit) as ForumNotificationRow[];
}

export function markForumThreadNotified(db: SqlDb, id: string): void {
  db.prepare('UPDATE glab_forum_thread SET notified_at = ? WHERE id = ?').run(Date.now(), id);
}

function ensureAttendanceEventColumns(db: SqlDb): void {
  ensureColumns(db, 'glab_user', [
    ['attendance_event_id', 'INTEGER'],
    ['attendance_checked_in_at', 'INTEGER'],
  ]);
}

function ensureProjectGitHubColumns(db: SqlDb): void {
  ensureColumns(db, 'glab_project', [
    ['description_synced_at', 'INTEGER'],
    ['description_manual', 'INTEGER NOT NULL DEFAULT 0'],
    ['releases_synced_at', 'INTEGER'],
  ]);
}

function ensureColumns(
  db: SqlDb,
  table: string,
  columns: ReadonlyArray<readonly [name: string, sqlType: string]>,
): void {
  const present = (): Set<string> => new Set(
    db.prepare(`PRAGMA table_info(${table})`).all()
      .map((column) => (column as { name?: unknown }).name)
      .filter((name): name is string => typeof name === 'string'),
  );
  let current = present();
  for (const [name, sqlType] of columns) {
    if (current.has(name)) continue;
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sqlType}`);
    } catch (error) {
      current = present();
      if (!current.has(name)) throw error;
    }
    current.add(name);
  }
}

/**
 * 出席台帳の source 制約を Ostiarius の attestation method へ広げる。
 *
 * 既存 DB は CHECK (source IN ('passkey','manual')) で作られており、 顔で通った
 * 出席を書けない。 SQLite は CHECK を後から変更できないので、 制約だけを差し替えた
 * テーブルへ全行を移し替える。 既存行の source は書き換えない (遡って face にしない)。
 * GPS チェックイン ('gps') の追加で、 'face' 世代の台帳も同じ手順でもう一度広げる。
 */
function ensureAttendanceSourceValues(db: SqlDb): void {
  const attendanceTableSql = (): string => {
    const row = db.prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'glab_attendance'`,
    ).get() as { sql?: unknown } | undefined;
    return typeof row?.sql === 'string' ? row.sql : '';
  };
  const sql = attendanceTableSql();
  if (!sql || sql.includes("'gps'")) return; // 既に広い制約 (新規作成分を含む)

  const foreignKeysEnabled = Number((db.prepare('PRAGMA foreign_keys').get() as {
    foreign_keys?: unknown;
  } | undefined)?.foreign_keys) === 1;
  let transactionStarted = false;
  if (foreignKeysEnabled) db.exec('PRAGMA foreign_keys = OFF');
  try {
    // Hub / Bot の別接続が同時に起動しても、取得後の再判定で二重移行しない。
    db.exec('BEGIN IMMEDIATE');
    transactionStarted = true;
    if (attendanceTableSql().includes("'gps'")) {
      db.exec('COMMIT');
      transactionStarted = false;
      return;
    }
    // 'face' 世代の台帳は assurance を持つので引き継ぐ。 それより古い台帳には列が無い。
    const hasAssurance = db.prepare('PRAGMA table_info(glab_attendance)').all()
      .some((column) => (column as { name?: unknown }).name === 'assurance');
    const assuranceSource = hasAssurance ? 'assurance' : 'NULL';
    db.exec(`CREATE TABLE glab_attendance_migrated (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL,
      date          TEXT NOT NULL,
      facility_id   TEXT NOT NULL,
      checked_in_at INTEGER NOT NULL,
      source        TEXT NOT NULL CHECK (source IN
                      ('passkey', 'manual', 'face', 'face_passive', 'staff_override', 'session', 'password', 'gps')),
      assurance     TEXT,
      event_id      INTEGER,
      detail        TEXT,
      UNIQUE(user_id, date, facility_id)
    )`);
    db.exec(`INSERT INTO glab_attendance_migrated
      (id, user_id, date, facility_id, checked_in_at, source, assurance, event_id, detail)
      SELECT id, user_id, date, facility_id, checked_in_at, source, ${assuranceSource}, event_id, detail
      FROM glab_attendance`);
    db.exec('DROP TABLE glab_attendance');
    db.exec('ALTER TABLE glab_attendance_migrated RENAME TO glab_attendance');
    db.exec('CREATE INDEX IF NOT EXISTS glab_attendance_date ON glab_attendance(date)');
    db.exec('CREATE INDEX IF NOT EXISTS glab_attendance_user ON glab_attendance(user_id)');
    db.exec('COMMIT');
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // 元の移行失敗を報告する。SQLite が既に巻き戻した場合の二次失敗は上書きしない。
      }
    }
    throw error;
  } finally {
    if (foreignKeysEnabled) db.exec('PRAGMA foreign_keys = ON');
  }
}

// ─── GLAB ユーザ / 現在の出席状況 ───────────────────────────

/** 初回アクセス時に Cernere user_id の参照行だけを GLAB に確保する。 */
export function ensureGlabUser(db: SqlDb, userId: string): GlabUserRow {
  const normalized = userId.trim();
  if (!normalized) throw new Error('userId is required');
  const now = Date.now();
  db.prepare(
    `INSERT INTO glab_user (user_id, attendance_status, created_at, updated_at)
     VALUES (?, 'unknown', ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
  ).run(normalized, now, now);
  const row = getGlabUser(db, normalized);
  if (!row) throw new Error('failed to ensure GLAB user');
  return row;
}

export function getGlabUser(db: SqlDb, userId: string): GlabUserRow | null {
  return (db.prepare(`SELECT * FROM glab_user WHERE user_id = ?`).get(userId) as GlabUserRow)
    ?? null;
}

export function listGlabUsers(db: SqlDb): GlabUserRow[] {
  return db.prepare(
    `SELECT * FROM glab_user ORDER BY updated_at DESC, user_id ASC`,
  ).all() as GlabUserRow[];
}

// ─── 出席台帳 ───────────────────────────────────────────────

export function dateInJst(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function saveGateway(db: SqlDb, gateway: {
  lanId: string; facilityId: string; publicKeyPem: string; updatedAt?: number;
}): void {
  db.prepare(`INSERT INTO glab_gateway (lan_id, facility_id, public_key_pem, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(lan_id) DO UPDATE SET facility_id = excluded.facility_id,
      public_key_pem = excluded.public_key_pem, updated_at = excluded.updated_at`).run(
    gateway.lanId, gateway.facilityId, gateway.publicKeyPem, gateway.updatedAt ?? Date.now(),
  );
}

export function findGateway(db: SqlDb, lanId: string): GatewayRow | null {
  return (db.prepare(`SELECT lan_id, facility_id, public_key_pem, updated_at
    FROM glab_gateway WHERE lan_id = ?`).get(lanId) as GatewayRow | undefined) ?? null;
}

/**
 * attestation の鮮度窓 (120 秒) をはるかに超えた nonce は再提示されても stale で
 * 弾かれるため、 リプレイ判定に不要になる。 台帳と違い履歴的価値も無いので、
 * 予約のたびに保持期間を過ぎた行を掃除してテーブルの無制限な増加を防ぐ。
 */
const ATTENDANCE_NONCE_RETENTION_MS = 24 * 60 * 60 * 1000;

/** nonce は出席成功・同日冪等成功のいずれでも一度だけ使用できる。 */
export function reserveAttendanceNonce(db: SqlDb, nonce: string, usedAt = Date.now()): boolean {
  db.prepare('DELETE FROM glab_attendance_nonce WHERE used_at < ?')
    .run(usedAt - ATTENDANCE_NONCE_RETENTION_MS);
  return db.prepare(`INSERT INTO glab_attendance_nonce (nonce, used_at) VALUES (?, ?)
    ON CONFLICT(nonce) DO NOTHING`).run(nonce, usedAt).changes > 0;
}

interface NewAttendance {
  userId: string;
  date: string;
  facilityId: string;
  checkedInAt: number;
  source: AttendanceSource;
  assurance?: string | null;
  eventId?: number | null;
  detail?: Record<string, unknown> | null;
}

/** 同一ユーザ・日付・施設の二度目は書き換えず false を返す。 */
export function recordAttendance(db: SqlDb, attendance: NewAttendance): boolean {
  ensureGlabUser(db, attendance.userId);
  return db.prepare(`INSERT INTO glab_attendance
    (id, user_id, date, facility_id, checked_in_at, source, assurance, event_id, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date, facility_id) DO NOTHING`).run(
    randomUUID(), attendance.userId, attendance.date, attendance.facilityId,
    attendance.checkedInAt, attendance.source, attendance.assurance ?? null,
    attendance.eventId ?? null,
    attendance.detail == null ? null : JSON.stringify(attendance.detail),
  ).changes > 0;
}

export function listAttendance(db: SqlDb, query: {
  userId?: string; date?: string; facilityId?: string; from?: string; to?: string; limit?: number;
} = {}): AttendanceRow[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.userId) { where.push('user_id = ?'); params.push(query.userId); }
  if (query.date) { where.push('date = ?'); params.push(query.date); }
  if (query.facilityId) { where.push('facility_id = ?'); params.push(query.facilityId); }
  if (query.from) { where.push('date >= ?'); params.push(query.from); }
  if (query.to) { where.push('date <= ?'); params.push(query.to); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = query.limit ?? 100;
  return db.prepare(`SELECT id, user_id, date, facility_id, checked_in_at, source, assurance, event_id, detail
    FROM glab_attendance ${clause} ORDER BY checked_in_at DESC LIMIT ?`).all(...params, limit) as AttendanceRow[];
}

export function attendanceSummary(db: SqlDb, from: string, to: string): Array<{
  date: string; facilityId: string; count: number;
}> {
  return db.prepare(`SELECT date, facility_id AS facilityId, COUNT(*) AS count
    FROM glab_attendance WHERE date >= ? AND date <= ?
    GROUP BY date, facility_id ORDER BY date ASC, facility_id ASC`).all(from, to) as Array<{
    date: string; facilityId: string; count: number;
  }>;
}

/** 台帳の 1 行を (利用者, 日付, 施設) で引く。 GPS 写真をその日の出席行へ結ぶために使う。 */
export function findAttendanceId(db: SqlDb, userId: string, date: string, facilityId: string): string | null {
  const row = db.prepare(`SELECT id FROM glab_attendance
    WHERE user_id = ? AND date = ? AND facility_id = ?`).get(userId, date, facilityId) as { id?: unknown } | undefined;
  return typeof row?.id === 'string' ? row.id : null;
}

// ─── GPS チェックインの写真 ─────────────────────────────────

export interface GpsPhotoRow {
  attendance_id: string;
  ledger_id: string | null;
  user_id: string;
  captured_at: number;
  sha256: string;
  content_type: string;
  byte_size: number;
  stored_at: number;
}

export interface NewGpsPhoto {
  attendanceId: string;
  ledgerId: string | null;
  userId: string;
  capturedAt: number;
  sha256: string;
  contentType: string;
  byteSize: number;
  storedAt: number;
}

/** Aedilis が採用した写真の紐付けを書く。 同じ attendanceId の二度目は書き換えず false。 */
export function saveGpsPhoto(db: SqlDb, photo: NewGpsPhoto): boolean {
  return db.prepare(`INSERT INTO glab_gps_photo
    (attendance_id, ledger_id, user_id, captured_at, sha256, content_type, byte_size, stored_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(attendance_id) DO NOTHING`).run(
    photo.attendanceId, photo.ledgerId, photo.userId, photo.capturedAt,
    photo.sha256, photo.contentType, photo.byteSize, photo.storedAt,
  ).changes > 0;
}

export function getGpsPhoto(db: SqlDb, attendanceId: string): GpsPhotoRow | null {
  return (db.prepare(`SELECT attendance_id, ledger_id, user_id, captured_at, sha256, content_type, byte_size, stored_at
    FROM glab_gps_photo WHERE attendance_id = ?`).get(attendanceId) as GpsPhotoRow | undefined) ?? null;
}

/** 台帳行 id → その行に結んだ写真の attendanceId。 一覧の行ごとに引かないための一括取得。 */
export function gpsPhotoIdsForLedger(db: SqlDb, ledgerIds: string[]): Map<string, string> {
  const ids = [...new Set(ledgerIds)];
  const found = new Map<string, string>();
  if (ids.length === 0) return found;
  const rows = db.prepare(`SELECT ledger_id, attendance_id FROM glab_gps_photo
    WHERE ledger_id IN (${ids.map(() => '?').join(', ')}) ORDER BY stored_at ASC`)
    .all(...ids) as Array<{ ledger_id: string; attendance_id: string }>;
  for (const row of rows) if (!found.has(row.ledger_id)) found.set(row.ledger_id, row.attendance_id);
  return found;
}

// ─── 就活情報 ────────────────────────────────────────────────

interface NewJob {
  company: string;
  position?: string | null;
  category?: string | null;
  url?: string | null;
  body?: string | null;
  deadlineAt?: number | null;
  postedBy: string;
  ownerUserId?: string;
}

export function createJob(db: SqlDb, j: NewJob): number {
  const res = db
    .prepare(
      `INSERT INTO glab_job (company, position, category, url, body, deadline_at, status, posted_by, created_at, owner_user_id)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    )
    .run(
      j.company,
      j.position ?? null,
      j.category ?? null,
      j.url ?? null,
      j.body ?? null,
      j.deadlineAt ?? null,
      j.postedBy,
      Date.now(),
      j.ownerUserId ?? null,
    );
  return Number(res.lastInsertRowid);
}

export interface JobQuery {
  status?: 'open' | 'closed' | 'all';
  category?: string;
  /** company / position / body の部分一致。 */
  q?: string;
}

export function listJobs(db: SqlDb, query: JobQuery = {}): JobRow[] {
  const where: string[] = [];
  const params: unknown[] = [];
  const status = query.status ?? 'open';
  if (status !== 'all') {
    where.push(`status = ?`);
    params.push(status);
  }
  if (query.category) {
    where.push(`category = ?`);
    params.push(query.category);
  }
  if (query.q) {
    where.push(`(company LIKE ? OR position LIKE ? OR body LIKE ?)`);
    const like = `%${query.q}%`;
    params.push(like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  // 締切が近い順 (締切なしは末尾)、 次に新しい順
  return db
    .prepare(
      `SELECT * FROM glab_job ${clause}
       ORDER BY (deadline_at IS NULL) ASC, deadline_at ASC, created_at DESC`,
    )
    .all(...params) as JobRow[];
}

export function getJob(db: SqlDb, id: number): JobRow | null {
  return (db.prepare(`SELECT * FROM glab_job WHERE id = ?`).get(id) as JobRow) ?? null;
}

export function closeJob(db: SqlDb, id: number): boolean {
  return db.prepare(`UPDATE glab_job SET status = 'closed' WHERE id = ?`).run(id).changes > 0;
}

export function markJobDeadlineNotified(db: SqlDb, id: number): void {
  db.prepare(`UPDATE glab_job SET deadline_notified_at = ? WHERE id = ?`).run(Date.now(), id);
}

/** 締切が now..now+windowMs に入り、 open かつ未通知の求人 (締切リマインダ用)。 */
export function jobsDueForReminder(db: SqlDb, windowMs: number): JobRow[] {
  const now = Date.now();
  return db
    .prepare(
      `SELECT * FROM glab_job
       WHERE status = 'open' AND deadline_notified_at IS NULL
         AND deadline_at IS NOT NULL AND deadline_at >= ? AND deadline_at <= ?
       ORDER BY deadline_at ASC`,
    )
    .all(now, now + windowMs) as JobRow[];
}

// ─── 学生ゲーム制作 PJ レジストリ (glab_project / glab_project_member) ─────────
//
// Calliope docs/design/glab-pm.md §H2 の正本データ。 PJ 一件 = glab_project 一行。
// id は Actio コア tasks.project_id から不透明参照される値なので、 連番ではなく
// crypto.randomUUID() で発行する (Aedilis の予約 ID と同じ流儀)。
// glab_project_member は Cernere user_id の参照のみを持ち、 氏名等は保持しない
// (表示名は corpus/server/db.ts の getDisplayName キャッシュを別途引く)。

export const PROJECT_STATUSES = ['active', 'paused', 'closed'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_MEMBER_ROLES = ['producer', 'member'] as const;
export type ProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number];

export interface ProjectRow {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  repo_url: string | null;
  created_at: number;
  updated_at: number;
  description_synced_at?: number | null;
  description_manual?: number;
  releases_synced_at?: number | null;
}

interface ProjectReleaseRow {
  project_id: string;
  release_id: number;
  tag: string;
  name: string;
  published_at: string;
  assets_json: string;
  synced_at: number;
  notified_at: number | null;
}

export interface ProjectMemberRow {
  project_id: string;
  user_id: string;
  role: ProjectMemberRole;
  created_at: number;
}

export interface ProjectWithMembers extends ProjectRow {
  members: ProjectMemberRow[];
}

interface NewProject {
  name: string;
  description?: string | null;
  repoUrl?: string | null;
}

/** 部分更新入力。 未指定キーは既存値を保持する (呼び出し側で merge して渡すこと)。 */
export interface ProjectPatch {
  name: string;
  description: string | null;
  status: ProjectStatus;
  repoUrl: string | null;
  descriptionManual?: boolean;
}

export function createProject(db: SqlDb, input: NewProject): ProjectRow {
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO glab_project (id, name, description, status, repo_url, description_manual, created_at, updated_at)
     VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`,
  ).run(id, input.name, input.description ?? null, input.repoUrl ?? null, input.description ? 1 : 0, now, now);
  const row = getProject(db, id);
  if (!row) throw new Error('failed to create project');
  return row;
}

export function getProject(db: SqlDb, id: string): ProjectRow | null {
  return (db.prepare(`SELECT * FROM glab_project WHERE id = ?`).get(id) as ProjectRow) ?? null;
}

interface ProjectQuery {
  status?: ProjectStatus;
}

export function listProjects(db: SqlDb, query: ProjectQuery = {}): ProjectRow[] {
  if (query.status) {
    return db
      .prepare(`SELECT * FROM glab_project WHERE status = ? ORDER BY created_at DESC`)
      .all(query.status) as ProjectRow[];
  }
  return db
    .prepare(`SELECT * FROM glab_project ORDER BY created_at DESC`)
    .all() as ProjectRow[];
}

/** 呼び出し側が既存値と patch を merge した完全な値を渡す (read-modify-write)。 */
export function updateProject(db: SqlDb, id: string, patch: ProjectPatch): ProjectRow | null {
  const result = db.prepare(
    `UPDATE glab_project
     SET name = ?, description = ?, status = ?, repo_url = ?, description_manual = ?, updated_at = ?
     WHERE id = ?`,
  ).run(patch.name, patch.description, patch.status, patch.repoUrl,
    patch.descriptionManual ? 1 : 0, Date.now(), id);
  return result.changes > 0 ? getProject(db, id) : null;
}

/** GitHub 同期は、運営者が手動編集した説明を上書きしない。 */
export function syncProjectGitHubDescription(db: SqlDb, id: string, description: string | null): void {
  const now = Date.now();
  db.prepare(
    `UPDATE glab_project SET description = ?, description_synced_at = ?, updated_at = ?
     WHERE id = ? AND COALESCE(description_manual, 0) = 0`,
  ).run(description, now, now, id);
}

/**
 * 初回同期で取り込んだ既存 Release は通知済みとして記録する。
 * これをしないと、 登録済みリポジトリを初めて同期した時点で過去の Release が全部 Discord に流れる。
 */
export function storeProjectReleases(
  db: SqlDb,
  projectId: string,
  releases: ReadonlyArray<{ releaseId: number; tag: string; name: string; publishedAt: string; assets: unknown }>,
): void {
  const syncedAt = Date.now();
  const project = db.prepare('SELECT releases_synced_at FROM glab_project WHERE id = ?').get(projectId) as
    { releases_synced_at?: number | null } | undefined;
  const backfill = !project?.releases_synced_at;
  for (const release of releases) {
    db.prepare(
      `INSERT INTO glab_project_release (project_id, release_id, tag, name, published_at, assets_json, synced_at, notified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, release_id) DO UPDATE SET tag = excluded.tag, name = excluded.name,
         published_at = excluded.published_at, assets_json = excluded.assets_json, synced_at = excluded.synced_at`,
    ).run(projectId, release.releaseId, release.tag, release.name, release.publishedAt,
      JSON.stringify(release.assets), syncedAt, backfill ? syncedAt : null);
  }
  db.prepare('UPDATE glab_project SET releases_synced_at = ? WHERE id = ?').run(syncedAt, projectId);
}

export function listProjectReleases(db: SqlDb, projectId: string): ProjectReleaseRow[] {
  return db.prepare(
    `SELECT * FROM glab_project_release WHERE project_id = ? ORDER BY published_at DESC`,
  ).all(projectId) as ProjectReleaseRow[];
}

export function releasesForNotification(db: SqlDb, limit = 5): ProjectReleaseRow[] {
  return db.prepare(
    `SELECT * FROM glab_project_release WHERE notified_at IS NULL ORDER BY published_at ASC LIMIT ?`,
  ).all(limit) as ProjectReleaseRow[];
}

export function markProjectReleaseNotified(db: SqlDb, projectId: string, releaseId: number): void {
  db.prepare('UPDATE glab_project_release SET notified_at = ? WHERE project_id = ? AND release_id = ?')
    .run(Date.now(), projectId, releaseId);
}

export function listProjectMembers(db: SqlDb, projectId: string): ProjectMemberRow[] {
  return db
    .prepare(`SELECT * FROM glab_project_member WHERE project_id = ? ORDER BY created_at ASC`)
    .all(projectId) as ProjectMemberRow[];
}

/** メンバー追加、 既存なら role を更新する (upsert)。 */
export function upsertProjectMember(
  db: SqlDb,
  projectId: string,
  userId: string,
  role: ProjectMemberRole,
): ProjectMemberRow {
  db.prepare(
    `INSERT INTO glab_project_member (project_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`,
  ).run(projectId, userId, role, Date.now());
  const row = db
    .prepare(`SELECT * FROM glab_project_member WHERE project_id = ? AND user_id = ?`)
    .get(projectId, userId) as ProjectMemberRow | undefined;
  if (!row) throw new Error('failed to upsert project member');
  return row;
}

export function removeProjectMember(db: SqlDb, projectId: string, userId: string): boolean {
  return db
    .prepare(`DELETE FROM glab_project_member WHERE project_id = ? AND user_id = ?`)
    .run(projectId, userId).changes > 0;
}

function withMembers(db: SqlDb, row: ProjectRow): ProjectWithMembers {
  return { ...row, members: listProjectMembers(db, row.id) };
}

export function getProjectWithMembers(db: SqlDb, id: string): ProjectWithMembers | null {
  const row = getProject(db, id);
  return row ? withMembers(db, row) : null;
}

export function listProjectsWithMembers(
  db: SqlDb,
  query: ProjectQuery = {},
): ProjectWithMembers[] {
  return listProjects(db, query).map((row) => withMembers(db, row));
}

// ── 部員名簿 (glab_member、 管理者のみ) ─────────────────────────────

export const MEMBER_STATUSES = ['active', 'invited', 'alumni', 'suspended'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export interface MemberRow {
  id: string;
  user_id: string | null;
  display_name: string | null;
  discord_user_id: string | null;
  discord_handle: string | null;
  status: MemberStatus;
  club_role: string | null;
  joined_at: number;
  updated_at: number;
  updated_by: string;
}

export interface NewMember {
  displayName: string;
  discordHandle?: string | null;
  status?: MemberStatus;
  clubRole?: string | null;
}

export function createMember(db: SqlDb, m: NewMember, createdBy: string): MemberRow {
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO glab_member
       (id, user_id, display_name, discord_user_id, discord_handle, status, club_role,
        joined_at, updated_at, updated_by)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    m.displayName,
    null,
    m.discordHandle ?? null,
    m.status ?? 'active',
    m.clubRole ?? null,
    now,
    now,
    createdBy,
  );
  return getMember(db, id)!;
}

export function getMember(db: SqlDb, id: string): MemberRow | null {
  return (db.prepare(`SELECT * FROM glab_member WHERE id = ?`).get(id) as MemberRow) ?? null;
}

export function listMembers(db: SqlDb): MemberRow[] {
  return db
    .prepare(`SELECT * FROM glab_member ORDER BY status ASC, joined_at ASC`)
    .all() as MemberRow[];
}

export interface MemberPatch {
  displayName?: string | null;
  discordHandle?: string | null;
  status?: MemberStatus;
  clubRole?: string | null;
}

export function updateMember(db: SqlDb, id: string, patch: MemberPatch, updatedBy: string): MemberRow | null {
  const assignments = ['updated_at = ?', 'updated_by = ?'];
  const params: unknown[] = [Date.now(), updatedBy];
  if (patch.displayName !== undefined) {
    // リンク済み行には氏名を書き戻さない — 氏名の正本は Cernere。
    assignments.push('display_name = CASE WHEN user_id IS NULL THEN ? ELSE NULL END');
    params.push(patch.displayName);
  }
  if (patch.discordHandle !== undefined) {
    // SET の各式は更新前の行を参照する。同じ handle なら ID を維持し、変更・削除なら破棄する。
    assignments.push('discord_user_id = CASE WHEN discord_handle IS ? THEN discord_user_id ELSE NULL END');
    params.push(patch.discordHandle);
    assignments.push('discord_handle = ?');
    params.push(patch.discordHandle);
  }
  if (patch.status !== undefined) {
    assignments.push('status = ?');
    params.push(patch.status);
  }
  if (patch.clubRole !== undefined) {
    assignments.push('club_role = ?');
    params.push(patch.clubRole);
  }
  params.push(id);
  const result = db.prepare(
    `UPDATE glab_member SET ${assignments.join(', ')} WHERE id = ?`,
  ).run(...params);
  if (result.changes <= 0) return null;
  return getMember(db, id);
}

/**
 * 名簿行を Cernere ユーザにリンクする。 以後の氏名は Cernere vantan_user が正本になるため、
 * GLAB 側に残っていた display_name (未登録期間の PII) は同時に破棄する。
 */
export function linkMemberToUser(db: SqlDb, id: string, userId: string, updatedBy: string): MemberRow | null {
  const result = db.prepare(
    `UPDATE glab_member
     SET user_id = ?, display_name = NULL, updated_at = ?, updated_by = ?
     WHERE id = ? AND user_id IS NULL
       AND EXISTS (SELECT 1 FROM glab_user WHERE user_id = ?)
       AND NOT EXISTS (SELECT 1 FROM glab_member WHERE user_id = ?)`,
  ).run(userId, Date.now(), updatedBy, id, userId, userId);
  if (result.changes <= 0) return null;
  return getMember(db, id);
}

export function deleteMember(db: SqlDb, id: string): boolean {
  const result = db.prepare(`DELETE FROM glab_member WHERE id = ?`).run(id);
  return ((result as { changes?: number }).changes ?? 0) > 0;
}

/** discord_handle だけあって数値 ID 未解決の部員 (bot の名前→ID 解決タスク用)。 */
export function membersNeedingDiscordResolution(db: SqlDb): MemberRow[] {
  return db
    .prepare(
      `SELECT * FROM glab_member
       WHERE discord_user_id IS NULL AND discord_handle IS NOT NULL AND discord_handle != ''`,
    )
    .all() as MemberRow[];
}

/** bot が解決開始時と同じ handle の未解決行にだけ数値 user ID を書き戻す。 */
export function setMemberDiscordUserId(
  db: SqlDb,
  id: string,
  expectedHandle: string,
  discordUserId: string,
): boolean {
  const result = db.prepare(
    `UPDATE glab_member SET discord_user_id = ?, updated_at = ?
     WHERE id = ? AND discord_user_id IS NULL AND discord_handle = ?`,
  ).run(discordUserId, Date.now(), id, expectedHandle);
  return result.changes > 0;
}
