import { handleAnnualButton, handleAnnualModal, handleAnnualSelect } from '../annual/interactions.js';
import { handleHorizonButton, handleHorizonModal, handleHorizonSelect } from '../horizon/submission.js';
import { startStaffApplication } from '../commands/staffApplications.js';
import { radarButton } from '../commands/radar.js';
import { decideIntelReport, intelButton } from '../commands/radarIntel.js';
import { handleExploreButton, handleExploreSelect } from '../explore/discord.js';
import { handleSharedButton } from '../features/contextMenus.js';
import { handleSearchButton, handleSearchSave } from '../commands/search.js';
import { saveReminder } from '../commands/personalTools.js';
import { featureEnabled } from '../features/permissions.js';
import { DiscordInitGateway } from '../discord/initGateway.js';
import { applyConfirmedInit, applyConfirmedReset } from '../initialization/commands.js';
import { ROLE_GROUPS } from '../initialization/templates.js';
import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { applyConfirmedRestore, applyConfirmedSetup } from '../commands/setup.js';
import { applyCommunitySetup, type Scope } from '../community/setup.js';
import { handleCommunityButton, handleCommunityModal } from '../community/components.js';
import { applyConfirmedEmoji } from '../emojis/commands.js';
import { applyConfirmedExpressions } from '../expressions/commands.js';
import { enableLockdown } from '../commands/moderation.js';
import { analyzeItem, itemLine, relatedLines } from '../commands/intelligence.js';
import { defer, freshActor, logTo, ok, reply, replyError, warn } from '../commands/util.js';
import { forecastCommunityButton, forecastCommunityModal } from '../forecast/communityViews.js';
import { selectResolutionQuestion } from '../forecast/resolutionInbox.js';
import { refreshCard, technology } from '../forecast/observatory.js';
import { parseProbability } from '../forecast/scoring.js';
import { publicationAction } from '../commands/publish.js';
import {
  decideSubmission,
  getSubmission,
  MAX_SUBMISSIONS_PER_DAY,
  parseDraft,
  reviewEmbed,
  saveSubmission,
  submissionsToday,
} from '../explore/submissions.js';
import { applyEscalation, ESCALATION_PERMISSION, reviewButtons, revertCase } from '../moderation/actions.js';
import { atLeast } from '../security/authz.js';
import { ROLES } from '../templates/architecture.js';
import {
  acknowledgeRules,
  openTextChallenge,
  pickVisual,
  startVerification,
  submitTextChallenge,
} from '../verification/flow.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';
import { CID, intArg, parseCustomId } from './ids.js';

const SELECTABLE = {
  // Legacy single interest menu (messages published before the themed menus) stays functional.
  [CID.rolesInterest]: new Set(ROLES.filter((r) => r.group === 'interest').map((r) => r.key)),
  [CID.rolesNotify]: new Set(ROLES.filter((r) => r.group === 'notification').map((r) => r.key)),
  // Themed menus: each only ever adds/removes the roles it lists.
  ...Object.fromEntries(
    ROLE_GROUPS.filter((g) => g.customId !== CID.rolesNotify).map((g) => [
      g.customId,
      new Set(
        g.roles.map(([k]) => k).filter((k) => ROLES.some((r) => r.key === k && r.group === 'interest')),
      ),
    ]),
  ),
} as Record<string, Set<string>>;

