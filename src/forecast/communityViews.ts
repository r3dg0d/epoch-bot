import { forecastCheckup } from '../features/forecastTools.js';
import { featureEnabled } from '../features/permissions.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  ModalBuilder,
  type ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { CID, intArg, type ParsedId } from '../components/ids.js';
import { audit, defer, freshActor, ok, reply, replyError } from '../commands/util.js';
import { validateUrl } from '../community/socials.js';
import type { AppContext } from '../context.js';
import { label } from '../research/editorial.js';
import { EVIDENCE_LABELS, type Evidence } from '../research/evidence.js';
import { atLeast } from '../security/authz.js';
import { absTime, field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import { type ForecastEvidence, type ForecastProposal, parseCloseDate } from './community.js';
import type { DigestPreference, ObservatoryUpdate } from './following.js';
import { publishQuestion } from './observatory.js';
import { MIN_RESOLVED_FOR_RANK } from './scoring.js';
import type { Question } from './service.js';

const pct = (probability: number) => `${Math.round(probability * 100)}%`;

export function sourceAddress(raw: string): string {
  try {
    return `<${validateUrl(raw)}>`;
  } catch {
    return 'Source link unavailable.';
  }
}

function evidenceLabel(ev: ForecastEvidence): string {
  const source = (ev.label && EVIDENCE_LABELS[ev.label as Evidence]) || label(ev.label);
  return ev.verification ? `${source} · ${label(ev.verification)}` : source;
}

export function evidenceLine(ev: ForecastEvidence): string {
  const flag = ev.flagged ?? (ev.verification === 'retracted' ? 'retracted' : null);
  return (
    `**#${ev.item_id} · ${truncate(sanitizeInline(ev.title), 100)}** · ${evidenceLabel(ev)}` +
    `${flag ? ` · ⚠ ${sanitizeInline(flag)}` : ''} · ${relTime(ev.attached_at)}`
  );
}

export async function deliverForecastEvidence(ctx: AppContext): Promise<void> {
  for (const ev of ctx.forecastCommunity.dueEvidence()) {
    if (!featureEnabled(ctx.db, ev.guild_id, 'forecasts')) continue;
    try {
      const guild = await ctx.client.guilds.fetch(ev.guild_id);
      const thread = await guild.channels.fetch(ev.thread_id!);
      const q = ctx.forecasts.get(ev.question_id);
      if (q?.status !== 'open' || q.close_at <= Date.now()) continue;
      if (!thread?.isThread() || thread.locked) {
        ctx.forecastCommunity.settleEvidence(ev, null);
        continue;
      }
      if (thread.archived) await thread.setArchived(false);
      const embed = ok(
        ctx,
        'Forecast evidence update',
        `${evidenceLine(ev)}\n${sourceAddress(ev.url)}\n\n${sanitizeInline(ev.rationale)}`,
      );
      embed.setFooter({
        text: ev.automatic
          ? 'EPOCH · matched on tracker and criteria terms'
          : 'EPOCH · curator-linked research',
      });
      const sent = await thread.send({
        embeds: [embed],
        nonce: `evidence-${ev.id}`,
        enforceNonce: true,
        allowedMentions: { parse: [] },
      });
      ctx.forecastCommunity.settleEvidence(ev, sent.id);
    } catch (err) {
      ctx.forecastCommunity.settleEvidence(ev, null);
      ctx.log.warn({ err, evidenceId: ev.id }, 'forecast evidence send failed');
    }
  }
}

function updateLines(updates: ObservatoryUpdate[], offset = 0): string {
  const lines = updates.map((row) => {
    const type =
      row.kind === 'correction'
        ? `⚠ ${row.detail ?? 'Correction'}`
        : row.kind === 'resolved'
          ? `Resolved ${row.detail ?? ''}`
          : row.kind === 'question'
            ? 'New forecast'
            : row.kind === 'evidence'
              ? 'Forecast evidence'
              : 'Tracker update';
    const title = row.kind === 'milestone' ? (row.detail ?? row.title) : row.title;
    return (
      `**${sanitizeInline(type)}**${row.question_id ? ` · #${row.question_id}` : ''} · ${truncate(sanitizeInline(title), 140)} · ${relTime(row.at)}` +
      (row.url ? `\n${sourceAddress(row.url)}` : '')
    );
  });
  const total = updates[0]?.total ?? 0;
  if (total > updates.length)
    lines.push(`Showing ${offset + 1}–${offset + updates.length} of ${total} updates.`);
  return lines.join('\n');
}

export function followingView(
  ctx: AppContext,
  guild: string,
  user: string,
  through: number,
  days?: number,
  page = 1,
) {
  const followed = ctx.following.follows(guild, user);
  const pref = ctx.following.preference(guild, user);
  const offset = (page - 1) * 8;
  const after = days ? through - days * 86_400_000 : (pref?.viewed_at ?? 0);
  const updates = ctx.following.updates(guild, user, after, through, 8, offset);
  const embed = ok(
    ctx,
    'Your Observatory feed',
    updateLines(updates, offset) ||
      (days
        ? 'No updates on this page in the selected date range.'
        : 'No new updates. Follow a technology or forecast with `/observatory follow`.'),
  );
  embed.setFooter({
    text: days
      ? `Last ${days} day(s) · page ${page}`
      : 'Use /observatory following days:7 to review recent updates again.',
  });
  field(
    embed,
    'Following',
    followed.length
      ? followed
          .map(
            (f) => `${f.kind === 'question' ? `#${f.subject} ` : ''}${truncate(sanitizeInline(f.title), 52)}`,
          )
          .join(' · ')
      : 'Nothing followed yet.',
  );
  field(
    embed,
    'Weekly DM',
    pref?.follow_digest
      ? 'On · change with `/observatory digest`.'
      : 'Off · enable with `/observatory digest`.',
  );
  return embed;
}

export async function deliverObservatoryDigests(ctx: AppContext): Promise<void> {
  for (const pref of ctx.following.dueDigests())
    await ctx.mutex.run(`observatory-digest:${pref.guild_id}:${pref.user_id}`, () =>
      deliverDigest(ctx, pref),
    );
}

async function deliverDigest(ctx: AppContext, pref: DigestPreference): Promise<void> {
  const { guild_id: guildId, user_id: userId } = pref;
  const through = Date.now();
  const current = ctx.following.preference(guildId, userId);
  if (!current || current.digest_due_at !== pref.digest_due_at) return;
  const active = {
    follow: featureEnabled(ctx.db, guildId, 'forecasts'),
    correction: featureEnabled(ctx.db, guildId, 'research'),
  };
  const followed =
    current.follow_digest && active.follow
      ? ctx.following.updates(guildId, userId, current.follow_since, through, 6)
      : [];
  const corrections =
    current.correction_digest && active.correction
      ? ctx.following.corrections(guildId, userId, current.correction_since, through, 5)
      : [];
  try {
    if (followed.length || corrections.length) {
      const guild = await ctx.client.guilds.fetch(guildId);
      const member = await guild.members.fetch({ user: userId, force: true });
      const verified = ctx.store.roleId(guildId, 'verified');
      if (verified && !member.roles.cache.has(verified)) {
        ctx.following.settleDigest(current, through, true);
        return;
      }
      const latest = ctx.following.preference(guildId, userId);
      if (
        !latest ||
        latest.digest_due_at !== current.digest_due_at ||
        latest.follow_digest !== current.follow_digest ||
        latest.correction_digest !== current.correction_digest ||
        latest.follow_since !== current.follow_since ||
        latest.correction_since !== current.correction_since
      )
        return;
      const embed = ok(ctx, 'Your weekly Observatory digest', sanitizeInline(guild.name));
      field(embed, 'Followed technologies and questions', updateLines(followed));
      field(embed, 'Corrections to saved research', updateLines(corrections));
      embed.setFooter({ text: 'Change DMs with /observatory digest or /research alerts.' });
      const nonce = `o${guildId.slice(-8)}${current.digest_due_at?.toString(36)}`;
      await member.send({ embeds: [embed], nonce, enforceNonce: true, allowedMentions: { parse: [] } });
    }
    ctx.following.settleDigest(current, through, false, active);
  } catch (err) {
    if ((err as { code?: number }).code === 10007) {
      ctx.following.setDigest(guildId, userId, 'follow', false);
      ctx.following.setDigest(guildId, userId, 'correction', false);
    } else {
      ctx.following.settleDigest(current, through, true);
      ctx.log.debug(
        { code: (err as { code?: string | number }).code, guildId },
        'Observatory digest will retry',
      );
    }
  }
}

export function postmortem(ctx: AppContext, q: Question) {
  const evidence = ctx.forecastCommunity.evidence(q.guild_id, q.id, 5);
  const trend = ctx.forecastCommunity
    .trend(q, evidence)
    .filter((point) => point.count)
    .map((p) => `${absTime(p.at)} · **${pct(p.median!)}** YES (${p.count})`);
  const e = ok(ctx, `Forecast #${q.id} postmortem`, sanitizeInline(q.title));
  field(e, `Resolved ${q.outcome ? 'YES' : 'NO'}`, sanitizeInline(q.criteria));
  field(e, 'Resolution rationale', q.resolution_note ? sanitizeInline(q.resolution_note) : null);
  field(
    e,
    'Source used to resolve this question',
    q.resolution_source ? sourceAddress(q.resolution_source) : null,
  );
  field(e, 'Community median over time', trend.join('\n') || 'No forecasts were recorded.');
  field(e, 'Evidence reviewed', evidence.map(evidenceLine).join('\n') || 'No evidence was linked.');
  return e;
}

export function scorecard(ctx: AppContext, guild: string, user: string) {
  const data = ctx.forecastCommunity.calibration(guild, user);
  const e = ok(
    ctx,
    'Your private forecast scorecard',
    data.total < MIN_RESOLVED_FOR_RANK
      ? `${data.total} resolved forecast(s). Calibration appears after ${MIN_RESOLVED_FOR_RANK}.`
      : `**${data.brier!.toFixed(3)}** time-weighted Brier score across ${data.total} resolved questions. Lower is better.`,
  );
  if (data.rows.length)
    field(
      e,
      'Calibration of your final predictions',
      data.rows
        .map(
          (row) =>
            `${row.bracket * 20}–${(row.bracket + 1) * 20}% band · predicted **${pct(row.average)}** YES · observed **${pct(row.actual)}** YES · ${row.total} question(s)`,
        )
        .join('\n'),
    );
  return e;
}

export function proposalCard(ctx: AppContext, p: ForecastProposal, staff = true) {
  const e = ok(
    ctx,
    `Forecast proposal #${p.id} · ${p.status}`,
    `**${sanitizeInline(p.title)}**\n${sanitizeInline(p.criteria)}`,
  );
  field(e, 'Proposed resolution source', sourceAddress(p.source));
  field(e, 'Closes', absTime(p.close_at), true);
  field(e, 'Technology', p.tracker_slug, true);
  const checks = forecastCheckup(p.criteria, p.close_at, p.source);
  if (p.status === 'pending' && checks.length)
    field(e, 'Forecast criteria checkup', checks.map((issue) => `• ${sanitizeInline(issue)}`).join('\n'));
  if (p.question_id) field(e, 'Approved question', `#${p.question_id}`);
  const controls = [];
  if (p.status === 'pending') {
    const row = new ActionRowBuilder<ButtonBuilder>();
    if (staff)
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(CID.proposal('approve', p.id, p.version))
          .setLabel('Approve')
          .setStyle(ButtonStyle.Success),
      );
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(CID.proposal('refine', p.id, p.version))
        .setLabel('Refine')
        .setStyle(ButtonStyle.Secondary),
    );
    if (staff)
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(CID.proposal('decline', p.id, p.version))
          .setLabel('Decline')
          .setStyle(ButtonStyle.Danger),
      );
    controls.push(row);
  }
  return { embed: e, controls };
}

