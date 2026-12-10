import { publicationModes } from '../radar/policy.js';
import {
  ChannelType,
  InteractionContextType,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { parseJson } from '../database/db.js';
import { cleanText, strength } from '../radar/analysis.js';
import { interpret } from '../radar/interpretation.js';
import { radarEmbed } from '../radar/publisher.js';
import { radarSourceGate } from '../radar/service.js';
import type { EvidenceDetails, RadarCard } from '../radar/repository.js';
import { atLeast, requiredLevel } from '../security/authz.js';
import { absTime, field, relTime } from '../services/embeds.js';
import type { Command } from './types.js';
import { defer, ok, reply, replyError } from './util.js';

const page = (s: SlashCommandSubcommandBuilder) =>
  s.addIntegerOption((o) => o.setName('page').setDescription('Page').setMinValue(1).setMaxValue(100));
const event = (s: SlashCommandSubcommandBuilder) =>
  s.addIntegerOption((o) =>
    o.setName('event').setDescription('Discovery ID').setMinValue(1).setRequired(true),
  );
const exact = (s: SlashCommandSubcommandBuilder) =>
  event(s).addIntegerOption((o) =>
    o.setName('revision').setDescription('Revision').setMinValue(1).setRequired(true),
  );
const target = (s: SlashCommandSubcommandBuilder) =>
  s.addStringOption((o) =>
    o.setName('target').setDescription('Model, family or lab').setRequired(true).setMaxLength(100),
  );
const source = (s: SlashCommandSubcommandBuilder) =>
  s.addStringOption((o) =>
    o
      .setName('source')
      .setDescription('Approved source')
      .setAutocomplete(true)
      .setMaxLength(60)
      .setRequired(true),
  );
const note = (s: SlashCommandSubcommandBuilder) =>
  s.addStringOption((o) =>
    o.setName('reason').setDescription('Audit reason').setMaxLength(750).setRequired(true),
  );

const slash = new SlashCommandBuilder()
  .setName('radar')
  .setDescription('Radar intelligence')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    page(s.setName('latest').setDescription('Latest discoveries')).addBooleanOption((o) =>
      o.setName('watching').setDescription('Only followed targets'),
    ),
  )
  .addSubcommand((s) => page(target(s.setName('model').setDescription('Search models'))))
  .addSubcommand((s) => page(target(s.setName('lab').setDescription('Browse a laboratory'))))
  .addSubcommand((s) =>
    event(s.setName('evidence').setDescription('Inspect evidence')).addIntegerOption((o) =>
      o.setName('revision').setDescription('Review revision (staff)').setMinValue(1),
    ),
  )
  .addSubcommand((s) => page(event(s.setName('timeline').setDescription('Published timeline'))))
  .addSubcommand((s) => event(s.setName('compare').setDescription('Compare artifact versions')))
  .addSubcommand((s) => target(s.setName('watch').setDescription('Follow a target')))
  .addSubcommand((s) => target(s.setName('unwatch').setDescription('Unfollow a target')))
  .addSubcommand((s) => s.setName('watchlist').setDescription('View your watchlist'))
  .addSubcommand((s) => source(s.setName('scan').setDescription('Queue a source scan')))
  .addSubcommand((s) => s.setName('status').setDescription('Scanner health'))
  .addSubcommand((s) => page(s.setName('sources').setDescription('Source health')))
  .addSubcommand((s) => page(s.setName('review').setDescription('Pending reviews')))
  .addSubcommand((s) => exact(s.setName('approve').setDescription('Approve a revision')))
  .addSubcommand((s) =>
    note(exact(s.setName('reject').setDescription('Reject a revision'))).addBooleanOption((o) =>
      o.setName('more-evidence').setDescription('Request more evidence'),
    ),
  )
  .addSubcommand((s) =>
    note(event(s.setName('correct').setDescription('Correct a discovery'))).addStringOption((o) =>
      o
        .setName('status')
        .setDescription('Correction status')
        .setRequired(true)
        .addChoices(
          ...['disputed', 'retracted', 'unresolved', 'superseded'].map((v) => ({ name: v, value: v })),
        ),
    ),
  )
  .addSubcommandGroup((g) =>
    g
      .setName('configure')
      .setDescription('Radar settings')
      .addSubcommand((s) =>
        s
          .setName('server')
          .setDescription('Server opt-in')
          .addBooleanOption((o) => o.setName('enabled').setDescription('Enable server reviews')),
      )
      .addSubcommand((s) =>
        s
          .setName('publication-mode')
          .setDescription('Set publication mode')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Publication policy')
              .setRequired(true)
              .addChoices(...publicationModes.map((mode) => ({ name: mode, value: mode }))),
          ),
      )
      .addSubcommand((s) =>
        s
          .setName('auto-publish-threshold')
          .setDescription('Set hybrid score floor')
          .addIntegerOption((o) =>
            o
              .setName('score')
              .setDescription('Minimum score (85–100)')
              .setRequired(true)
              .setMinValue(85)
              .setMaxValue(100),
          ),
      )
      .addSubcommand((s) =>
        s
          .setName('alert-channel')
          .setDescription('Set alert channel')
          .addChannelOption((o) =>
            o
              .setName('channel')
              .setDescription('Destination channel')
              .setRequired(true)
              .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
          )
          .addBooleanOption((o) => o.setName('flash-only').setDescription('Flash destination only')),
      )
      .addSubcommand((s) =>
        s
          .setName('flash-threshold')
          .setDescription('Set Flash score floor')
          .addIntegerOption((o) =>
            o
              .setName('score')
              .setDescription('Minimum Flash score (85–100)')
              .setRequired(true)
              .setMinValue(85)
              .setMaxValue(100),
          ),
      )
      .addSubcommand((s) => s.setName('retention').setDescription('View retention'))
      .addSubcommand((s) =>
        s
          .setName('notifications')
          .setDescription('Set role notifications')
          .addBooleanOption((o) =>
            o.setName('enabled').setDescription('Ping the opt-in role').setRequired(true),
          ),
      ),
  )
  .addSubcommand((s) => s.setName('pause').setDescription('Pause publication'))
  .addSubcommand((s) => s.setName('resume').setDescription('Resume publication'))
  .addSubcommand((s) => page(s.setName('publications').setDescription('Publication history')))
  .addSubcommand((s) => note(event(s.setName('retract').setDescription('Retract a discovery'))))
  .addSubcommandGroup((g) =>
    g
      .setName('source')
      .setDescription('Manage source intake')
      .addSubcommand((s) => source(s.setName('source-add').setDescription('Add approved source')))
      .addSubcommand((s) => source(s.setName('source-enable').setDescription('Enable source intake')))
      .addSubcommand((s) => source(s.setName('source-disable').setDescription('Disable source intake'))),
  )
  .addSubcommand((s) => source(s.setName('rescan').setDescription('Retry failed checkpoints')))
  .addSubcommand((s) => exact(s.setName('interpret').setDescription('Private SI interpretation')))
  .addSubcommand((s) =>
    s
      .setName('report')
      .setDescription('Radar reports')
      .addStringOption((o) =>
        o
          .setName('period')
          .setDescription('Reporting window')
          .setRequired(true)
          .addChoices(...['daily', 'weekly', 'monthly'].map((value) => ({ name: value, value }))),
      ),
  );

