/**
 * /observatory — the EPOCH Observatory: a front end over the Intelligence Network's research trackers
 * (status from sourced developments, evidence mix, limitations) and the community forecasts tied to them.
 * /predict — EPOCH Forecasts: Brier-scored community predictions, reputation only.
 */
import {
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type SlashCommandStringOption,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { AppContext } from '../context.js';
import {
  card,
  notifyThread,
  overview,
  publishQuestion,
  refreshCard,
  technology,
  timeline,
} from '../forecast/observatory.js';
import { leaderboardView } from '../forecast/render.js';
import { UNINFORMED_BRIER } from '../forecast/scoring.js';
import { validateUrl } from '../community/socials.js';
import { atLeast } from '../security/authz.js';
import { relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, ok, reply, replyError } from './util.js';

const trackerOpt = (required: boolean) => (o: SlashCommandStringOption) =>
  o.setName('technology').setDescription('Technology tracker').setRequired(required).setAutocomplete(true);

async function trackerChoices(ctx: AppContext, i: AutocompleteInteraction<'cached'>) {
  const q = i.options.getFocused().toLowerCase();
  const tr = ctx.intelligence.pipeline.trackers;
  tr.ensure(i.guildId);
  await i.respond(
    tr
      .list(i.guildId)
      .filter((t) => t.name.toLowerCase().includes(q) || t.slug.includes(q))
      .slice(0, 25)
      .map((t) => ({ name: t.name, value: t.slug })),
  );
}

export const observatoryCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('observatory')
    .setDescription('EPOCH Observatory: humanity’s technological progress, from sourced research')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('overview').setDescription('Every tracked technology at a glance'))
    .addSubcommand((s) =>
      s
        .setName('technology')
        .setDescription('Status, evidence, limitations and forecasts for one technology')
        .addStringOption(trackerOpt(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('timeline')
        .setDescription('Documented developments over time')
        .addStringOption(trackerOpt(true)),
    )
    .toJSON(),
  autocomplete: trackerChoices,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const v =
      sub === 'overview'
        ? overview(ctx, i.guildId)
        : sub === 'technology'
          ? technology(ctx, i.guildId, i.options.getString('technology', true))
          : timeline(ctx, i.guildId, i.options.getString('technology', true));
    if (!v) return replyError(ctx, i, 'Unknown technology.');
    return i.reply({ ...v, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  },
};

// ── /predict ─────────────────────────────────────────────────────────────────

/** "2030-01-01" or "2030-01-01 18:00" → epoch ms (UTC). */
export function parseCloseDate(raw: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 23), Number(m[5] ?? 59));
  const d = new Date(t);
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? t : null;
}

const qid = (s: SlashCommandSubcommandBuilder) =>
  s.addIntegerOption((o) =>
    o.setName('question').setDescription('Question number').setRequired(true).setMinValue(1),
  );