export async function updateProposalReview(ctx: AppContext, p: ForecastProposal): Promise<boolean> {
  const { embed, controls } = proposalCard(ctx, p);
  const payload = {
    embeds: [embed.toJSON()],
    components: controls.map((row) => row.toJSON()),
    allowedMentions: { parse: [] as [] },
  };
  try {
    if (p.review_channel_id && p.review_message_id) {
      if (await ctx.community.edit(p.guild_id, p.review_channel_id, p.review_message_id, payload))
        return true;
    }
    if (p.status !== 'pending') return false;
    const sent = await ctx.community.send(p.guild_id, 'intelligence-review', payload);
    if (!sent) return false;
    ctx.forecastCommunity.recordReview(p.guild_id, p.id, sent.channelId, sent.messageId);
    return true;
  } catch (err) {
    ctx.log.warn({ err, proposalId: p.id }, 'forecast proposal review card unavailable');
    return false;
  }
}

function textInput(id: string, title: string, max: number, value?: string, paragraph = false) {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(title)
    .setMaxLength(max)
    .setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(true);
  if (value) input.setValue(value);
  return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
}

export async function forecastCommunityButton(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  const id = intArg(p, 0);
  if (!id) return replyError(ctx, i, 'Unknown item.');
  if (p.ns === 'forecastx') {
    const q = ctx.forecasts.get(id);
    if (!q || q.guild_id !== i.guildId) return replyError(ctx, i, 'Unknown forecast.');
    if (p.action === 'follow') {
      try {
        const added = ctx.following.follow(i.guildId, i.user.id, 'question', String(id));
        return reply(
          i,
          ok(
            ctx,
            added ? 'Forecast followed' : 'Already following',
            'Find updates in `/observatory following`.',
          ),
        );
      } catch (err) {
        return replyError(ctx, i, (err as Error).message);
      }
    }
    if (p.action === 'postmortem')
      return q.status === 'resolved'
        ? reply(i, postmortem(ctx, q))
        : replyError(ctx, i, 'This forecast has not been resolved.');
    if (p.action !== 'evidence') return replyError(ctx, i, 'Unknown control.');
    if (!atLeast((await freshActor(ctx, i)).level, 'curator'))
      return replyError(ctx, i, 'Only curators can add evidence.');
    if (q.status !== 'open' && q.status !== 'closed')
      return replyError(ctx, i, 'This forecast is already settled.');
    return i.showModal(
      new ModalBuilder()
        .setCustomId(CID.forecastEvidenceForm(id))
        .setTitle('Add forecast evidence')
        .addComponents(
          textInput('item', 'Research library item number', 12),
          textInput('rationale', 'How does it bear on the criteria?', 360, undefined, true),
        ),
    );
  }
  const staff = atLeast((await freshActor(ctx, i)).level, 'moderator');
  const proposal = ctx.forecastCommunity.proposal(i.guildId, id);
  if (!staff && (p.action !== 'refine' || proposal?.proposed_by !== i.user.id))
    return replyError(ctx, i, 'Only staff can review proposals. Authors can revise their own.');
  const version = intArg(p, 1);
  if (!proposal || !version || proposal.status !== 'pending' || proposal.version !== version)
    return replyError(ctx, i, 'This proposal changed or was already reviewed. Open the latest review card.');
  if (p.action === 'refine') {
    const date = new Date(proposal.close_at).toISOString().slice(0, 16).replace('T', ' ');
    return i.showModal(
      new ModalBuilder()
        .setCustomId(CID.proposal('edit', id, version))
        .setTitle('Refine forecast proposal')
        .addComponents(
          textInput('title', 'Yes/no question', 200, proposal.title),
          textInput('criteria', 'Resolution criteria', 1000, proposal.criteria, true),
          textInput('source', 'Public HTTPS source', 512, proposal.source),
          textInput('close', 'Close date and time (UTC)', 16, date),
        ),
    );
  }
  if (p.action !== 'approve' && p.action !== 'decline') return replyError(ctx, i, 'Unknown control.');
  await defer(i);
  try {
    if (p.action === 'decline') {
      if (!ctx.forecastCommunity.decline(i.guildId, id, version, i.user.id))
        return replyError(ctx, i, 'This proposal was already reviewed.');
      audit(ctx, i.guildId, i.user.id, 'forecast.proposal.decline', { proposal: id });
      await updateProposalReview(ctx, ctx.forecastCommunity.proposal(i.guildId, id)!);
      return reply(i, ok(ctx, `Proposal #${id} declined`));
    }
    const q = ctx.forecastCommunity.approve(i.guildId, id, version, i.user.id);
    if (!q) return replyError(ctx, i, 'This proposal was already reviewed.');
    audit(ctx, i.guildId, i.user.id, 'forecast.proposal.approve', { proposal: id, question: q.id });
    await updateProposalReview(ctx, ctx.forecastCommunity.proposal(i.guildId, id)!);
    const posted = await publishQuestion(ctx, q).catch((err: unknown) => {
      ctx.log.warn({ err, questionId: q.id }, 'approved forecast card could not be published');
      return null;
    });
    return reply(
      i,
      ok(
        ctx,
        `Proposal #${id} approved`,
        posted
          ? `[Question #${q.id}](https://discord.com/channels/${i.guildId}/${posted.channelId}/${posted.messageId})`
          : `Question #${q.id} is recorded. Post it with \`/predict post\` from the forecast channel.`,
      ),
    );
  } catch (err) {
    return replyError(ctx, i, (err as Error).message);
  }
}