function label(card: RadarCard) {
  return `**RADAR-${card.id}** · ${card.identifier} · ${card.lab}\nRevision ${card.revision} · ${card.category === 'official model announcement' ? 'Verified official source' : strength(card.score)}`;
}

function channelId(ctx: AppContext, guild: string) {
  return ctx.radar.repo.guild(guild)?.channel_id ?? ctx.store.channelId(guild, 'ai-radar');
}

export function approveRadar(ctx: AppContext, guild: string, id: number, rev: number, actor: string) {
  return (
    ctx.cfg.radar.enabled &&
    ctx.radar.repo.review(guild, id, rev, actor, 'approved', '', channelId(ctx, guild))
  );
}

function timeline(ctx: AppContext, guild: string, id: number, p = 1) {
  const rows = ctx.radar.repo.timeline(guild, id, p);
  return ok(
    ctx,
    `RADAR-${id} published timeline`,
    rows.map((r) => `Revision ${r.revision} · ${r.status} · ${absTime(r.created_at)}`).join('\n') ||
      'No entries on this page.',
  );
}

const safeTarget = /^[a-z0-9][a-z0-9 ._/-]{0,99}$/i;
const disabled = 'Radar is disabled for this server.';

export const radarCommand: Command = {
  data: slash.toJSON(),
  async autocomplete(ctx, i) {
    const query = i.options.getFocused().toLowerCase();
    const enabled = new Set(
      ctx.radar.repo
        .sources()
        .filter((s) => s.enabled)
        .map((s) => s.id),
    );
    await i.respond(
      [...enabled]
        .filter((id) => id.includes(query))
        .slice(0, 25)
        .map((id) => ({ name: id, value: id })),
    );
  },
  async execute(ctx, i, actor) {
    const name = i.options.getSubcommand();
    if (!atLeast(actor.level, requiredLevel('radar', name)))
      return replyError(ctx, i, 'This requires staff access.');
    await defer(i);
    const { repo, cfg } = ctx.radar;
    const guild = i.guildId;
    const state = repo.guild(guild);
    const response = (title: string, content: string) => reply(i, ok(ctx, title, content));
    const err = (message: string) => replyError(ctx, i, message);
    const p = i.options.getInteger('page') ?? 1;
    const id = i.options.getInteger('event') ?? 0;
    const rev = i.options.getInteger('revision');
    const selected = i.options.getString('source') ?? '';
    const selectedTarget = (i.options.getString('target') ?? '').trim();
    const reason = cleanText(i.options.getString('reason') ?? '', 750);
    if (!cfg.radar.enabled) return err('Radar is disabled in the bot configuration.');
    if (!state?.enabled && !['server', 'status', 'sources', 'retention'].includes(name)) return err(disabled);
    switch (name) {
      case 'server': {
        const enabled = i.options.getBoolean('enabled');
        if (enabled !== null) repo.configure(guild, i.user.id, enabled, !!state?.paused);
        const active = repo.guild(guild);
        const destination = channelId(ctx, guild);
        return response(
          'Radar configuration',
          `Server ${active?.enabled ? 'enabled' : 'disabled'} · ${active?.publication_mode ?? 'manual'} mode` +
            (active?.paused ? ' · delivery paused' : '') +
            `\nDestination ${destination ? `<#${destination}>` : 'unset'}`,
        );
      }
      case 'publication-mode': {
        const value = i.options.getString('mode', true);
        const mode = publicationModes.find((entry) => entry === value);
        if (!mode || !repo.configurePublication(guild, i.user.id, { publication_mode: mode }))
          return err('Invalid mode.');
        ctx.radar.publishNow();
        return response('Radar publication mode', `This server now uses ${mode} mode.`);
      }
      case 'alert-channel': {
        const channel = i.options.getChannel('channel', true);
        if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].some((type) => type === channel.type))
          return err('Choose a text or announcement channel.');
        const flash = i.options.getBoolean('flash-only');
        repo.configurePublication(
          guild,
          i.user.id,
          flash ? { flash_channel_id: channel.id } : { channel_id: channel.id },
        );
        return response(
          'Radar alert channel',
          `${flash ? 'Radar Flash' : 'Radar'} destination set to <#${channel.id}>.`,
        );
      }
      case 'auto-publish-threshold':
      case 'flash-threshold': {
        const score = i.options.getInteger('score', true);
        if (score < 85 || score > 100) return err('Threshold must be between 85 and 100.');
        repo.configurePublication(
          guild,
          i.user.id,
          name === 'auto-publish-threshold' ? { auto_publish_threshold: score } : { flash_threshold: score },
        );
        return response('Radar threshold updated', `${name} set to ${score}/100.`);
      }
      case 'notifications': {
        const enabled = i.options.getBoolean('enabled', true);
        repo.configurePublication(guild, i.user.id, { notifications: Number(enabled) });
        return response(
          'Radar notifications',
          enabled ? 'The managed opt-in role can be mentioned.' : 'Role notifications are off.',
        );
      }
      case 'pause':
      case 'resume':
        repo.configure(guild, i.user.id, true, name === 'pause');
        if (name === 'resume') ctx.radar.publishNow();
        return response(
          'Radar publication',
          name === 'pause' ? 'Paused for this server.' : 'Resumed for this server.',
        );
      case 'source-add':
      case 'source-enable':
      case 'source-disable':
        if (!repo.guildSource(guild, selected, name !== 'source-disable', i.user.id))
          return err('Select an enabled approved source.');
        return response('Radar source preferences', `Updated new-review intake for ${selected}.`);
      case 'scan':
      case 'rescan':
        if (!repo.enqueue(selected, name === 'rescan', guild, i.user.id))
          return err('Select an enabled approved source.');
        ctx.radar.kick();
        return response('Radar scan queued', selected);
      case 'sources': {
        const rows = repo.sources().slice((p - 1) * 8, p * 8);
        return response(
          `Radar sources · page ${p}`,
          rows
            .map((s) => {
              const def = ctx.radar.sources.get(s.id);
              const gated = def ? radarSourceGate(def) : null;
              return (
                `**${s.id}** · ${s.enabled ? (s.failures ? `failing (${s.failures})` : 'enabled') : gated ? 'gated by permissions registry' : 'disabled'} · ${def?.lab ?? ''}\n` +
                (gated ? `${gated.slice(0, 200)}\n` : '') +
                (def ? `[Ownership record](${def.ownership}) · ` : '') +
                (s.error ?? (s.last_success ? `last poll ${relTime(s.last_success)}` : 'awaiting poll'))
              );
            })
            .join('\n') || 'No sources on this page.',
        );
      }
      case 'status': {
        const m = repo.metrics(guild);
        const bytes = await ctx.radar.cache.size().catch(() => null);
        const e = ok(
          ctx,
          'EPOCH Radar status',
          `Server reviews ${state?.enabled ? 'enabled' : 'disabled'} · publication ${state?.paused ? 'paused' : 'active'}`,
        );
        field(
          e,
          'Sources',
          `${m.sources} enabled · ${m.succeeding} checked successfully · ${m.failing} failing`,
        );
        field(e, 'Last successful poll', m.last_success ? relTime(m.last_success) : 'None yet', true);
        field(e, 'Next source poll', m.next_poll ? relTime(m.next_poll) : 'Due when scheduled', true);
        field(
          e,
          'Acquisition',
          `${m.artifacts} hashes · ${bytes ?? 'unknown'} cache bytes / ${cfg.radar.maxCacheBytes} · ${m.queued} queued or running · ${m.dead} dead`,
        );
        field(
          e,
          'Moderation',
          `${m.discoveries} discoveries · ${m.pending} pending · ${m.approved} approved revisions · ${m.rejected} rejected revisions`,
        );
        field(
          e,
          'Recovery',
          `${m.unknown} ambiguous deliveries · ${m.continued} carried-forward observations`,
        );
        const calls =
          repo.db.get<{ n: number }>(
            "SELECT count(*) AS n FROM si_usage WHERE guild_id = ? AND purpose = 'radar' AND created_at > ?",
            [guild, Date.now() - 86_400_000],
          )?.n ?? 0;
        field(
          e,
          'Runtime',
          `Started ${relTime(ctx.radar.startedAt)} · mean successful stage ${Math.round(m.avg_scan_ms ?? 0)} ms · SI ${calls} calls in 24h`,
        );
        return reply(i, e);
      }
      case 'retention':
        return response(
          'Radar retention',
          `Raw cache ${cfg.radar.artifactRetentionDays} days and ${cfg.radar.maxCacheBytes} bytes. Scan logs ${cfg.radar.evidenceRetentionDays} days. Review and evidence history is retained in SQLite.`,
        );
      case 'latest':
      case 'model':
      case 'lab':
      case 'review': {
        const rows = repo.list(
          guild,
          name === 'review' ? 'pending' : 'approved',
          p,
          name === 'model' ? selectedTarget : undefined,
          name === 'lab' ? selectedTarget : undefined,
          i.options.getBoolean('watching') ? i.user.id : undefined,
        );
        return response(
          `Radar ${name} · page ${p}`,
          rows.map(label).join('\n\n') || 'No entries on this page.',
        );
      }
      case 'evidence': {
        const staff = rev && atLeast(actor.level, 'moderator');
        if (rev && !staff) return err('Only moderators can view a specific review revision.');
        const card = staff ? repo.staffCard(guild, id, rev) : repo.publicCard(guild, id);
        if (!card) return err('Discovery or revision unavailable in this server.');
        return reply(
          i,
          radarEmbed(
            cfg,
            card,
            true,
            repo.correction(guild, id),
            !staff || repo.publicCard(guild, id)?.revision === rev,
          ),
        );
      }
      case 'interpret': {
        if (!cfg.radar.interpretation || !ctx.settings.siEnabled(guild) || !ctx.gateway.available)
          return err('Radar SI interpretation is unavailable.');
        const card = rev ? repo.staffCard(guild, id, rev) : undefined;
        if (!card) return err('Revision unavailable.');
        const result = await interpret(ctx.gateway, guild, i.user.id, card);
        return result
          ? response('Private SI interpretation', Object.values(result).join('\n\n'))
          : err('A zero-cost SI interpretation was unavailable. The deterministic evidence is available.');
      }
      case 'timeline':
        return reply(i, timeline(ctx, guild, id, p));
      case 'compare':
        return compare(ctx, i, id);
      case 'watch':
      case 'unwatch':
        if (!safeTarget.test(selectedTarget))
          return err('Enter a valid model identifier, family or laboratory.');
        return response(
          'Radar watchlist',
          repo.watch(guild, i.user.id, selectedTarget.toLowerCase(), name === 'unwatch')
            ? 'Watchlist updated.'
            : 'No change. A watchlist can hold up to 25 targets.',
        );
      case 'watchlist':
        return response(
          'Radar watchlist',
          repo
            .listWatches(guild, i.user.id)
            .map((s) => `• ${s}`)
            .join('\n') || 'Your watchlist is empty.',
        );
      case 'approve':
        return rev && approveRadar(ctx, guild, id, rev, i.user.id)
          ? response('Radar review approved', `RADAR-${id} revision ${rev} queued for publication.`)
          : err('Review revision is stale, already decided, unavailable, or has no configured destination.');
      case 'reject':
        return rev &&
          reason.trim() &&
          repo.review(
            guild,
            id,
            rev,
            i.user.id,
            i.options.getBoolean('more-evidence') ? 'more-evidence' : 'rejected',
            reason,
          )
          ? response('Radar review updated', `Recorded the decision for RADAR-${id} revision ${rev}.`)
          : err('Review revision is stale, already decided, or unavailable.');
      case 'publications':
        return response(
          `Radar publications · page ${p}`,
          repo
            .publications(guild, p)
            .map(
              (r) =>
                `**RADAR-${r.event_id}** r${r.revision} · ${r.state} · ${r.is_flash ? 'Flash' : r.approval_kind}` +
                (r.message_id
                  ? ` · [Discord message](https://discord.com/channels/${guild}/${r.channel_id}/${r.message_id})`
                  : ''),
            )
            .join('\n') || 'No publication records on this page.',
        );
      case 'retract':
      case 'correct': {
        const status = name === 'retract' ? 'retracted' : i.options.getString('status', true);
        if (!reason.trim() || !repo.correct(guild, id, i.user.id, status, reason))
          return err('The published discovery or correction was unavailable.');
        ctx.radar.publishNow();
        return response('Radar correction queued', `Recorded a ${status} update for RADAR-${id}.`);
      }
      case 'report': {
        const period = i.options.getString('period', true);
        const days = period === 'daily' ? 1 : period === 'weekly' ? 7 : 30;
        const now = Date.now();
        const reports = repo.summaries(guild, now - days * 86_400_000, now).slice(0, 12);
        return response(
          `Radar ${period} report`,
          reports
            .map((r) => `**RADAR-${r.id}** · ${r.lab} · ${r.identifier}\n${r.category} · ${r.status}`)
            .join('\n\n') || 'No approved discoveries were published during this reporting window.',
        );
      }
    }
    return err('Unknown Radar subcommand.');
  },
};