export const predictCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('predict')
    .setDescription('EPOCH Forecasts: predict the future, scored for calibration (no money)')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s.setName('list').setDescription('Open forecast questions').addStringOption(trackerOpt(false)),
    )
    .addSubcommand((s) => qid(s.setName('view').setDescription('One question, with the community forecast')))
    .addSubcommand((s) =>
      qid(s.setName('make').setDescription('Make or update your prediction')).addIntegerOption((o) =>
        o
          .setName('probability')
          .setDescription('Your probability of YES, 1–99 %')
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(99),
      ),
    )
    .addSubcommand((s) =>
      s.setName('leaderboard').setDescription('Best-calibrated forecasters (Brier score)'),
    )
    .addSubcommand((s) => s.setName('mine').setDescription('Your forecasts and score'))
    .addSubcommand((s) =>
      s
        .setName('create')
        .setDescription('[Staff] Create a forecast question (posted in #predictions with a thread)')
        .addStringOption((o) =>
          o
            .setName('question')
            .setDescription('Yes/no question ending in "?"')
            .setRequired(true)
            .setMinLength(10)
            .setMaxLength(200),
        )
        .addStringOption((o) =>
          o
            .setName('criteria')
            .setDescription('Exactly what counts as YES, and which source decides')
            .setRequired(true)
            .setMinLength(20)
            .setMaxLength(1000),
        )
        .addStringOption((o) =>
          o
            .setName('closes')
            .setDescription('Close date, YYYY-MM-DD (UTC end of day) or YYYY-MM-DD HH:MM')
            .setRequired(true),
        )
        .addStringOption(trackerOpt(false)),
    )
    .addSubcommand((s) =>
      qid(s.setName('post').setDescription('[Staff] Post an existing question card (in #predictions)')),
    )
    .addSubcommand((s) =>
      qid(s.setName('resolve').setDescription('[Staff] Resolve a question against a cited source'))
        .addStringOption((o) =>
          o
            .setName('outcome')
            .setDescription('Outcome')
            .setRequired(true)
            .addChoices({ name: 'YES', value: 'yes' }, { name: 'NO', value: 'no' }),
        )
        .addStringOption((o) =>
          o
            .setName('source')
            .setDescription('https:// link that settles it')
            .setRequired(true)
            .setMaxLength(512),
        )
        .addStringOption((o) => o.setName('note').setDescription('Short explanation').setMaxLength(300)),
    )
    .addSubcommand((s) =>
      qid(
        s
          .setName('annul')
          .setDescription('[Staff] Void a question that cannot be resolved fairly (unscored)'),
      ).addStringOption((o) => o.setName('reason').setDescription('Why').setRequired(true).setMaxLength(300)),
    )
    .toJSON(),
  autocomplete: trackerChoices,
  async execute(ctx, i, who) {
    const gid = i.guildId;
    const sub = i.options.getSubcommand();
    const fc = ctx.forecasts;
    fc.closeDue();
    const getQ = () => {
      const q = fc.get(i.options.getInteger('question', true));
      return q && q.guild_id === gid ? q : null;
    };
    try {
      switch (sub) {
        case 'list': {
          const tracker = i.options.getString('technology');
          const qs = fc.list(gid, { status: ['open'], ...(tracker ? { tracker } : {}), limit: 15 });
          const e = ok(
            ctx,
            '◈ EPOCH FORECASTS · OPEN QUESTIONS',
            qs.length
              ? qs
                  .map((q) => {
                    const a = fc.aggregate(q.id);
                    return `**#${q.id}** ${truncate(sanitizeInline(q.title), 140)}\n${a.median === null ? 'no predictions yet' : `community **${Math.round(a.median * 100)}%** (${a.forecasters})`} · closes ${relTime(q.close_at)}`;
                  })
                  .join('\n\n')
              : 'No open questions yet.',
          ).setFooter({
            text: 'Predict with /predict make or the button on a question · Brier-scored, no money',
          });
          return reply(i, e);
        }
        case 'view': {
          const q = getQ();
          if (!q) return replyError(ctx, i, 'Unknown question.');
          return i.reply({ ...card(ctx, q), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
        case 'make': {
          const q = getQ();
          if (!q) return replyError(ctx, i, 'Unknown question.');
          const rl = ctx.limiter.hit(`predict:${gid}:${i.user.id}`, 20, 3_600_000);
          if (!rl.ok)
            return replyError(ctx, i, 'You are updating predictions very quickly — try again later.');
          const p = i.options.getInteger('probability', true) / 100;
          const r = fc.predict(q.id, i.user.id, p);
          if (!r.ok) return replyError(ctx, i, r.reason);
          await refreshCard(ctx, q);
          return reply(
            i,
            ok(
              ctx,
              `Prediction recorded · #${q.id}`,
              `**${Math.round(p * 100)}%** YES${r.previous !== null ? ` (was ${Math.round(r.previous * 100)}%)` : ''}. You can update it until the question closes.`,
            ),
          );
        }
        case 'leaderboard': {
          const resolved = ctx.db.get<{ q: number; f: number }>(
            'SELECT COUNT(DISTINCT question_id) AS q, COUNT(DISTINCT user_id) AS f FROM forecast_scores WHERE guild_id = ?',
            [gid],
          );
          const v = leaderboardView(fc.leaderboard(gid), {
            questions: resolved?.q ?? 0,
            forecasters: resolved?.f ?? 0,
          });
          return i.reply({ ...v, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
        case 'mine': {
          const m = fc.member(gid, i.user.id);
          const e = ok(
            ctx,
            'Your forecasts',
            [
              m.resolved
                ? `Average Brier **${m.mean!.toFixed(3)}** over ${m.resolved} resolved question${m.resolved === 1 ? '' : 's'} · skill ${(UNINFORMED_BRIER - m.mean!).toFixed(3)} (positive beats a coin flip)`
                : 'No resolved questions yet.',
              m.open.length
                ? m.open
                    .map(
                      (o) =>
                        `**#${o.id}** ${truncate(sanitizeInline(o.title), 100)} — you: **${Math.round(o.probability * 100)}%** · closes ${relTime(o.close_at)}`,
                    )
                    .join('\n')
                : 'No open predictions. Try `/predict list`.',
            ].join('\n\n'),
          );
          return reply(i, e);
        }
      }
      // Staff-only subcommands (moderator level, re-checked server-side).
      if (!atLeast(who.level, 'moderator'))
        return replyError(ctx, i, 'Only staff can manage forecast questions.');
      if (sub === 'create') {
        const closeAt = parseCloseDate(i.options.getString('closes', true));
        if (closeAt === null)
          return replyError(ctx, i, 'Use the date format YYYY-MM-DD (or YYYY-MM-DD HH:MM, UTC).');
        const tracker = i.options.getString('technology');
        if (tracker && !ctx.intelligence.pipeline.trackers.get(gid, tracker))
          return replyError(ctx, i, 'Unknown technology.');
        const q = fc.create(gid, {
          title: sanitizeInline(i.options.getString('question', true)),
          criteria: sanitizeInline(i.options.getString('criteria', true)),
          closeAt,
          trackerSlug: tracker,
          createdBy: i.user.id,
        });
        audit(ctx, gid, i.user.id, 'forecast.create', { question: q.id, tracker });
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const posted = await publishQuestion(ctx, q, i.channelId);
        return reply(
          i,
          ok(
            ctx,
            `Question #${q.id} created`,
            posted
              ? `Posted: https://discord.com/channels/${gid}/${posted.channelId}/${posted.messageId}${posted.threadId ? ' (with a discussion thread)' : ''}`
              : 'Created, but no channel was available to post it in.',
          ),
        );
      }
      const q = getQ();
      if (!q) return replyError(ctx, i, 'Unknown question.');
      if (sub === 'post') {
        if (q.status !== 'open') return replyError(ctx, i, 'Only open questions can be posted.');
        if (
          q.channel_id &&
          q.message_id &&
          (await ctx.community.messageExists(gid, q.channel_id, q.message_id))
        )
          return replyError(
            ctx,
            i,
            `Already posted: https://discord.com/channels/${gid}/${q.channel_id}/${q.message_id}`,
          );
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const posted = await publishQuestion(ctx, q, i.channelId);
        if (!posted) return replyError(ctx, i, 'No channel was available to post it in.');
        audit(ctx, gid, i.user.id, 'forecast.post', { question: q.id });
        return reply(
          i,
          ok(
            ctx,
            `Question #${q.id} posted`,
            `https://discord.com/channels/${gid}/${posted.channelId}/${posted.messageId}`,
          ),
        );
      }
      if (sub === 'resolve') {
        const outcome = i.options.getString('outcome', true) === 'yes' ? 1 : 0;
        const source = validateUrl(i.options.getString('source', true));
        const r = fc.resolve(
          q.id,
          outcome,
          i.user.id,
          source,
          i.options.getString('note') ? sanitizeInline(i.options.getString('note')!) : null,
        );
        if (!r.ok) return replyError(ctx, i, r.reason);
        audit(ctx, gid, i.user.id, 'forecast.resolve', { question: q.id, outcome, source });
        await refreshCard(ctx, q);
        await notifyThread(
          ctx,
          q,
          `**Resolved: ${outcome ? 'YES' : 'NO'}** — source: <${source}>. ${r.scored} forecaster(s) scored; see \`/predict leaderboard\`.`,
        );
        return reply(
          i,
          ok(
            ctx,
            `Question #${q.id} resolved ${outcome ? 'YES' : 'NO'}`,
            `${r.scored} forecaster(s) scored.`,
          ),
        );
      }
      if (sub === 'annul') {
        if (!fc.annul(q.id, i.user.id, sanitizeInline(i.options.getString('reason', true))))
          return replyError(ctx, i, 'This question is already settled.');
        audit(ctx, gid, i.user.id, 'forecast.annul', { question: q.id });
        await refreshCard(ctx, q);
        await notifyThread(
          ctx,
          q,
          `**Annulled** — this question will not be scored. Reason: ${sanitizeInline(i.options.getString('reason', true))}`,
        );
        return reply(i, ok(ctx, `Question #${q.id} annulled`, 'It will not be scored.'));
      }
      return replyError(ctx, i, 'Unknown subcommand.');
    } catch (err) {
      return replyError(ctx, i, (err as Error).message);
    }
  },
};
