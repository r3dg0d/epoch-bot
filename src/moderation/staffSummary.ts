import type { EmbedBuilder } from 'discord.js';
import { logTo, ok } from '../commands/util.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { field } from '../services/embeds.js';

/** A weekly, staff-only snapshot of moderation work. Counts only; no message content. */
const WEEK = 7 * 864e5;

export interface StaffSummary {
  since: number;
  /** Non-automated cases per moderator, most first. */
  byModerator: { moderatorId: string; cases: number }[];
  /** All cases this week by action, including EPOCH's automated ones. */
  byAction: Record<string, number>;
  automated: number;
  reverted: number;
  openDetentions: { userId: string; caseNumber: number; since: number }[];
  openAppeals: number;
  openReviews: Record<string, number>;
}

export function buildStaffSummary(db: Database, guildId: string, now: number): StaffSummary {
  const since = now - WEEK;
  const cases = db.all<{
    action: string;
    moderator_id: string;
    automated: number;
    reverted_at: number | null;
  }>(
    'SELECT action, moderator_id, automated, reverted_at FROM mod_cases WHERE guild_id = ? AND created_at > ?',
    [guildId, since],
  );
  const perMod = new Map<string, number>();
  const byAction: Record<string, number> = {};
  let automated = 0;
  let reverted = 0;
  for (const c of cases) {
    byAction[c.action] = (byAction[c.action] ?? 0) + 1;
    if (c.reverted_at) reverted++;
    if (c.automated) automated++;
    else perMod.set(c.moderator_id, (perMod.get(c.moderator_id) ?? 0) + 1);
  }
  const openReviews: Record<string, number> = {};
  for (const r of db.all<{ kind: string; n: number }>(
    "SELECT kind, COUNT(*) AS n FROM review_queue WHERE guild_id = ? AND status = 'open' GROUP BY kind",
    [guildId],
  ))
    openReviews[r.kind] = r.n;
  return {
    since,
    byModerator: [...perMod]
      .map(([moderatorId, n]) => ({ moderatorId, cases: n }))
      .sort((a, b) => b.cases - a.cases),
    byAction,
    automated,
    reverted,
    openDetentions: db
      .all<{ user_id: string; case_number: number; detained_at: number }>(
        'SELECT user_id, case_number, detained_at FROM moderation_detentions WHERE guild_id = ? AND released_at IS NULL ORDER BY detained_at',
        [guildId],
      )
      .map((d) => ({ userId: d.user_id, caseNumber: d.case_number, since: d.detained_at })),
    openAppeals:
      db.get<{ n: number }>("SELECT COUNT(*) AS n FROM appeals WHERE guild_id = ? AND status = 'open'", [
        guildId,
      ])?.n ?? 0,
    openReviews,
  };
}

const days = (ms: number) => Math.max(0, Math.floor(ms / 864e5));

export function staffSummaryEmbed(ctx: AppContext, s: StaffSummary, now: number): EmbedBuilder {
  const total = Object.values(s.byAction).reduce((a, b) => a + b, 0);
  const e = ok(
    ctx,
    'Weekly staff summary',
    total
      ? `${total} case${total === 1 ? '' : 's'} in the last 7 days (${s.automated} automated, ${s.reverted} reverted).`
      : 'No moderation cases in the last 7 days.',
  );
  field(
    e,
    'By moderator',
    s.byModerator
      .slice(0, 15)
      .map((m) => `<@${m.moderatorId}> · ${m.cases}`)
      .join('\n'),
  );
  field(
    e,
    'By action',
    Object.entries(s.byAction)
      .sort((a, b) => b[1] - a[1])
      .map(([a, n]) => `${a} · ${n}`)
      .join('\n'),
    true,
  );
  field(
    e,
    'Open detentions',
    s.openDetentions.length
      ? s.openDetentions
          .slice(0, 10)
          .map((d) => `<@${d.userId}> · case #${d.caseNumber} · ${days(now - d.since)}d`)
          .join('\n')
      : 'None',
    true,
  );
  const reviews = Object.entries(s.openReviews)
    .map(([k, n]) => `${k} · ${n}`)
    .join('\n');
  field(
    e,
    'Waiting on staff',
    `Appeals · ${s.openAppeals}${reviews ? `\n${reviews}` : ''}\nUse \`/review list\` to work through them.`,
  );
  return e.setFooter({ text: 'Counts only. Turn off with /config moderation staff-summary:false' });
}

/** Post to #staff-chat (else #moderation-logs) unless the server turned it off. */
export async function postStaffSummary(ctx: AppContext, guildId: string, now: number): Promise<boolean> {
  if (ctx.settings.get(guildId).moderation.staffSummary === false) return false;
  const key = ctx.store.channelId(guildId, 'staff-chat') ? 'staff-chat' : 'moderation-logs';
  if (!ctx.store.channelId(guildId, key)) return false;
  await logTo(ctx, guildId, key, staffSummaryEmbed(ctx, buildStaffSummary(ctx.db, guildId, now), now));
  return true;
}
