import { forecastCheckup } from '../features/forecastTools.js';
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
import { parseCloseDate } from '../forecast/community.js';
import {
  attachForecastEvidence,
  evidenceLine,
  followingView,
  postmortem,
  proposalCard,
  scorecard,
  sourceAddress,
  updateProposalReview,
} from '../forecast/communityViews.js';
import { reviewResolution, showResolutionInbox } from '../forecast/resolutionInbox.js';
import { leaderboardView } from '../forecast/render.js';
import { UNINFORMED_BRIER } from '../forecast/scoring.js';
import { validateUrl } from '../community/socials.js';
import { atLeast } from '../security/authz.js';
import { relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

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

const followOptions = (s: SlashCommandSubcommandBuilder) =>
  s
    .addStringOption(trackerOpt(false))
    .addIntegerOption((o) => o.setName('question').setDescription('Forecast question number').setMinValue(1));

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
    .addSubcommand((s) =>
      followOptions(s.setName('follow').setDescription('Follow a technology or forecast')),
    )
    .addSubcommand((s) =>
      followOptions(s.setName('unfollow').setDescription('Unfollow a technology or forecast')),
    )
    .addSubcommand((s) =>
      s
        .setName('following')
        .setDescription('Your personal feed and updates since your last visit')
        .addIntegerOption((o) =>
          o.setName('days').setDescription('Review this many recent days').setMinValue(1).setMaxValue(30),
        )
        .addIntegerOption((o) =>
          o.setName('page').setDescription('Page of recent history').setMinValue(1).setMaxValue(50),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('digest')
        .setDescription('Set weekly direct messages for your followed items')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Send a weekly DM').setRequired(true)),
    )
    .toJSON(),
  autocomplete: trackerChoices,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    if (sub === 'following') {
      const through = Date.now();
      const page = i.options.getInteger('page') ?? 1;
      const days = i.options.getInteger('days') ?? (page > 1 ? 7 : undefined);
      await reply(i, followingView(ctx, i.guildId, i.user.id, through, days, page));
      if (!days) ctx.following.markViewed(i.guildId, i.user.id, through);
      return;
    }
    if (sub === 'digest') {
      const enabled = i.options.getBoolean('enabled', true);
      ctx.following.setDigest(i.guildId, i.user.id, 'follow', enabled);
      return reply(
        i,
        ok(
          ctx,
          'Weekly Observatory digest',
          enabled ? 'On. Updates arrive by DM on weeks with activity.' : 'Off.',
        ),
      );
    }
    if (sub === 'follow' || sub === 'unfollow') {
      const technology = i.options.getString('technology');
      const question = i.options.getInteger('question');
      if (!!technology === !!question)
        return replyError(ctx, i, 'Choose one technology or one forecast question.');
      const kind = technology ? 'technology' : 'question';
      const subject = technology ?? String(question);
      try {
        if (sub === 'follow' && technology) ctx.intelligence.pipeline.trackers.ensure(i.guildId);
        const changed =
          sub === 'follow'
            ? ctx.following.follow(i.guildId, i.user.id, kind, subject)
            : ctx.following.unfollow(i.guildId, i.user.id, kind, subject);
        return reply(
          i,
          ok(
            ctx,
            sub === 'follow'
              ? changed
                ? 'Following'
                : 'Already following'
              : changed
                ? 'Unfollowed'
                : 'Follow already removed',
            'Use `/observatory following` to see your feed.',
          ),
        );
      } catch (err) {
        return replyError(ctx, i, (err as Error).message);
      }
    }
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

export { parseCloseDate } from '../forecast/community.js';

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
        .addStringOption(trackerOpt(false))
        .addStringOption((o) =>
          o.setName('reference').setDescription('Designated HTTPS resolution source').setMaxLength(512),
        ),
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
    .addSubcommand((s) =>
      s
        .setName('propose')
        .setDescription('Submit a forecast question for staff review')
        .addStringOption((o) =>
          o
            .setName('question')
            .setDescription('Yes/no question')
            .setRequired(true)
            .setMinLength(10)
            .setMaxLength(200),
        )
        .addStringOption((o) =>
          o
            .setName('criteria')
            .setDescription('Exactly what counts as YES')
            .setRequired(true)
            .setMinLength(20)
            .setMaxLength(1000),
        )
        .addStringOption((o) =>
          o
            .setName('source')
            .setDescription('Public HTTPS resolution source')
            .setRequired(true)
            .setMaxLength(512),
        )
        .addStringOption((o) =>
          o.setName('closes').setDescription('YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC)').setRequired(true),
        )
        .addStringOption(trackerOpt(false)),
    )
    .addSubcommand((s) =>
      s
        .setName('checkup')
        .setDescription('Check draft resolution criteria before submitting')
        .addStringOption((o) =>
          o
            .setName('criteria')
            .setDescription('Draft resolution criteria')
            .setRequired(true)
            .setMaxLength(1000),
        )
        .addStringOption((o) =>
          o.setName('closes').setDescription('YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC)').setRequired(true),
        )
        .addStringOption((o) => o.setName('source').setDescription('Deciding source').setMaxLength(512)),
    )
    .addSubcommand((s) => s.setName('proposals').setDescription('[Staff] List pending forecast proposals'))
    .addSubcommand((s) =>
      s
        .setName('proposal')
        .setDescription('[Staff] Open a forecast proposal review card')
        .addIntegerOption((o) =>
          o.setName('id').setDescription('Proposal number').setMinValue(1).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('my-proposal')
        .setDescription('Review or revise a forecast proposal you submitted')
        .addIntegerOption((o) =>
          o.setName('id').setDescription('Proposal number').setMinValue(1).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      qid(s.setName('evidence').setDescription('[Curator] Attach evidence to an open or unresolved forecast'))
        .addIntegerOption((o) =>
          o.setName('item').setDescription('Research item number').setMinValue(1).setRequired(true),
        )
        .addStringOption((o) =>
          o
            .setName('rationale')
            .setDescription('How the evidence bears on the criteria')
            .setMinLength(10)
            .setMaxLength(360)
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      qid(s.setName('postmortem').setDescription('Review a resolved forecast and its evidence')),
    )
    .addSubcommand((s) =>
      s.setName('scorecard').setDescription('Your private forecast calibration scorecard'),
    )
    .addSubcommand((s) =>
      s
        .setName('inbox')
        .setDescription('[Staff] Review forecasts awaiting resolution')
        .addIntegerOption((o) =>
          o.setName('question').setDescription('Open one closed forecast').setMinValue(1),
        )
        .addIntegerOption((o) =>
          o
            .setName('page')
            .setDescription('Inbox page or evidence page for one question')
            .setMinValue(1)
            .setMaxValue(1000),
        ),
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
        case 'inbox': {
          if (!atLeast(who.level, 'moderator'))
            return replyError(ctx, i, 'Only moderators can open the resolution inbox.');
          const id = i.options.getInteger('question');
          const page = i.options.getInteger('page') ?? 1;
          return id === null ? showResolutionInbox(ctx, i, page) : reviewResolution(ctx, i, id, page);
        }
        case 'scorecard':
          return reply(i, scorecard(ctx, gid, i.user.id));
        case 'postmortem': {
          const q = getQ();
          if (!q || q.status !== 'resolved') return replyError(ctx, i, 'Choose a resolved forecast.');
          return reply(i, postmortem(ctx, q));
        }
        case 'evidence':
          if (!atLeast(who.level, 'curator')) return replyError(ctx, i, 'Only curators can add evidence.');
          return attachForecastEvidence(
            ctx,
            i,
            i.options.getInteger('question', true),
            i.options.getInteger('item', true),
            i.options.getString('rationale', true),
          );
        case 'checkup': {
          const closeAt = parseCloseDate(i.options.getString('closes', true));
          if (closeAt === null) return replyError(ctx, i, 'Use YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC).');
          const findings = forecastCheckup(
            i.options.getString('criteria', true),
            closeAt,
            i.options.getString('source'),
          );
          return reply(
            i,
            ok(
              ctx,
              'Forecast criteria checkup',
              findings.map((r) => `• ${sanitizeInline(r)}`).join('\n') ||
                'The automatic checks found no obvious issues. Staff will still review the criteria.',
            ),
          );
        }
        case 'propose': {
          const closeAt = parseCloseDate(i.options.getString('closes', true));
          if (closeAt === null) return replyError(ctx, i, 'Use YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC).');
          await defer(i);
          const p = ctx.forecastCommunity.propose(gid, i.user.id, {
            title: sanitizeInline(i.options.getString('question', true)),
            criteria: sanitizeInline(i.options.getString('criteria', true)),
            source: i.options.getString('source', true),
            closeAt,
            tracker: i.options.getString('technology'),
          });
          const posted = await updateProposalReview(ctx, p);
          const checks = forecastCheckup(p.criteria, p.close_at, p.source);
          return reply(
            i,
            ok(
              ctx,
              `Proposal #${p.id} submitted`,
              (posted ? 'Staff received the review card.' : 'Staff can find it with `/predict proposals`.') +
                (checks.length
                  ? '\n\n**Clarifications to consider**\n' +
                    checks.map((r) => `• ${sanitizeInline(r)}`).join('\n')
                  : '') +
                '\n\nUse `/predict my-proposal` to review or revise your pending proposal.',
            ),
          );
        }
        case 'proposals':
          if (!atLeast(who.level, 'moderator'))
            return replyError(ctx, i, 'Only moderators can review proposals.');
          return reply(
            i,
            ok(
              ctx,
              'Pending forecast proposals',
              ctx.forecastCommunity
                .proposals(gid)
                .map((p) => `**#${p.id}** · ${truncate(sanitizeInline(p.title), 150)}`)
                .join('\n') || 'No proposals awaiting review.',
            ).setFooter({ text: 'Open a review card with /predict proposal.' }),
          );
        case 'my-proposal':
        case 'proposal': {
          const staff = sub === 'proposal' && atLeast(who.level, 'moderator');
          if (sub === 'proposal' && !staff)
            return replyError(ctx, i, 'Only moderators can review proposals.');
          const p = ctx.forecastCommunity.proposal(gid, i.options.getInteger('id', true));
          if (!p || (!staff && p.proposed_by !== i.user.id)) return replyError(ctx, i, 'Unknown proposal.');
          const { embed, controls } = proposalCard(ctx, p, staff);
          return reply(i, embed, { components: controls });
        }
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
          const view = card(ctx, q);
          const evidence = ctx.forecastCommunity.evidence(gid, q.id, 3);
          const related = evidence.length
            ? [
                ok(
                  ctx,
                  'Evidence linked to this question',
                  evidence
                    .map(
                      (ev) =>
                        `${evidenceLine(ev)}\n${sourceAddress(ev.url)}\n${sanitizeInline(ev.rationale)}`,
                    )
                    .join('\n'),
                ).toJSON(),
              ]
            : [];
          return i.reply({
            ...view,
            embeds: [...view.embeds, ...related],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          });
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
          await i.deferReply({ flags: MessageFlags.Ephemeral });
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
        const reference = i.options.getString('reference');
        const q = fc.create(gid, {
          title: sanitizeInline(i.options.getString('question', true)),
          criteria: sanitizeInline(i.options.getString('criteria', true)),
          closeAt,
          trackerSlug: tracker,
          createdBy: i.user.id,
          ...(reference ? { criteriaSource: validateUrl(reference) } : {}),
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
        await i.deferReply({ flags: MessageFlags.Ephemeral });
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
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        await refreshCard(ctx, q);
        await notifyThread(
          ctx,
          q,
          `**Resolved: ${outcome ? 'YES' : 'NO'}** · ${r.scored} forecaster(s) scored.`,
          postmortem(ctx, fc.get(q.id)!),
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
        await i.deferReply({ flags: MessageFlags.Ephemeral });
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
