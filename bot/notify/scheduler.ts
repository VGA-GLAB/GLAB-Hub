// 通知スケジューラ — 定期ポーリングで「もうすぐのイベント」「締切が近い就活」を投稿。
//
// hub (Web) と Bot はイベントPostgreSQLを共有する。Bot求人はSQLiteから読む。
// 二重投稿防止に notified_at / deadline_notified_at で既通知を管理する。
// Volputas から受けた感想リレーも同じ tick で流す (posted_at で既投稿を管理)。

import type { Client } from 'discord.js';
import type { BotConfig } from '../config.ts';
import {
  jobsDueForReminder,
  getProject,
  markReviewRelayPosted,
  markProjectReleaseNotified,
  releasesForNotification,
  markJobDeadlineNotified,
  reviewsForNotification,
  forumThreadsForNotification,
  markForumThreadNotified,
  type SqlDb,
} from '../../plugins/data.ts';
import { getEventStore } from '../../plugins/events/store.ts';
import { formatEventCard, formatJobCard, formatReviewCard } from '../format.ts';
import { postToChannel } from '../channels.ts';
import { createConsultThread, ensureConsultForum, resolveConsultThread } from '../forum.ts';
import { consultsPendingPost, consultsPendingResolveNotice, markConsultPosted, markConsultResolvedPosted } from '../../plugins/consult/store.ts';
import { postDailyEngagementIfDue } from './daily-engagement.ts';
import { notifyAdmissions } from './admissions.ts';
import { notifyConsultPageRequests } from './consult-page-requests.ts';

/** 1 tick で流す感想リレーの最大件数。 */
const REVIEW_RELAY_BATCH = 10;

/** Discord のメッセージ本文上限。 */
const DISCORD_MESSAGE_MAX = 2_000;

export function startScheduler(client: Client, db: SqlDb, cfg: BotConfig): () => void {
  const runTick = async (): Promise<void> => {
    try {
      try { await notifyAdmissions(client, db, cfg); }
      catch { console.error('[glab-bot] admission notification incomplete; inspect queued/sending records before retry'); }
      try { await notifyConsultPageRequests(client, db, cfg); }
      catch { console.error('[glab-bot] consult page request notification incomplete; inspect sending records before retry'); }
      // 日次通知は内部で失敗を隔離するため、他の通知源より先に独立して試行できる。
      await postDailyEngagementIfDue(client, db, cfg);
      const events = getEventStore();
      for (const ev of await events.dueForReminder(cfg.reminder.eventWindowMs)) {
        const msgId = await postToChannel(
          client,
          cfg.channels.event,
          `🔔 **まもなく開催**\n${formatEventCard(ev)}`,
        );
        if (ev.recurrence === 'weekly' && ev.occurrence_date) {
          await events.markOccurrenceNotified(ev.id, ev.occurrence_date, msgId);
        } else {
          await events.markNotified(ev.id, msgId);
        }
      }
      for (const job of jobsDueForReminder(db, cfg.reminder.jobWindowMs)) {
        await postToChannel(
          client,
          cfg.channels.job,
          `⏰ **締切が近い就活情報**\n${formatJobCard(job)}`,
        );
        markJobDeadlineNotified(db, job.id);
      }
      for (const release of releasesForNotification(db, 5)) {
        const project = getProject(db, release.project_id);
        if (!project) continue;
        const messageId = await postToChannel(
          client,
          cfg.channels.event,
          `🎮 **${project.name} ${release.tag} 公開！**\n配布を開始しました。`,
        );
        if (messageId) markProjectReleaseNotified(db, release.project_id, release.release_id);
      }
      await relayQueuedReviews(client, db, cfg);
      await postPendingConsults(client, db, cfg);
      await resolvePostedConsults(client, db, cfg);
      await postForumThreads(client, db, cfg);
    } catch (e) {
      console.error('[glab-bot] scheduler tick error:', e);
    }
  };

  // Discord/API が遅い場合も interval tick を重ねず、未通知行の二重投稿窓を広げない。
  let tickInFlight: Promise<void> | null = null;
  const tick = (): Promise<void> => {
    if (tickInFlight) return tickInFlight;
    tickInFlight = runTick().finally(() => {
      tickInFlight = null;
    });
    return tickInFlight;
  };

  void tick();
  const timer = setInterval(() => void tick(), cfg.reminder.intervalMs);
  timer.unref?.();
  console.log(`[glab-bot] scheduler started (interval ${cfg.reminder.intervalMs}ms)`);
  if (!cfg.channels.review) {
    console.warn('[glab-bot] GLAB_REVIEW_CHANNEL_ID 未設定 — 感想リレーはキューに滞留します');
  }
  if (!cfg.channels.daily) {
    console.warn('[glab-bot] GLAB_DAILY_CHANNEL_ID / GLAB_EVENT_CHANNEL_ID 未設定 — 日次通知は無効です');
  }
  return () => clearInterval(timer);
}

