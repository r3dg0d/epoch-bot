import { featureEnabled } from '../features/permissions.js';
/** Assembles Observatory and forecast views from the tracker store and forecasts (shared by commands and menus). */
import type { EmbedBuilder, Message } from 'discord.js';
import type { AppContext } from '../context.js';
import { parseJson } from '../database/db.js';
import type { MilestoneRow } from '../research/trackers.js';
import {
  observatoryOverview,
  questionCard,
  technologyView,
  timelineView,
  type TrackerSummary,
  type View,
} from './render.js';
import type { Question } from './service.js';

const emptyMix = (): TrackerSummary['mix'] => ({ milestone: 0, supporting: 0, contradicting: 0, setback: 0 });

function mixFor(ctx: AppContext, trackerId: number): { mix: TrackerSummary['mix']; total: number } {
  const mix = emptyMix();
  let total = 0;
  for (const r of ctx.db.all<{ kind: MilestoneRow['kind']; n: number }>(
    'SELECT kind, COUNT(*) AS n FROM ein_tracker_milestones WHERE tracker_id = ? GROUP BY kind',
    [trackerId],
  )) {
    mix[r.kind] = r.n;
    total += r.n;
  }
  return { mix, total };
}

export function overview(ctx: AppContext, guildId: string): View {
  const tr = ctx.intelligence.pipeline.trackers;
  tr.ensure(guildId);
  const counts = ctx.forecasts.countsByTracker(guildId);
  const items: TrackerSummary[] = tr
    .list(guildId)
    .map((t) => {
      const { mix, total } = mixFor(ctx, t.id);
      return { tracker: t, milestones: total, mix, openForecasts: counts.get(t.slug) ?? 0 };
    })
    // Most documented first, then most recently updated, then name.
    .sort(
      (a, b) =>
        b.milestones - a.milestones ||
        (b.tracker.last_update ?? 0) - (a.tracker.last_update ?? 0) ||
        a.tracker.name.localeCompare(b.tracker.name),
    );
  const indexed =
    ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ?', [guildId])?.n ?? 0;
  const open = [...counts.values()].reduce((a, b) => a + b, 0);
  return observatoryOverview(items, { items: indexed, forecasts: open });
}

export function technology(ctx: AppContext, guildId: string, slug: string): View | null {
  const tr = ctx.intelligence.pipeline.trackers;
  tr.ensure(guildId);
  const t = tr.get(guildId, slug);
  if (!t) return null;
  const forecasts = ctx.forecasts
    .list(guildId, { status: ['open', 'closed'], tracker: slug, limit: 5 })
    .map((q) => ({ q, agg: ctx.forecasts.aggregate(q.id) }));
  return technologyView(
    t,
    tr.milestones(t.id, 8),
    mixFor(ctx, t.id).mix,
    parseJson<string[]>(t.limitations, []),
    forecasts,
    tr.list(guildId),
    ctx.cfg.intelligence.briefingTimezone,
  );
}

export function timeline(ctx: AppContext, guildId: string, slug: string): View | null {
  const tr = ctx.intelligence.pipeline.trackers;
  const t = tr.get(guildId, slug);
  if (!t) return null;
  return timelineView(
    t,
    tr.milestones(t.id, 50),
    tr.versions(t.id, 30),
    ctx.cfg.intelligence.briefingTimezone,
  );
}

export function card(ctx: AppContext, q: Question): View {
  const tracker = q.tracker_slug
    ? (ctx.intelligence.pipeline.trackers.get(q.guild_id, q.tracker_slug) ?? null)
    : null;
  return questionCard(
    q,
    ctx.forecasts.aggregate(q.id),
    tracker,
    q.status === 'resolved' ? ctx.forecasts.scores(q.id) : [],
  );
}

/** Try the current revision now. A failed edit remains pending for the scheduler. */
export async function refreshCard(ctx: AppContext, q: Question): Promise<void> {
  await ctx.mutex.run(`forecast-card:${q.id}`, async () => {
    const fresh = ctx.forecasts.get(q.id);
    if (!fresh?.channel_id || !fresh.message_id || fresh.card_revision <= fresh.card_synced_revision) return;
    const { guild_id, channel_id, message_id, card_revision } = fresh;
    try {
      const changed = await ctx.community.edit(guild_id, channel_id, message_id, {
        ...card(ctx, fresh),
        allowedMentions: { parse: [] },
      });
      if (changed) {
        ctx.forecasts.markCardSynced(q.id, message_id, card_revision);
        return;
      }
    } catch (err) {
      ctx.log.warn({ err, questionId: q.id }, 'forecast card refresh failed');
    }
    ctx.forecasts.deferCardUpdate(q.id, message_id);
  });
}