export async function handleButton(ctx: AppContext, i: ButtonInteraction<'cached'>): Promise<unknown> {
  const p = parseCustomId(i.customId);
  if (!p) return replyError(ctx, i, 'Unknown control.');
  if (p.ns === 'staffapply') return startStaffApplication(ctx, i, p);
  if (p.ns === 'horizon') return handleHorizonButton(ctx, i, p);
  if (p.ns === 'annual') return handleAnnualButton(ctx, i, p);
  if (p.ns === 'radar') return radarButton(ctx, i, p.action, intArg(p, 0));
  if (p.ns === 'intel') return intelButton(ctx, i, p.action, intArg(p, 0));
  if (p.ns === 'explore') return handleExploreButton(ctx, i, p);
  if (p.ns === 'search') return handleSearchButton(ctx, i, p);
  if (p.ns === 'shared') return handleSharedButton(ctx, i, p);
  if (['forecastx', 'proposal', 'predict'].includes(p.ns) && !featureEnabled(ctx.db, i.guildId, 'forecasts'))
    return replyError(ctx, i, 'Forecasts are paused in this server.');
  if (p.ns === 'ein' && !featureEnabled(ctx.db, i.guildId, 'research'))
    return replyError(ctx, i, 'Research is paused in this server.');
  const key = `${p.ns}:${p.action}`;
  switch (key) {
    case 'verify:begin':
      return startVerification(ctx, i);
    case 'verify:ack':
      return acknowledgeRules(ctx, i);
    case 'verify:pick': {
      const option = intArg(p, 1);
      if (!p.args[0] || option === null) return replyError(ctx, i, 'Invalid challenge.');
      return pickVisual(ctx, i, p.args[0], option);
    }
    case 'verify:text':
      return openTextChallenge(ctx, i, p.args[0] ?? '');
    case 'info:rules':
    case 'info:guide':
    case 'info:verifyhelp': {
      const key =
        p.action === 'rules' ? 'rules' : p.action === 'guide' ? 'server-guide' : 'verification-help';
      const m = await ctx.init.renderLive(new DiscordInitGateway(i.guild), key);
      return i.reply({ embeds: m.embeds, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
    case 'info:roles': {
      const verified = ctx.store.roleId(i.guildId, 'verified');
      if (verified && !i.member.roles.cache.has(verified))
        return replyError(ctx, i, 'Complete verification first — then you can choose your interests.');
      const m = await ctx.init.renderLive(new DiscordInitGateway(i.guild), 'roles-menu');
      return i.reply({
        embeds: m.embeds,
        components: m.components,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    }
  }
  if (p.ns === 'promo' || p.ns === 'partner' || p.ns === 'cdash') return handleCommunityButton(ctx, i, p);
  if (p.ns === 'forecastx' || p.ns === 'proposal') return forecastCommunityButton(ctx, i, p);
  if (p.ns === 'predict') return handlePredictButton(ctx, i, p.action, intArg(p, 0));
  if (p.ns === 'pub' && ['approve', 'discard', 'retry', 'handoff'].includes(p.action))
    return handlePublicationButton(
      ctx,
      i,
      p.action as 'approve' | 'discard' | 'retry' | 'handoff',
      intArg(p, 0),
      intArg(p, 1),
    );
  if (p.ns === 'token' && (p.action === 'confirm' || p.action === 'cancel') && p.args[0])
    return handleToken(ctx, i, p.action, p.args[0]);
  if (p.ns === 'review') return handleReview(ctx, i, p.action as 'approve' | 'reject', intArg(p, 0));
  if (p.ns === 'ein') return handleEin(ctx, i, p.action, intArg(p, 0));
  return replyError(ctx, i, 'Unknown control.');
}

/** Publication draft review: administrators only, re-checked against live roles on every press. */
async function handlePublicationButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  action: 'approve' | 'discard' | 'retry' | 'handoff',
  id: number | null,
  version: number | null,
) {
  if (id === null) return replyError(ctx, i, 'Unknown draft.');
  const who = await freshActor(ctx, i);
  if (!atLeast(who.level, 'admin')) return replyError(ctx, i, 'Only administrators can publish.');
  const d = ctx.community.publishing.store.get(id);
  if (!d || d.guildId !== i.guildId) return replyError(ctx, i, 'Unknown draft.');
  await defer(i);
  return publicationAction(ctx, i, action, d.id, version);
}

/** Forecast question buttons: open the prediction form, or show the member's current forecast. */
async function handlePredictButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  action: string,
  id: number | null,
) {
  ctx.forecasts.closeDue();
  const q = id !== null ? ctx.forecasts.get(id) : undefined;
  if (!q || q.guild_id !== i.guildId) return replyError(ctx, i, 'Unknown question.');
  const mine = ctx.forecasts.latest(q.id, i.user.id);
  if (action === 'mine')
    return reply(
      i,
      ok(
        ctx,
        `Your forecast · #${q.id}`,
        mine === null ? 'You have not predicted this question yet.' : `**${Math.round(mine * 100)}%** YES`,
      ),
    );
  if (action !== 'open') return replyError(ctx, i, 'Unknown control.');
  if (q.status !== 'open' || Date.now() >= q.close_at)
    return replyError(ctx, i, 'This question is closed for predictions.');
  const verified = ctx.store.roleId(i.guildId, 'verified');
  if (verified && !i.member.roles.cache.has(verified))
    return replyError(ctx, i, 'Verify your account first.');
  return i.showModal(
    new ModalBuilder()
      .setCustomId(CID.predictModal(q.id))
      .setTitle(`Forecast #${q.id}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('probability')
            .setLabel('Probability of YES (1–99 %)')
            .setPlaceholder(mine === null ? 'e.g. 65' : `currently ${Math.round(mine * 100)}`)
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(6),
        ),
      ),
  );
}

async function handleToken(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  kind: 'confirm' | 'cancel',
  token: string,
) {
  const info = ctx.tokens.peek(token);
  if (!info || info.guildId !== i.guildId) return replyError(ctx, i, 'This confirmation is not valid.');
  if (info.userId !== i.user.id)
    return replyError(ctx, i, 'Only the person who started this action can confirm it.');
  if (info.used || info.expired)
    return i.update({
      embeds: [
        warn(ctx, 'Expired', 'This confirmation has expired or was already used. Run the command again.'),
      ],
      components: [],
    });
  if (kind === 'cancel') {
    ctx.tokens.revoke(token, i.guildId, i.user.id);
    return i.update({ embeds: [ok(ctx, 'Cancelled', 'Nothing was changed.')], components: [] });
  }
  // Re-check privilege at confirmation time (roles may have changed since the command ran).
  const who = await freshActor(ctx, i);
  if (!atLeast(who.level, 'admin')) return replyError(ctx, i, 'You no longer have permission to do this.');
  const payload = ctx.tokens.consume<Record<string, unknown>>(token, i.guildId, i.user.id, info.action);
  if (!payload) return replyError(ctx, i, 'This confirmation was already used.');
  switch (info.action) {
    case 'setup.apply':
      return applyConfirmedSetup(ctx, i, payload as { mode: 'setup'; applyIdentity: boolean });
    case 'emoji.apply':
      return applyConfirmedEmoji(ctx, i, payload as Parameters<typeof applyConfirmedEmoji>[2]);
    case 'expr.apply':
      return applyConfirmedExpressions(
        ctx,
        i,
        payload as unknown as Parameters<typeof applyConfirmedExpressions>[2],
      );
    case 'init.apply':
      return applyConfirmedInit(ctx, i, payload as Parameters<typeof applyConfirmedInit>[2]);
    case 'init.reset':
      return applyConfirmedReset(ctx, i);
    case 'setup.restore':
      return applyConfirmedRestore(ctx, i, payload);
    case 'community.setup':
      return applyCommunitySetup(ctx, i, payload as { scope: Scope });
    case 'lockdown.enable': {
      await i.update({ embeds: [ok(ctx, 'Enabling lockdown…')], components: [] });
      const res = await enableLockdown(
        ctx,
        i.guild,
        i.user.id,
        typeof payload.reason === 'string' ? payload.reason : 'manual lockdown',
      );
      return i.editReply({
        embeds: [
          res.already
            ? warn(ctx, 'Already active')
            : ok(
                ctx,
                'Lockdown enabled',
                `${res.locked} channel(s) locked${res.failed.length ? `, ${res.failed.length} failed` : ''}. Lift with \`/lockdown disable\`.`,
              ),
        ],
      });
    }
  }
  return replyError(ctx, i, 'Unknown action.');
}

