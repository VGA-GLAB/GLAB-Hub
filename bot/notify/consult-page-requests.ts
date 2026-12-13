import type { Client } from 'discord.js';
import type { SqlDb } from '../../plugins/data.ts';
import type { BotConfig } from '../config.ts';
import { claimConsultPageNotice, consultPageRequestsPendingNotice, markConsultPageNoticeSent } from '../../plugins/consult-page/store.ts';

/** Notify the admission reviewer that someone asked to join the Claude Consult page.
 * Reuses the admission channel / individual mention. The message carries no email,
 * name or note: the reviewer opens GLAB to see them. Sending is persisted before network
 * I/O, and an uncertain delivery stays `sending` for inspection (never auto-resent).
 * @implements SPEC-GLAB-CONSULT-PAGE-001
 */
export async function notifyConsultPageRequests(client: Client, db: SqlDb, cfg: BotConfig): Promise<void> {
  const rows = consultPageRequestsPendingNotice(db);
  if (!rows.length) return;
  const target = cfg.admissionNotification;
  if (!target || !/^\d{17,20}$/.test(target.channelId) || !/^\d{17,20}$/.test(target.mentionUserId)) {
    throw new Error('GLAB_ADMISSION_CHANNEL_ID and GLAB_ADMISSION_MENTION_USER_ID are required');
  }
  const url = new URL(target.publicUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('GLAB_PUBLIC_URL must be a public HTTP URL');
  const channel = await client.channels.fetch(target.channelId);
  if (!channel || !channel.isTextBased() || !('send' in channel)) throw new Error('Admission channel is not writable');
  for (const row of rows) {
    if (!claimConsultPageNotice(db, row.user_id)) continue;
    const message = await channel.send({
      content: `<@${target.mentionUserId}> Consult ページへの参加申請がありました。GLab の「Consult ページ参加」で確認して、claude.ai から招待してください。\n${url.href}`,
      allowedMentions: { parse: [], users: [target.mentionUserId], roles: [], repliedUser: false },
    });
    markConsultPageNoticeSent(db, row.user_id, message.id);
  }
}