/** Close due questions and process persisted refreshes, including those queued by commands. */
export async function syncForecastCards(ctx: AppContext): Promise<void> {
  ctx.forecasts.closeDue();
  for (const q of ctx.forecasts.pendingCardUpdates()) {
    if (!featureEnabled(ctx.db, q.guild_id, 'forecasts')) continue;
    await refreshCard(ctx, q);
    if (q.thread_pending) await ctx.mutex.run(`forecast-card:${q.id}`, () => ensureDiscussion(ctx, q.id));
  }
}

async function ensureDiscussion(ctx: AppContext, id: number, posted?: Message): Promise<string | null> {
  const q = ctx.forecasts.get(id);
  if (!q?.message_id || !q.channel_id || !q.thread_pending) return q?.thread_id ?? null;
  if (!ctx.settings.get(q.guild_id).community.forecasts.threads) {
    ctx.forecasts.finishDiscussion(id, q.message_id, null);
    return null;
  }

  let created = false;
  try {
    const guild = await ctx.client.guilds.fetch(q.guild_id);
    const ch = await guild.channels.fetch(q.channel_id);
    if (!ch?.isSendable() || !('threads' in ch)) {
      ctx.forecasts.finishDiscussion(id, q.message_id, null);
      return null;
    }
    const msg = posted ?? (await ch.messages.fetch({ message: q.message_id, force: true }));
    // A public thread created from a message shares the message snowflake.
    let thread = msg.thread;
    if (!thread && msg.hasThread) {
      const existing = await guild.channels.fetch(q.message_id);
      if (!existing?.isThread()) throw new Error('Forecast discussion thread is unavailable');
      thread = existing;
    }
    if (!thread) {
      thread = await msg.startThread({
        name: `#${q.id} · ${q.title}`.replace(/[\n\r]/g, ' ').slice(0, 100),
        autoArchiveDuration: 10_080,
        reason: 'EPOCH forecast discussion',
      });
      created = true;
    }
    ctx.forecasts.finishDiscussion(id, q.message_id, thread.id);
    if (created)
      await thread
        .send({
          content: `Discuss question **#${q.id}** here — share evidence and reasoning. Predict with the button on the card (or \`/predict make question:${q.id}\`); you can update your forecast until it closes.`,
          allowedMentions: { parse: [] },
        })
        .catch((err: unknown) => ctx.log.warn({ err, questionId: id }, 'forecast discussion welcome failed'));
    return thread.id;
  } catch (err) {
    ctx.forecasts.deferCardUpdate(id, q.message_id);
    ctx.log.warn({ err, questionId: id }, 'forecast discussion creation failed');
    return null;
  }
}

/** Publish the card and persist its message ID before attempting the optional discussion thread. */
export async function publishQuestion(
  ctx: AppContext,
  q: Question,
  fallbackChannelId: string | null = null,
): Promise<{ channelId: string; messageId: string; threadId: string | null } | null> {
  return ctx.mutex.run(`forecast-card:${q.id}`, async () => {
    const fresh = ctx.forecasts.get(q.id);
    if (!fresh || fresh.status !== 'open') return null;
    const cfg = ctx.settings.get(q.guild_id).community.forecasts;
    const guild = await ctx.client.guilds.fetch(q.guild_id);
    if (fresh.channel_id && fresh.message_id) {
      try {
        const existing = await guild.channels.fetch(fresh.channel_id);
        if (existing?.isSendable()) {
          const msg = await existing.messages.fetch({ message: fresh.message_id, force: true });
          return {
            channelId: fresh.channel_id,
            messageId: msg.id,
            threadId: await ensureDiscussion(ctx, q.id, msg),
          };
        }
      } catch (err) {
        // Only a confirmed deletion permits reposting an already registered card.
        if (![10003, 10008].includes((err as { code: number }).code)) throw err;
      }
    }
    const channelId = ctx.store.channelId(q.guild_id, cfg.channel) ?? fallbackChannelId;
    if (!channelId) return null;
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    if (!ch?.isSendable() || !('messages' in ch)) return null;
    const msg = await ch.send({
      ...card(ctx, fresh),
      allowedMentions: { parse: [] },
      nonce: `forecast-${q.id}`,
      enforceNonce: true,
    });
    ctx.forecasts.setMessage(q.id, channelId, msg.id, cfg.threads && 'threads' in ch);
    const threadId = await ensureDiscussion(ctx, q.id, msg);
    return { channelId, messageId: msg.id, threadId };
  });
}

/** One short line in the question's thread when it is resolved or annulled (never mentions anyone). */
export async function notifyThread(
  ctx: AppContext,
  q: Question,
  text: string,
  embed?: EmbedBuilder,
): Promise<void> {
  if (!q.thread_id) return;
  const guild = await ctx.client.guilds.fetch(q.guild_id).catch(() => null);
  const t = await guild?.channels.fetch(q.thread_id).catch(() => null);
  if (t?.isThread()) {
    if (t.archived) await t.setArchived(false).catch(() => undefined);
    await t
      .send({ content: text, ...(embed ? { embeds: [embed] } : {}), allowedMentions: { parse: [] } })
      .catch(() => undefined);
  }
}