function invitedDiscordIds(value: string | null): string[] {
  if (!value) return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error('Invalid consult invitation list');
  return parsed.flatMap((member: unknown) => {
    if (!member || typeof member !== 'object' || !('discordId' in member)) return [];
    return typeof member.discordId === 'string' ? [member.discordId] : [];
  });
}

/**
 * 未投稿の相談を相談フォーラムへ立てる。 1 件の失敗で他の相談 (と後続の通知) を
 * 巻き添えにしないよう、 相談ごとに握りつぶして次 tick の再試行に委ねる。
 */
async function postPendingConsults(client: Client, db: SqlDb, cfg: BotConfig): Promise<void> {
  const pending = consultsPendingPost(db);
  // 相談が無い間は、 フォーラム解決 (未設定なら新規作成) まで踏み込まない。
  if (pending.length === 0) return;
  const forum = await ensureConsultForum(client, cfg);
  if (!forum) return;
  for (const consult of pending) {
    try {
      const mentions = invitedDiscordIds(consult.invited_json);
      const posted = await createConsultThread(forum, { title: consult.title, body: consult.body, mentions });
      const acked = markConsultPosted(db, consult.id, posted.threadId, Date.now());
      if (!acked) {
        console.error(
          `[glab-bot] 相談 ${consult.id} のスレッド ${posted.threadId} は作成できたが posted 記録に失敗 — 次 tick で重複投稿の恐れ`,
        );
      }
    } catch (e) {
      console.error(`[glab-bot] 相談 ${consult.id} のスレッド作成に失敗:`, e);
    }
  }
}

async function postForumThreads(client: Client, db: SqlDb, cfg: BotConfig): Promise<void> {
  if (!cfg.channels.forum) return;
  for (const thread of forumThreadsForNotification(db)) {
    // 本文は hub 側で 8000 字まで許すので、 Discord の 2000 字上限で丸める
    // (超過すると送信が必ず失敗し、 未通知のまま毎 tick 再試行し続けてしまう)。
    const body = `💬 **${thread.title}**\n${thread.body}`.slice(0, DISCORD_MESSAGE_MAX);
    const messageId = await postToChannel(
      client, cfg.channels.forum, body,
      { allowedMentions: { parse: [] } },
    );
    if (messageId) markForumThreadNotified(db, thread.id);
  }
}

/**
 * 解決済みの相談スレッドに resolved タグを付けてアーカイブする。
 * hub 側は ack (resolved-posted) を受けた相談を以後返さないので、 同じスレッドを
 * 毎 tick 触り続けることはない。 スレッドが消えている場合も ack して打ち切る。
 */
async function resolvePostedConsults(client: Client, db: SqlDb, cfg: BotConfig): Promise<void> {
  const resolved = consultsPendingResolveNotice(db);
  if (resolved.length === 0) return;
  const forum = await ensureConsultForum(client, cfg);
  if (!forum) return;
  for (const consult of resolved) {
    if (!consult.thread_id) continue;
    try {
      const thread = await forum.threads.fetch(consult.thread_id).catch(() => null);
      if (thread) await resolveConsultThread(thread, forum);
      markConsultResolvedPosted(db, consult.id, Date.now());
    } catch (e) {
      console.error(`[glab-bot] 相談 ${consult.id} のスレッド解決処理に失敗:`, e);
    }
  }
}

/**
 * Volputas から届いた未投稿の感想を、専用チャンネルへ古い順に流す。
 * Discord が成功を返した分だけ posted_at を埋め、失敗分は次 tick で再試行する。
 */
async function relayQueuedReviews(client: Client, db: SqlDb, cfg: BotConfig): Promise<void> {
  // 未設定なら投稿は必ず失敗するので、 毎 tick の空振りクエリごと省く
  // (キューは残るため、 チャンネル設定後に古い順から配信される)。
  if (!cfg.channels.review) return;
  for (const review of reviewsForNotification(db, REVIEW_RELAY_BATCH)) {
    const messageId = await postToChannel(
      client,
      cfg.channels.review,
      formatReviewCard(review),
      // 感想本文はユーザ入力なので、 @everyone / role メンションを一切解決させない。
      { allowedMentions: { parse: [] } },
    );
    if (messageId) markReviewRelayPosted(db, review.reviewId, messageId);
  }
}