async function compare(ctx: AppContext, i: ChatInputCommandInteraction<'cached'>, id: number) {
  const card = ctx.radar.repo.publicCard(i.guildId, id);
  if (!card) return replyError(ctx, i, 'Published discovery unavailable.');
  const data = parseJson<EvidenceDetails | null>(card.snapshot, null);
  const diff = parseJson<Record<string, { count: number; items: string[] }> | null>(
    ctx.radar.repo.compare(card),
    null,
  );
  const embed = radarEmbed(ctx.cfg, card, true, ctx.radar.repo.correction(i.guildId, id));
  for (const name of ['added', 'removed', 'changed']) {
    const files = diff?.[name];
    if (files)
      field(
        embed,
        `Files ${name} (${files.count})`,
        files.items
          .slice(0, 5)
          .map((v) => cleanText(v, 180))
          .join('\n'),
      );
  }
  if (data?.previous) field(embed, 'Earlier observed tokens', cleanText(data.previous.excerpt, 180));
  return reply(i, embed);
}

export async function radarButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  action: string,
  id: number | null,
) {
  if (!ctx.cfg.radar.enabled || !ctx.radar.repo.guild(i.guildId)?.enabled)
    return replyError(ctx, i, disabled);
  const card = id ? ctx.radar.repo.publicCard(i.guildId, id) : undefined;
  if (!card) return replyError(ctx, i, 'Published discovery unavailable in this server.');
  switch (action) {
    case 'evidence':
      return reply(i, radarEmbed(ctx.cfg, card, true, ctx.radar.repo.correction(i.guildId, card.id)));
    case 'timeline':
      return reply(i, timeline(ctx, i.guildId, card.id));
    case 'follow': {
      const saved = ctx.radar.repo.watch(i.guildId, i.user.id, card.identifier.toLowerCase(), false);
      return reply(
        i,
        ok(ctx, 'Radar watchlist', saved ? `Following ${card.identifier}.` : 'No change to your watchlist.'),
      );
    }
    case 'report': {
      ctx.reviews.add(
        i.guildId,
        'radar',
        `report/${card.id}`,
        `Member flagged RADAR-${card.id} revision ${card.revision} for fact-checking.`,
        { event: card.id, revision: card.revision },
      );
      return reply(
        i,
        ok(
          ctx,
          'Radar fact-check requested',
          'A moderator can review the evidence and publish a correction.',
        ),
      );
    }
  }
  return replyError(ctx, i, 'Unknown Radar control.');
}