async function handleReview(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  decision: 'approve' | 'reject',
  id: number | null,
) {
  if (id === null) return replyError(ctx, i, 'Invalid review item.');
  const item = ctx.reviews.get(i.guildId, id);
  if (!item) return replyError(ctx, i, 'Review item not found.');
  const who = await freshActor(ctx, i);
  const needed = item.kind === 'intelligence' || item.kind === 'case-submission' ? 'curator' : 'moderator';
  if (!atLeast(who.level, needed)) return replyError(ctx, i, `This requires **${needed}** access.`);
  if (item.kind === 'radar-intel' && typeof item.payload.publication === 'number')
    return decideIntelReport(ctx, i, item.payload.publication, decision === 'approve');
  if (item.kind === 'radar' && /^\d+\/\d+$/.test(item.subjectId))
    return replyError(
      ctx,
      i,
      'Open /radar evidence with the event and revision, then use /radar approve or /radar reject.',
    );
  const proposal = item.payload.proposed;
  if (
    item.kind === 'escalation' &&
    decision === 'approve' &&
    (proposal === 'detain' || proposal === 'kick' || proposal === 'ban') &&
    !i.memberPermissions.has(ESCALATION_PERMISSION[proposal])
  )
    return replyError(ctx, i, `You need the permission to ${proposal} members to confirm this.`);
  if (!ctx.reviews.resolve(i.guildId, id, decision === 'approve' ? 'approved' : 'rejected', i.user.id))
    return replyError(ctx, i, 'Already resolved by another staff member.');
  let outcome = decision === 'approve' ? 'Approved.' : 'Rejected.';
  switch (item.kind) {
    case 'verification':
      if (decision === 'approve') await ctx.verification.approve(i.guildId, item.subjectId, i.user.id);
      else await ctx.verification.deny(i.guildId, item.subjectId, i.user.id, 'rejected in review queue');
      outcome = decision === 'approve' ? `<@${item.subjectId}> verified.` : `<@${item.subjectId}> denied.`;
      break;
    case 'intelligence': {
      const [kind, raw] = item.subjectId.split(':');
      const itemId = Number(raw);
      if (kind === 'item') {
        if (decision === 'approve') ctx.intelligence.pipeline.approveReview(i.guildId, itemId);
        else ctx.intelligence.pipeline.rejectReview(i.guildId, itemId);
        outcome =
          decision === 'approve'
            ? `Item #${itemId} approved for publication.`
            : `Item #${itemId} will not be published.`;
      } else if (kind === 'correction') {
        outcome =
          decision === 'approve'
            ? `Use \`/intelligence correct item:${itemId}\` to publish the correction.`
            : 'Dismissed.';
      }
      break;
    }
    case 'report':
      ctx.db.run('UPDATE mod_reports SET status = ?, handled_by = ? WHERE guild_id = ? AND id = ?', [
        decision === 'approve' ? 'resolved' : 'dismissed',
        i.user.id,
        i.guildId,
        Number(item.subjectId),
      ]);
      break;
    case 'appeal': {
      const appeal = ctx.db.get<{ case_number: number; user_id: string }>(
        'SELECT case_number, user_id FROM appeals WHERE guild_id = ? AND id = ?',
        [i.guildId, Number(item.subjectId)],
      );
      ctx.db.run(
        'UPDATE appeals SET status = ?, decided_by = ?, decided_at = ? WHERE guild_id = ? AND id = ?',
        [
          decision === 'approve' ? 'accepted' : 'rejected',
          i.user.id,
          Date.now(),
          i.guildId,
          Number(item.subjectId),
        ],
      );
      if (appeal && decision === 'approve') {
        const c = ctx.cases.get(i.guildId, appeal.case_number);
        if (c && !c.revertedAt) outcome = `Appeal accepted. ${await revertCase(ctx, i.guild, c, i.user.id)}`;
      }
      break;
    }
    case 'case-submission':
      decideSubmission(
        ctx.db,
        i.guildId,
        Number(item.subjectId),
        decision === 'approve',
        i.user.id,
        Date.now(),
      );
      outcome =
        decision === 'approve'
          ? `Case #${item.subjectId} approved. It joins the case-of-the-week rotation.`
          : `Case #${item.subjectId} declined.`;
      break;
    case 'escalation': {
      const proposed = item.payload.proposed;
      if (decision === 'approve' && (proposed === 'detain' || proposed === 'kick' || proposed === 'ban'))
        outcome = await applyEscalation(
          ctx,
          i.guild,
          item.subjectId,
          proposed,
          who.actor,
          i.memberPermissions,
          Number(item.payload.warnings) || 0,
        );
      else if (decision === 'reject') outcome = 'Dismissed. No action taken.';
      break;
    }
    case 'automod': {
      if (decision === 'reject') {
        // False positive: lift any automatic measure and restore the removed content for the record.
        const caseNumber = Number(item.payload.caseNumber);
        const c = Number.isFinite(caseNumber) ? ctx.cases.get(i.guildId, caseNumber) : undefined;
        if (c && !c.revertedAt) await revertCase(ctx, i.guild, c, i.user.id);
        const channelId = typeof item.payload.channelId === 'string' ? item.payload.channelId : null;
        const content = typeof item.payload.content === 'string' ? item.payload.content : null;
        if (channelId && content) {
          const ch = await i.guild.channels.fetch(channelId).catch(() => null);
          if (ch?.isSendable())
            await ch.send({
              embeds: [
                ok(ctx, 'Restored message', truncate(sanitizeInline(content), 3500)).setFooter({
                  text: `Originally posted by ${item.subjectId} · removed in error by EPOCH anti-spam`,
                }),
              ],
              allowedMentions: { parse: [] },
            });
        }
        outcome = 'Marked as a false positive: measures reverted and content restored.';
      }
      break;
    }
    case 'channel-suggestion': {
      const row = ctx.db.get<{ suggested: string }>(
        'SELECT suggested FROM ein_channel_suggestions WHERE guild_id = ? AND channel_id = ?',
        [i.guildId, item.subjectId],
      );
      if (row && decision === 'approve') {
        for (const slug of JSON.parse(row.suggested) as string[]) {
          const t = ctx.research.topic(i.guildId, slug);
          if (t && !t.channels.includes(item.subjectId))
            ctx.research.upsertTopic(i.guildId, { ...t, channels: [...t.channels, item.subjectId] });
        }
      }
      ctx.db.run('UPDATE ein_channel_suggestions SET status = ? WHERE guild_id = ? AND channel_id = ?', [
        decision === 'approve' ? 'accepted' : 'dismissed',
        i.guildId,
        item.subjectId,
      ]);
      break;
    }
  }
  await i.update({ components: [] }).catch(() => undefined);
  await i.followUp({
    embeds: [ok(ctx, `Review #${id} · ${decision}d`, outcome)],
    flags: MessageFlags.Ephemeral,
  });
  await logTo(
    ctx,
    i.guildId,
    item.kind === 'intelligence' ? 'intelligence-review' : 'moderation-logs',
    ok(ctx, `Review #${id} ${decision}d`, `${item.kind} · by <@${i.user.id}>\n${outcome}`),
  );
  return undefined;
}

