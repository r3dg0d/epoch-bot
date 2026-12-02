import { createHash } from 'node:crypto';
import type { AppContext } from '../context.js';
import { canRead, communityDestination, jump, questionAudienceFits, toolChannels } from './communityTools.js';
import { channelIssues, featureEnabled } from './permissions.js';
import { sanitizeInline, truncate } from '../services/embeds.js';
import { DAY } from './researchTools.js';

interface Reminder {
  id: number;
  guild_id: string;
  user_id: string;
  channel_id: string;
  message_id: string;
  attempts: number;
}

export async function deliverReminders(ctx: AppContext, now: number) {
  const { db } = ctx;
  db.run("UPDATE followup_reminders SET status = 'uncertain' WHERE status = 'sending' AND next_attempt < ?", [
    now - 10 * 60_000,
  ]);
  db.run("DELETE FROM followup_reminders WHERE status IN ('sent','failed','uncertain') AND due_at < ?", [
    now - 90 * DAY,
  ]);
  const due = db.all<Reminder>(
    `SELECT r.* FROM followup_reminders r
    LEFT JOIN feature_switches f ON f.guild_id = r.guild_id AND f.feature = 'community'
    WHERE r.status = 'pending' AND r.next_attempt <= ? AND COALESCE(f.enabled, 1) = 1 ORDER BY r.next_attempt LIMIT 15`,
    [now],
  );
  for (const r of due) {
    const claimed = db.run(
      "UPDATE followup_reminders SET status = 'sending', attempts = attempts + 1, next_attempt = ? WHERE id = ? AND status = 'pending'",
      [now, r.id],
    );
    if (!claimed.changes) continue;
    let sending = false;
    try {
      const guild = ctx.client.guilds.cache.get(r.guild_id);
      const member = await guild?.members.fetch({ user: r.user_id, force: true });
      const ch = await guild?.channels.fetch(r.channel_id);
      if (!member || !ch?.isTextBased() || !('messages' in ch) || !(await canRead(ch, member))) {
        db.run("UPDATE followup_reminders SET status = 'failed' WHERE id = ?", [r.id]);
        continue;
      }
      const message = await ch.messages.fetch({ message: r.message_id, force: true });
      if (!db.get("SELECT 1 FROM followup_reminders WHERE id = ? AND status = 'sending'", [r.id])) continue;
      if (!featureEnabled(db, r.guild_id, 'community')) {
        db.run("UPDATE followup_reminders SET status = 'pending' WHERE id = ?", [r.id]);
        continue;
      }
      sending = true;
      await member.send({
        content: `EPOCH follow-up reminder\n<${message.url}>`,
        allowedMentions: { parse: [] },
      });
      db.run("UPDATE followup_reminders SET status = 'sent' WHERE id = ?", [r.id]);
    } catch (err) {
      const code = (err as { code?: number }).code;
      const terminal = code !== undefined && [10003, 10007, 10008, 50001, 50007, 50013].includes(code);
      const status = terminal ? 'failed' : sending ? 'uncertain' : r.attempts >= 2 ? 'failed' : 'pending';
      db.run('UPDATE followup_reminders SET status = ?, next_attempt = ? WHERE id = ?', [
        status,
        now + 15 * 60_000,
        r.id,
      ]);
      ctx.log.debug({ err, reminderId: r.id, status }, 'reminder delivery did not complete');
    }
  }
}

export async function postCommunityRoundup(ctx: AppContext, gid: string, scheduledAt: number) {
  if (!featureEnabled(ctx.db, gid, 'community')) return;
  const guild = ctx.client.guilds.cache.get(gid);
  if (!guild) return;
  for (const tool of ['project-roundup', 'question-roundup'] as const) {
    const [destination] = toolChannels(ctx.db, gid, tool);
    if (!destination) continue;
    const ch = await guild.channels.fetch(destination).catch(() => null);
    if (
      !ch?.isSendable() ||
      ch.isThread() ||
      channelIssues(ch, 'post').length ||
      !communityDestination(ch, ctx.store.roleId(gid, 'verified'))
    )
      continue;
    const lines: string[] = [];
    if (tool === 'project-roundup') {
      const projects = ctx.db.all<{ id: number; title: string; help: string; detail: string | null }>(
        `SELECT p.id, p.title, p.help, (SELECT detail FROM community_project_milestones
          WHERE project_id = p.id ORDER BY id DESC LIMIT 1) AS detail
         FROM community_projects p WHERE p.guild_id = ? AND p.active = 1
         ORDER BY MAX(p.created_at, COALESCE((SELECT MAX(created_at) FROM community_project_milestones WHERE project_id = p.id), 0)) DESC
         LIMIT 8`,
        [gid],
      );
      for (const p of projects)
        lines.push(
          `#${p.id} · **${sanitizeInline(p.title)}**\nHelp wanted: ${truncate(sanitizeInline(p.help), 160)}${p.detail ? `\nLatest milestone: ${truncate(sanitizeInline(p.detail), 160)}` : ''}`,
        );
    } else {
      const questions = ctx.db.all<{ thread_id: string; title: string }>(
        'SELECT thread_id, title FROM community_questions WHERE guild_id = ? AND answer_id IS NULL AND created_at <= ? ORDER BY created_at LIMIT 30',
        [gid, scheduledAt - DAY],
      );
      for (const q of questions) {
        const thread = await guild.channels.fetch(q.thread_id).catch(() => null);
        if (!thread?.isThread() || thread.archived || thread.locked || !questionAudienceFits(thread, ch))
          continue;
        lines.push(`• [Open question](${jump(gid, q.thread_id)}) · ${sanitizeInline(q.title)}`);
        if (lines.length === 8) break;
      }
    }
    if (!lines.length) continue;
    const nonce = createHash('sha256').update(`${tool}:${gid}:${scheduledAt}`).digest('hex').slice(0, 24);
    try {
      await ch.send({
        embeds: [
          {
            title:
              tool === 'project-roundup' ? 'Community project roundup' : 'Unanswered community questions',
            description: truncate(lines.join('\n\n'), 3900),
            footer: {
              text:
                tool === 'project-roundup'
                  ? 'Use /project show for details'
                  : 'Help answer a question in its thread',
            },
          },
        ],
        nonce,
        enforceNonce: true,
        allowedMentions: { parse: [] },
      });
    } catch (err) {
      ctx.log.warn({ err, guildId: gid, tool }, 'community roundup delivery failed');
    }
  }
}
