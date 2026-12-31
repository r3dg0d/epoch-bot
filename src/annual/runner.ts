import { EmbedBuilder, type Guild } from 'discord.js';
import type { AppContext } from '../context.js';
import { featureEnabled } from '../features/permissions.js';
import { edition, editionYears, endOfDay, localDate, type Edition, type Prediction } from './data.js';
import { AnnualStore, calibration, score, STATUS_LABEL } from './store.js';
import { pct, siteUrl } from './views.js';

export const ANNUAL_SCHEDULE = {
  name: 'annual:daily',
  cron: '20 9 * * *',
  tz: 'America/Los_Angeles',
} as const;

const STOP = new Set(
  'about after against all also and any are been before being below between but can each end for from had has have how into its least more most new not off once one only other out over per than that the their then there these they this through under until was were what when which while who will with within year years 2026 2027 global major first public publicly at'.split(
    ' ',
  ),
);
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}$%]+/u)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );

/**
 * Headlines that may bear on a prediction. Deliberately strict and never decisive: a lead is a prompt for
 * staff to look, is not public and cannot change a status.
 */
export function matchLead(p: Prediction, headline: string): boolean {
  const h = words(headline);
  const tags = p.tags.filter((t) => {
    const parts = [...words(t)];
    return parts.length > 0 && parts.every((w) => h.has(w));
  }).length;
  const title = [...words(p.title)].filter((w) => h.has(w)).length;
  return (tags >= 2 && title >= 1) || title >= 3;
}

const monthName = (ym: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${ym}-15T00:00:00Z`),
  );
const previousMonth = (date: string) => {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

type ReportKind = 'monthly' | 'quarterly' | 'year-end' | 'final';
/** Which report is due on a local date, if any. Quarterly replaces that month's report, so members get one post. */
export function dueReport(e: Edition, date: string): { kind: ReportKind; key: string; since: string } | null {
  const [y, m, d] = date.split('-') as [string, string, string];
  const year = String(e.year);
  if (date === `${year}-12-31`) return { kind: 'year-end', key: 'year-end', since: `${year}-01` };
  if (date === `${e.year + 1}-02-01`) return { kind: 'final', key: 'final', since: `${year}-01` };
  if (y !== year || d !== '01' || m === '01') return null;
  const since = previousMonth(date);
  return ['04', '07', '10'].includes(m)
    ? { kind: 'quarterly', key: `quarterly-${since}`, since }
    : { kind: 'monthly', key: `monthly-${since}`, since };
}

export function reportEmbed(
  s: AnnualStore,
  e: Edition,
  guild: string,
  r: { kind: ReportKind; since: string },
  now: number,
): EmbedBuilder {
  const statuses = [...s.statuses(guild, e.year).values()];
  const whole = r.kind === 'year-end' || r.kind === 'final';
  const name = (id: string) => `[${e.byId.get(id)!.title}](${siteUrl(e, id)})`;
  const settled = statuses.filter((x) => !['pending', 'under_review'].includes(x.status));
  const recent = settled
    .filter((x) => whole || localDate(x.created_at, e.timezone).slice(0, 7) >= r.since)
    .sort((a, b) => b.created_at - a.created_at);
  const reviewing = statuses.filter((x) => x.status === 'under_review');
  const upcoming = e.predictions
    .filter((p) => {
      const at = endOfDay(p.deadline, e.timezone);
      return at > now && at < now + 45 * 864e5 && s.status(guild, e.year, p.id) === 'pending';
    })
    .slice(0, 5);
  const part = s.participation(guild, e.year);
  const embed = new EmbedBuilder()
    .setColor(0x22d3ee)
    .setTitle(
      r.kind === 'final'
        ? `${e.title}: final scorecard`
        : r.kind === 'year-end'
          ? `${e.title}: how did we do?`
          : `${e.title}: ${r.kind === 'quarterly' ? 'quarterly' : 'monthly'} update, ${monthName(r.since)}`,
    )
    .setURL(siteUrl(e))
    .setDescription(
      `**${settled.length}** of ${e.predictions.length} settled · **${reviewing.length}** under review · **${part.members}** member${part.members === 1 ? '' : 's'} forecasting` +
        (r.kind === 'year-end'
          ? '\n\nThe year is over, but the counting is not. Outcomes are checked against their sources through January, and the final scorecard follows. Nothing is scored on a guess.'
          : ''),
    )
    .setFooter({ text: 'EPOCH · Brier score: 0 is perfect, 0.25 is always saying 50%' });
  const add = (title: string, lines: string[]) => {
    if (lines.length) embed.addFields({ name: title, value: lines.join('\n').slice(0, 1024) });
  };
  add(
    whole ? 'Outcomes' : 'Settled this month',
    recent.slice(0, whole ? 8 : 6).map((x) => `**${STATUS_LABEL[x.status]}** · ${name(x.prediction_id)}`),
  );
  if (!whole)
    add(
      'Next deadlines',
      upcoming.map((p) => `${p.deadline} · ${name(p.id)}`),
    );
  if (r.kind !== 'monthly') {
    const rows = e.founders.map((f) => ({ f, r: s.founderRows(guild, e, f.key) }));
    add(
      'Founders',
      rows.map(({ f, r: x }) => {
        const v = score(x);
        return v.n
          ? `**${f.name}** · Brier ${v.brier!.toFixed(3)} · ${pct(v.accuracy)} on the right side of 50% · ${v.n} of ${f.count} scored`
          : `**${f.name}** · nothing scored yet`;
      }),
    );
    const all = rows.flatMap((x) => x.r);
    if (all.length >= 10)
      add('Calibration', [
        '```',
        ...calibration(all)
          .filter((b) => b.n)
          .map(
            (b) =>
              `${String(b.band * 10).padStart(2)}–${String(b.band * 10 + 10).padEnd(3)}% ${'█'.repeat(Math.round(b.observed! * 16)).padEnd(16, '░')} ${pct(b.observed)} (${b.n})`,
          ),
        '```',
      ]);
    add(
      'Leaderboard',
      s
        .leaderboard(guild, e)
        .slice(0, 5)
        .map(
          (x, k) =>
            `**${k + 1}.** ${x.user ? (s.isAnonymous(guild, x.user) ? 'Anonymous member' : `<@${x.user}>`) : x.name} · ${x.brier!.toFixed(3)} · ${x.n} scored`,
        ),
    );
  }
  return embed;
}