async function handleEin(ctx: AppContext, i: ButtonInteraction<'cached'>, action: string, id: number | null) {
  if (id === null) return replyError(ctx, i, 'Invalid item.');
  const item = ctx.research.item(i.guildId, id);
  if (!item) return replyError(ctx, i, 'That item is no longer in the library.');
  switch (action) {
    case 'related': {
      if (!ctx.research.itemAvailable(item)) return replyError(ctx, i, 'No such item in the library.');
      await defer(i);
      return reply(i, ok(ctx, `Related to #${id}`, relatedLines(ctx, item)));
    }
    case 'analyze': {
      const rl = ctx.limiter.hit(`ein-analyze:${i.guildId}:${i.user.id}`, 5, 3_600_000);
      if (!rl.ok) return replyError(ctx, i, 'Analysis limit reached — try again later.');
      await defer(i);
      return analyzeItem(ctx, i, id);
    }
    case 'save':
      if (!ctx.research.itemAvailable(item))
        return replyError(ctx, i, 'This research is not available to save yet.');
      ctx.db.run(
        'INSERT OR IGNORE INTO ein_saved (guild_id, user_id, item_id, created_at) VALUES (?, ?, ?, ?)',
        [i.guildId, i.user.id, id, Date.now()],
      );
      return i.reply({
        embeds: [ok(ctx, 'Saved', 'Find it with `/research saved`.')],
        flags: MessageFlags.Ephemeral,
      });
    case 'discuss': {
      const msg = i.message;
      if (msg.hasThread && msg.thread)
        return i.reply({ content: `Discussion: ${msg.thread.url}`, flags: MessageFlags.Ephemeral });
      const rl = ctx.limiter.hit(`ein-discuss:${i.guildId}:${i.user.id}`, 3, 600_000);
      if (!rl.ok) return replyError(ctx, i, 'Please wait before opening another discussion.');
      const thread = await msg.startThread({
        name: truncate(item.title, 95),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
        reason: `Discussion requested by ${i.user.tag}`,
      });
      return i.reply({ content: `Discussion opened: ${thread.url}`, flags: MessageFlags.Ephemeral });
    }
    case 'report': {
      const modal = new ModalBuilder()
        .setCustomId(CID.einReportModal(id))
        .setTitle('Report inaccuracy')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId('detail')
              .setLabel('What is inaccurate? Include a source if possible.')
              .setStyle(TextInputStyle.Paragraph)
              .setMinLength(10)
              .setMaxLength(1000)
              .setRequired(true),
          ),
        );
      return i.showModal(modal);
    }
  }
  return replyError(ctx, i, 'Unknown action.');
}

