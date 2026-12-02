import {
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
  PermissionFlagsBits as P,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { featureEnabled } from './permissions.js';

/**
 * Mirror EPOCH's own dates into native Discord scheduled events, so they appear in members' event
 * lists and Discord sends its own reminders: forecast close dates and Case-of-the-week reveals.
 */
const HOUR = 3_600_000;
const HORIZON = 60 * 24 * HOUR;
const MAX_CREATES_PER_RUN = 5;

export interface DesiredEvent {
  source: 'forecast' | 'weekly';
  sourceId: string;
  name: string;
  description: string;
  start: number;
  location: string;
}

/** Events that should exist right now, from the database alone (pure, testable). */
export function desiredEvents(db: Database, guildId: string, now: number): DesiredEvent[] {
  const out: DesiredEvent[] = [];
  if (featureEnabled(db, guildId, 'forecasts')) {
    for (const q of db.all<{
      id: number;
      title: string;
      criteria: string;
      close_at: number;
      channel_id: string | null;
      message_id: string | null;
    }>(
      `SELECT id, title, criteria, close_at, channel_id, message_id FROM forecast_questions
       WHERE guild_id = ? AND status = 'open' AND close_at > ? AND close_at < ? ORDER BY close_at LIMIT 40`,
      [guildId, now + 10 * 60_000, now + HORIZON],
    ))
      out.push({
        source: 'forecast',
        sourceId: String(q.id),
        name: `Forecast closes: ${q.title}`.slice(0, 100),
        description:
          `${q.criteria}`.slice(0, 900) +
          `\n\nAdd or update your probability with /predict make before it closes.`,
        start: q.close_at,
        location:
          q.channel_id && q.message_id
            ? `https://discord.com/channels/${guildId}/${q.channel_id}/${q.message_id}`
            : 'In #predictions',
      });
  }
  if (featureEnabled(db, guildId, 'community')) {
    for (const w of db.all<{
      posted_at: number;
      reveal_at: number;
      channel_id: string;
      thread_id: string | null;
      message_id: string;
    }>(
      `SELECT posted_at, reveal_at, channel_id, thread_id, message_id FROM explore_weekly
       WHERE guild_id = ? AND revealed_at IS NULL AND reveal_at > ?`,
      [guildId, now + 10 * 60_000],
    ))
      out.push({
        source: 'weekly',
        sourceId: String(w.posted_at),
        name: 'Case of the week: the answer',
        description:
          'EPOCH reveals the answer to this week’s case in its discussion thread. Post your reasoning before then.',
        start: w.reveal_at,
        location: `https://discord.com/channels/${guildId}/${w.thread_id ?? w.channel_id}`,
      });
  }
  return out;
}

export async function syncScheduledEvents(
  ctx: AppContext,
  guildId: string,
  now: number,
): Promise<{ created: number; removed: number }> {
  const guild = await ctx.client.guilds.fetch(guildId);
  const me = await guild.members.fetchMe();
  if (!me.permissions.has(P.ManageEvents)) return { created: 0, removed: 0 };
  const want = new Map(desiredEvents(ctx.db, guildId, now).map((e) => [`${e.source}:${e.sourceId}`, e]));
  const links = ctx.db.all<{ source: string; source_id: string; event_id: string }>(
    'SELECT source, source_id, event_id FROM scheduled_event_links WHERE guild_id = ?',
    [guildId],
  );
  let removed = 0;
  for (const l of links) {
    const key = `${l.source}:${l.source_id}`;
    const event = await guild.scheduledEvents.fetch(l.event_id).catch(() => null);
    const desired = want.get(key);
    const stale = !event || event.status !== GuildScheduledEventStatus.Scheduled;
    if (desired && !stale && event.scheduledStartTimestamp === desired.start) {
      want.delete(key);
      continue;
    }
    // The source closed, moved or was cancelled: drop the old event and let a fresh one be created.
    if (event && event.status === GuildScheduledEventStatus.Scheduled) {
      await event.delete().catch(() => undefined);
      removed++;
    }
    ctx.db.run('DELETE FROM scheduled_event_links WHERE guild_id = ? AND source = ? AND source_id = ?', [
      guildId,
      l.source,
      l.source_id,
    ]);
  }
  let created = 0;
  for (const e of want.values()) {
    if (created >= MAX_CREATES_PER_RUN) break;
    try {
      const event = await guild.scheduledEvents.create({
        name: e.name,
        description: e.description,
        scheduledStartTime: e.start,
        scheduledEndTime: e.start + HOUR,
        privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        entityType: GuildScheduledEventEntityType.External,
        entityMetadata: { location: e.location.slice(0, 100) },
        reason: 'EPOCH: scheduled event sync',
      });
      ctx.db.run(
        'INSERT OR REPLACE INTO scheduled_event_links (guild_id, source, source_id, event_id) VALUES (?, ?, ?, ?)',
        [guildId, e.source, e.sourceId, event.id],
      );
      created++;
    } catch (err) {
      ctx.log.warn(
        { err: (err as Error).message, guildId, source: e.source },
        'scheduled event create failed',
      );
      break;
    }
  }
  return { created, removed };
}