/** One pass a day. Every post is claimed in the database first, so restarts and retries never repeat one. */
export class AnnualRunner {
  constructor(
    private readonly ctx: AppContext,
    private readonly now: () => number = Date.now,
  ) {}

  async tick(): Promise<void> {
    for (const year of editionYears()) {
      const e = edition(year);
      const s = new AnnualStore(this.ctx.db, this.now);
      s.verifyBaseline(e);
      for (const guild of this.ctx.client.guilds.cache.values()) {
        // An edition is live in a server only once its announcement has gone out there.
        const thread = s.receipt(guild.id, year, 'thread');
        if (thread?.phase !== 'sent' || !featureEnabled(this.ctx.db, guild.id, 'forecasts')) continue;
        if (this.now() > endOfDay(`${year + 1}-03-01`, e.timezone)) continue;
        try {
          const reviews = s.openReviews(guild.id, e);
          const leads = this.leads(guild.id, e, s);
          if (reviews.length || leads)
            this.ctx.log.info(
              { guildId: guild.id, year, reviews: reviews.length, leads },
              'annual forecast check',
            );
          await this.report(guild, e, s, thread.message_id!);
        } catch (err) {
          this.ctx.log.error({ err, guildId: guild.id, year }, 'annual forecast pass failed');
        }
      }
    }
  }

  /** Match the last two days of collected research and news. Internal leads only. */
  leads(guild: string, e: Edition, s: AnnualStore): number {
    const items = this.ctx.db.all<{ title: string; url: string }>(
      'SELECT title, url FROM ein_items WHERE guild_id = ? AND created_at > ? ORDER BY id DESC LIMIT 1500',
      [guild, this.now() - 2 * 864e5],
    );
    const open = e.predictions.filter((p) => s.isOpen(guild, e, p));
    let added = 0;
    for (const p of open) {
      let n = 0;
      for (const it of items)
        if (
          n < 3 &&
          it.url.startsWith('https://') &&
          matchLead(p, it.title) &&
          s.addEvidence(guild, e.year, p.id, {
            kind: 'lead',
            url: it.url,
            title: it.title.slice(0, 200),
            by: null,
          })
        ) {
          n++;
          added++;
        }
    }
    return added;
  }

  private async report(guild: Guild, e: Edition, s: AnnualStore, threadId: string) {
    // Look back three days so a report is late rather than lost if the bot was offline.
    const due = [0, 1, 2, 3]
      .map((n) => dueReport(e, localDate(this.now() - n * 864e5, e.timezone)))
      .find((r) => r && !s.receipt(guild.id, e.year, r.key));
    if (!due) return;
    const announce =
      due.kind === 'year-end' ? this.ctx.store.channelId(guild.id, 'announcements') : undefined;
    const channel = await guild.channels.fetch(announce ?? threadId);
    if (!channel?.isSendable()) throw new Error('The forecast report channel is unavailable.');
    const embed = reportEmbed(s, e, guild.id, due, this.now());
    if (!s.claim(guild.id, e.year, due.key, channel.id)) return;
    const m = await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
      nonce: `annual-${e.year}-${due.key}`.slice(0, 25),
      enforceNonce: true,
    });
    s.sent(guild.id, e.year, due.key, m.id);
  }
}