export async function handleSelect(ctx: AppContext, i: StringSelectMenuInteraction<'cached'>) {
  const control = parseCustomId(i.customId);
  if (control?.ns === 'horizon') return handleHorizonSelect(ctx, i);
  if (control?.ns === 'annual') return handleAnnualSelect(ctx, i, control);
  if (control?.ns === 'explore') return handleExploreSelect(ctx, i, control);
  if (control?.ns === 'search' && control.action === 'save') return handleSearchSave(ctx, i, control);
  if (
    [CID.forecastInbox, CID.observatoryView].some((id) => id === i.customId) &&
    !featureEnabled(ctx.db, i.guildId, 'forecasts')
  )
    return replyError(ctx, i, 'Forecasts are paused in this server.');
  if (i.customId === CID.forecastInbox) return selectResolutionQuestion(ctx, i);
  if (i.customId === CID.observatoryView) {
    const v = technology(ctx, i.guildId, i.values[0] ?? '');
    if (!v) return replyError(ctx, i, 'Unknown technology.');
    return i.update({ ...v, allowedMentions: { parse: [] } });
  }
  const allowed = SELECTABLE[i.customId];
  if (!allowed) return replyError(ctx, i, 'Unknown menu.');
  const rl = ctx.limiter.hit(`roles:${i.guildId}:${i.user.id}`, 8, 60_000);
  if (!rl.ok) return replyError(ctx, i, 'Too many changes — wait a minute.');
  const verified = ctx.store.roleId(i.guildId, 'verified');
  if (verified && !i.member.roles.cache.has(verified))
    return replyError(ctx, i, 'Verify your account first.');
  // Only template keys from the matching group are honoured; anything else is ignored.
  const chosen = new Set(i.values.filter((v) => allowed.has(v)));
  const add: string[] = [];
  const remove: string[] = [];
  for (const key of allowed) {
    const id = ctx.store.roleId(i.guildId, key);
    if (!id) continue;
    const has = i.member.roles.cache.has(id);
    if (chosen.has(key) && !has) add.push(id);
    if (!chosen.has(key) && has) remove.push(id);
  }
  await defer(i);
  if (add.length) await i.member.roles.add(add, 'EPOCH: self-assigned role');
  if (remove.length) await i.member.roles.remove(remove, 'EPOCH: self-assigned role');
  return reply(i, ok(ctx, 'Roles updated', `${add.length} added · ${remove.length} removed`));
}

