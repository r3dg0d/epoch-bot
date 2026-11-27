/** Assembles Observatory and forecast views from the tracker store and forecasts (shared by commands and menus). */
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

/** Refresh the public question card after a prediction or resolution (best effort, EPOCH's own message only). */
export async function refreshCard(ctx: AppContext, q: Question): Promise<void> {
  if (!q.channel_id || !q.message_id) return;
  const fresh = ctx.forecasts.get(q.id);
  if (!fresh) return;
  await ctx.community
    .edit(q.guild_id, q.channel_id, q.message_id, { ...card(ctx, fresh), allowedMentions: { parse: [] } })
    .catch(() => undefined);
}