export async function forecastCommunityModal(
  ctx: AppContext,
  i: ModalSubmitInteraction<'cached'>,
  p: ParsedId,
) {
  const id = intArg(p, 0);
  if (!id) return replyError(ctx, i, 'Unknown item.');
  if (p.ns === 'forecastx' && p.action === 'attach') {
    if (!atLeast((await freshActor(ctx, i)).level, 'curator'))
      return replyError(ctx, i, 'Only curators can add evidence.');
    const item = i.fields.getTextInputValue('item').trim().replace(/^#/, '');
    if (!/^\d{1,12}$/.test(item)) return replyError(ctx, i, 'Enter a research item number.');
    return attachForecastEvidence(ctx, i, id, Number(item), i.fields.getTextInputValue('rationale'));
  }
  if (p.ns !== 'proposal' || p.action !== 'edit') return replyError(ctx, i, 'Unknown form.');
  const staff = atLeast((await freshActor(ctx, i)).level, 'moderator');
  const version = intArg(p, 1);
  const proposal = ctx.forecastCommunity.proposal(i.guildId, id);
  if (!staff && proposal?.proposed_by !== i.user.id)
    return replyError(ctx, i, 'Only staff and the proposal author can revise this proposal.');
  const close = parseCloseDate(i.fields.getTextInputValue('close'));
  if (!close) return replyError(ctx, i, 'Use YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC).');
  if (!version || !proposal) return replyError(ctx, i, 'Unknown proposal.');
  await defer(i);
  try {
    const refined = ctx.forecastCommunity.refine(i.guildId, id, version, {
      title: sanitizeInline(i.fields.getTextInputValue('title')),
      criteria: sanitizeInline(i.fields.getTextInputValue('criteria')),
      source: i.fields.getTextInputValue('source'),
      closeAt: close,
      tracker: proposal.tracker_slug,
    });
    if (!refined) return replyError(ctx, i, 'This proposal changed or was already reviewed.');
    audit(ctx, i.guildId, i.user.id, 'forecast.proposal.refine', { proposal: id, version: refined.version });
    await updateProposalReview(ctx, refined);
    const { embed, controls } = proposalCard(ctx, refined, staff);
    return reply(i, embed, { components: controls });
  } catch (err) {
    return replyError(ctx, i, (err as Error).message);
  }
}

export async function attachForecastEvidence(
  ctx: AppContext,
  i: ButtonInteraction<'cached'> | ModalSubmitInteraction<'cached'> | ChatInputCommandInteraction<'cached'>,
  question: number,
  item: number,
  rationale: string,
) {
  try {
    const attached = ctx.forecastCommunity.attachEvidence(
      i.guildId,
      question,
      item,
      sanitizeInline(rationale),
      i.user.id,
    );
    if (!attached)
      return replyError(
        ctx,
        i,
        'Choose a forecast awaiting a ruling or still open, and an available research item without an existing link.',
      );
    audit(ctx, i.guildId, i.user.id, 'forecast.evidence.attach', { question, item });
    const q = ctx.forecasts.get(question);
    const awaitingResolution = q !== undefined && q.close_at <= Date.now();
    return reply(
      i,
      ok(
        ctx,
        'Evidence attached',
        `Research #${item} is linked to forecast #${question}. ${
          awaitingResolution
            ? 'Moderators can review it in the resolution inbox.'
            : 'EPOCH will post it to the discussion thread when available.'
        }`,
      ),
    );
  } catch (err) {
    return replyError(ctx, i, (err as Error).message);
  }
}