export async function handleModal(ctx: AppContext, i: ModalSubmitInteraction<'cached'>) {
  const p = parseCustomId(i.customId);
  if (!p) return replyError(ctx, i, 'Unknown form.');
  if (p.ns === 'reminder') return saveReminder(ctx, i, p);
  if (p.ns === 'horizon') return handleHorizonModal(ctx, i, p);
  if (p.ns === 'annual') return handleAnnualModal(ctx, i, p);
  if (['forecastx', 'proposal', 'predict'].includes(p.ns) && !featureEnabled(ctx.db, i.guildId, 'forecasts'))
    return replyError(ctx, i, 'Forecasts are paused in this server.');
  if (p.ns === 'ein' && !featureEnabled(ctx.db, i.guildId, 'research'))
    return replyError(ctx, i, 'Research is paused in this server.');
  if (p.ns === 'verify' && p.action === 'modal' && p.args[0]) return submitTextChallenge(ctx, i, p.args[0]);
  if (p.ns === 'partner') return handleCommunityModal(ctx, i, p);
  if (p.ns === 'forecastx' || p.ns === 'proposal') return forecastCommunityModal(ctx, i, p);
  if (p.ns === 'predict' && p.action === 'modal') {
    const q = ctx.forecasts.get(intArg(p, 0) ?? -1);
    if (!q || q.guild_id !== i.guildId) return replyError(ctx, i, 'Unknown question.');
    const rl = ctx.limiter.hit(`predict:${i.guildId}:${i.user.id}`, 20, 3_600_000);
    if (!rl.ok) return replyError(ctx, i, 'You are updating predictions very quickly — try again later.');
    const prob = parseProbability(i.fields.getTextInputValue('probability'));
    if (prob === null)
      return replyError(ctx, i, 'Enter a probability between 1 and 99 (for example 70 or 70%).');
    const r = ctx.forecasts.predict(q.id, i.user.id, prob);
    if (!r.ok) return replyError(ctx, i, r.reason);
    await defer(i);
    await refreshCard(ctx, q);
    return reply(
      i,
      ok(
        ctx,
        `Prediction recorded · #${q.id}`,
        `**${Math.round(prob * 100)}%** YES${r.previous !== null ? ` (was ${Math.round(r.previous * 100)}%)` : ''}. You can update it until the question closes.`,
      ),
    );
  }
  if (p.ns === 'ein' && p.action === 'reportmodal') {
    const id = intArg(p, 0);
    const item = id !== null ? ctx.research.item(i.guildId, id) : undefined;
    if (!item) return replyError(ctx, i, 'Item not found.');
    const rl = ctx.limiter.hit(`ein-report:${i.guildId}:${i.user.id}`, 5, 3_600_000);
    if (!rl.ok) return replyError(ctx, i, 'Please wait before sending more reports.');
    const detail = i.fields.getTextInputValue('detail');
    const reviewId = ctx.reviews.add(
      i.guildId,
      'intelligence',
      `correction:${item.id}`,
      `Inaccuracy reported for #${item.id} “${item.title.slice(0, 100)}”: ${detail.slice(0, 300)}`,
      { reporter: i.user.id },
    );
    const e = warn(
      ctx,
      `Inaccuracy report · review #${reviewId}`,
      `${itemLine(item)}\n\n${sanitizeInline(detail)}`,
    );
    field(e, 'Reporter', `<@${i.user.id}>`);
    await logTo(ctx, i.guildId, 'intelligence-review', e);
    return i.reply({
      embeds: [
        ok(ctx, 'Thank you', 'Curators will review this item. Corrections are published when warranted.'),
      ],
      flags: MessageFlags.Ephemeral,
    });
  }
  if (p.ns === 'appeal' && p.action === 'modal') {
    const n = intArg(p, 0);
    const c = n !== null ? ctx.cases.get(i.guildId, n) : undefined;
    if (!c || c.targetId !== i.user.id) return replyError(ctx, i, 'You can only appeal your own cases.');
    const statement = i.fields.getTextInputValue('statement');
    const entry = ctx.db.tx(() => {
      const res = ctx.db.run(
        'INSERT OR IGNORE INTO appeals (guild_id, case_number, user_id, statement, created_at) VALUES (?, ?, ?, ?, ?)',
        [i.guildId, c.caseNumber, i.user.id, statement, Date.now()],
      );
      if (res.changes !== 1) return null;
      const reviewId = ctx.reviews.add(
        i.guildId,
        'appeal',
        String(res.lastInsertRowid),
        `Appeal of case #${c.caseNumber} by <@${i.user.id}>`,
      );
      return { appealId: res.lastInsertRowid, reviewId };
    });
    if (!entry) return replyError(ctx, i, 'You already appealed this case.');
    const { appealId, reviewId } = entry;
    await defer(i);
    const { reviewButtons } = await import('../moderation/actions.js');
    await logTo(
      ctx,
      i.guildId,
      'member-reports',
      warn(
        ctx,
        `Appeal #${appealId} · case #${c.caseNumber} · review #${reviewId}`,
        sanitizeInline(statement),
      ),
      reviewButtons(reviewId),
    );
    return reply(
      i,
      ok(
        ctx,
        'Appeal submitted',
        'Staff will review it. Check your private status with `/appeal-status mine`.',
      ),
    );
  }
  if (p.ns === 'casesub' && p.action === 'modal') {
    const draft = parseDraft(p.args[0] ?? '', {
      headline: i.fields.getTextInputValue('headline'),
      url: i.fields.getTextInputValue('url'),
      clues: i.fields.getTextInputValue('clues'),
      answers: i.fields.getTextInputValue('answers'),
      why: i.fields.getTextInputValue('why'),
    });
    if (typeof draft === 'string')
      return replyError(ctx, i, `${draft} Nothing was saved; run /submit-case again.`);
    await defer(i);
    const now = Date.now();
    const id = ctx.db.tx(() =>
      submissionsToday(ctx.db, i.guildId, i.user.id, now) < MAX_SUBMISSIONS_PER_DAY
        ? saveSubmission(ctx.db, i.guildId, i.user.id, draft, now)
        : null,
    );
    if (id === null)
      return replyError(ctx, i, `You can submit up to ${MAX_SUBMISSIONS_PER_DAY} cases per day.`);
    const reviewId = ctx.reviews.add(
      i.guildId,
      'case-submission',
      String(id),
      `Case submission #${id} by <@${i.user.id}>`,
    );
    const channel = ctx.store.channelId(i.guildId, 'staff-log') ? 'staff-log' : 'moderation-logs';
    await logTo(
      ctx,
      i.guildId,
      channel,
      reviewEmbed(getSubmission(ctx.db, i.guildId, id)!),
      reviewButtons(reviewId),
    );
    return reply(
      i,
      ok(
        ctx,
        `Case #${id} submitted`,
        'Thanks! A curator will review it. If it is approved it runs as a case of the week, credited to you.',
      ),
    );
  }
  if (p.ns === 'suggest' && p.action === 'modal') {
    const anon = p.args[0] !== '0';
    const content = i.fields.getTextInputValue('content').trim();
    if (content.length < 10 || content.length > 1500)
      return replyError(ctx, i, 'Write a suggestion between 10 and 1,500 characters.');
    await defer(i);
    const id = ctx.db.tx(() =>
      ctx.engagement.suggestionsToday(i.guildId, i.user.id) < 5
        ? ctx.engagement.addSuggestion(i.guildId, i.user.id, content, anon)
        : null,
    );
    if (id === null) return replyError(ctx, i, 'You can submit up to 5 suggestions per day.');
    const chId = ctx.store.channelId(i.guildId, 'suggestions');
    const e = ok(ctx, `Suggestion #${id}`, sanitizeInline(content)).setFooter({
      text: anon ? 'Submitted anonymously via /suggest' : `Suggested by ${i.user.tag}`,
    });
    let posted = false;
    if (chId) {
      try {
        const ch = await i.guild.channels.fetch(chId);
        if (ch?.isThreadOnly()) {
          const post = await ch.threads.create({
            name: `Suggestion #${id}`,
            message: { embeds: [e], allowedMentions: { parse: [] } },
          });
          ctx.engagement.setSuggestionMessage(id, post.id);
          posted = true;
        } else if (ch?.isSendable()) {
          const m = await ch.send({ embeds: [e], allowedMentions: { parse: [] } });
          ctx.engagement.setSuggestionMessage(id, m.id);
          posted = true;
        }
      } catch (err) {
        ctx.log.warn(
          { guildId: i.guildId, suggestionId: id, code: (err as { code?: number | string }).code },
          'suggestion saved but channel delivery was not confirmed',
        );
      }
    }
    return reply(
      i,
      ok(
        ctx,
        `Suggestion #${id} submitted`,
        posted
          ? anon
            ? 'Posted anonymously. Thank you!'
            : 'Posted. Thank you!'
          : 'Your suggestion was saved. Posting to the suggestions channel could not be confirmed.',
      ),
    );
  }
  return replyError(ctx, i, 'Unknown form.');
}
