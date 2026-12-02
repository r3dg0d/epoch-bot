import { OverwriteType, PermissionFlagsBits as P, type Guild, type GuildBasedChannel } from 'discord.js';
import type { AppContext } from '../context.js';
import type { Command } from './types.js';
import { actorFrom, audit, defer, ok, reply, replyError } from './util.js';
import { channel, choices, int, slash, str, sub } from '../features/commandOptions.js';
import {
  channelIssues,
  FEATURES,
  featureEnabled,
  roleIssues,
  type Feature,
} from '../features/permissions.js';
import { communityDestination, toolChannels } from '../features/communityTools.js';
import { DiscordGuildGateway } from '../discord/guildGateway.js';
import { summarizePlan } from '../provisioning/planner.js';
import { renderEdition } from '../discord/editionRender.js';
import type { ReportKind } from '../research/briefings.js';
import { atLeast } from '../security/authz.js';
import { field, sanitizeInline } from '../services/embeds.js';

export const ROUNDUPS = ['project-roundup', 'question-roundup', 'case-of-the-week'] as const;
const tools = slash('staff-tools', 'Check permissions, configure channels and preview planned content');
sub(tools, 'channel', 'Configure an opt-in channel or roundup destination', (b) => {
  choices(b, 'tool', 'Select the tool to configure', ['catch-up', ...ROUNDUPS]);
  channel(b, 'channel', 'Exact destination or catch-up channel');
  b.addBooleanOption((o) =>
    o.setName('enabled').setDescription('Turn this tool on or off in the channel').setRequired(true),
  );
});
sub(tools, 'channels', 'List opt-in channels and roundup destinations');
sub(tools, 'doctor', 'Diagnose posting, thread, history, or role permissions', (b) => {
  choices(b, 'action', 'Action you want EPOCH to perform', ['post', 'thread', 'history', 'grant-role']);
  channel(b, 'channel', 'Channel for the selected action', false);
  b.addRoleOption((o) => o.setName('role').setDescription('Role to diagnose for grant-role'));
});
sub(tools, 'preview-layout', 'Post the current read-only provisioning plan to a staff channel');
sub(tools, 'preview-announcement', 'Render draft announcement text in a staff channel', (b) => {
  str(b, 'title', 'Announcement title', 150);
  str(b, 'body', 'Draft announcement text', 3600);
});
sub(tools, 'preview-digest', 'Preview a scheduled research edition in a staff channel', (b) =>
  choices(b, 'edition', 'Edition schedule to preview', ['daily', 'weekly', 'monthly', 'annual']),
);

async function privateStaffChannel(ctx: AppContext, ch: GuildBasedChannel): Promise<boolean> {
  if (ch.isThread() || !('permissionOverwrites' in ch)) return false;
  const guild = ch.guild;
  const managedStaff = new Set(
    ['founder', 'administrator', 'moderator'].map((key) => ctx.store.roleId(guild.id, key)),
  );
  const bot = guild.members.me;
  const hasViewerRole = guild.roles.cache.some(
    (role) =>
      !managedStaff.has(role.id) &&
      !role.permissions.any([P.Administrator, P.ModerateMembers]) &&
      !(role.managed && role.tags?.botId === bot?.id) &&
      !!ch.permissionsFor(role)?.has(P.ViewChannel),
  );
  if (hasViewerRole) return false;
  for (const overwrite of ch.permissionOverwrites.cache.values()) {
    if (
      overwrite.type !== OverwriteType.Member ||
      !overwrite.allow.has(P.ViewChannel) ||
      overwrite.id === bot?.id ||
      overwrite.id === guild.ownerId
    )
      continue;
    const member = await guild.members.fetch({ user: overwrite.id, force: true }).catch(() => null);
    if (!member || !atLeast(actorFrom(ctx, guild, member).level, 'moderator')) return false;
  }
  return true;
}

export const staffToolsCommand: Command = {
  data: tools.toJSON(),
  async execute(ctx, i) {
    const { db } = ctx;
    const gid = i.guildId;
    const opts = i.options;
    const op = opts.getSubcommand();
    if (op === 'doctor') {
      const action = opts.getString('action', true) as 'post' | 'thread' | 'history' | 'grant-role';
      const ch = opts.getChannel('channel') ?? i.channel;
      const role = opts.getRole('role');
      const issues =
        action === 'grant-role'
          ? role
            ? roleIssues(i.guild, role)
            : ['Choose a role to diagnose.']
          : ch
            ? channelIssues(ch, action)
            : ['Choose a channel to diagnose.'];
      return reply(
        i,
        ok(
          ctx,
          'EPOCH permissions doctor',
          issues.join('\n') || 'EPOCH has the required permissions for this action.',
        ),
      );
    }
    if (op === 'channels') {
      const lines = ['catch-up', ...ROUNDUPS].map(
        (tool) =>
          `**${tool}** · ${
            toolChannels(db, gid, tool)
              .map((id) => `<#${id}>`)
              .join(', ') || 'off'
          }`,
      );
      return reply(i, ok(ctx, 'Community tool channels', lines.join('\n')));
    }
    if (op === 'channel') {
      const channel = opts.getChannel('channel', true);
      const enabled = opts.getBoolean('enabled', true);
      const tool = opts.getString('tool', true);
      if (enabled) {
        const issues = channelIssues(channel, tool === 'catch-up' ? 'history' : 'post');
        if (tool === 'catch-up' && (!channel.isTextBased() || !('messages' in channel)))
          issues.push('Choose a channel with message history.');
        if (tool !== 'catch-up' && !communityDestination(channel, ctx.store.roleId(gid, 'verified')))
          issues.push('Choose a server channel visible to @everyone or the Verified role.');
        if (issues.length) return replyError(ctx, i, issues.join('\n'));
        db.tx(() => {
          if (tool !== 'catch-up')
            db.run('DELETE FROM community_tool_channels WHERE guild_id = ? AND tool = ?', [gid, tool]);
          db.run('INSERT OR IGNORE INTO community_tool_channels VALUES (?, ?, ?)', [gid, tool, channel.id]);
        });
      } else {
        db.tx(() => {
          db.run('DELETE FROM community_tool_channels WHERE guild_id = ? AND tool = ? AND channel_id = ?', [
            gid,
            tool,
            channel.id,
          ]);
          if (tool === 'catch-up')
            db.run('DELETE FROM channel_catchup WHERE guild_id = ? AND channel_id = ?', [gid, channel.id]);
        });
      }
      audit(ctx, gid, i.user.id, 'community.tool-channel', { tool, channel: channel.id, enabled });
      return reply(i, ok(ctx, `Channel setting ${enabled ? 'enabled' : 'disabled'}`));
    }
    const ch = i.channel;
    await defer(i);
    if (!ch?.isSendable() || !(await privateStaffChannel(ctx, ch)))
      return replyError(ctx, i, 'Run this preview in a channel visible only to staff and EPOCH.');
    const issues = channelIssues(ch, 'post');
    const me = i.guild.members.me;
    if (op !== 'preview-announcement' && me && !ch.permissionsFor(me)?.has(P.AttachFiles))
      issues.push('Missing **Attach Files**.');
    if (issues.length) return replyError(ctx, i, issues.join('\n'));
    if (op === 'preview-digest' && !featureEnabled(db, gid, 'research'))
      return replyError(ctx, i, 'Research is disabled.');
    const embed = ok(ctx, 'Staff preview');
    if (op === 'preview-layout') {
      const { plan } = await ctx.provisioning.prepare(new DiscordGuildGateway(i.guild), { mode: 'update' });
      field(
        embed,
        'Provisioning plan',
        Object.entries(summarizePlan(plan))
          .map(([action, count]) => `${action} · ${count}`)
          .join('\n'),
      );
      field(embed, 'Blockers', plan.blockers.map(String).join('\n'));
      const detail = JSON.stringify(
        {
          blockers: plan.blockers,
          steps: plan.steps.map(({ key, kind, action }) => ({ key, kind, action })),
        },
        null,
        2,
      );
      await ch.send({
        embeds: [embed],
        files: [{ attachment: Buffer.from(detail), name: 'channel-layout-preview.json' }],
        allowedMentions: { parse: [] },
      });
    } else if (op === 'preview-announcement') {
      embed.setTitle(`Staff preview · ${sanitizeInline(opts.getString('title', true))}`);
      embed.setDescription(sanitizeInline(opts.getString('body', true)));
      await ch.send({ embeds: [embed], allowedMentions: { parse: [] } });
    } else {
      const kind = opts.getString('edition', true) as ReportKind;
      const report = renderEdition(await ctx.intelligence.briefings.build(gid, kind), gid);
      embed.setTitle(`Staff preview · ${kind} edition`);
      await ch.send({
        embeds: report.messages[0] ?? [embed],
        files: [{ attachment: Buffer.from(report.markdown), name: `${kind}-preview.md` }],
        allowedMentions: { parse: [] },
      });
    }
    return reply(i, ok(ctx, 'Preview posted in this staff channel'));
  },
};

const features = slash('features', 'Inspect or change EPOCH feature switches for this server');
sub(features, 'status', 'Show enabled features and their prerequisites');
sub(features, 'set', 'Enable or pause a server feature', (b) => {
  choices(b, 'feature', 'Feature to switch', FEATURES);
  b.addBooleanOption((o) => o.setName('enabled').setDescription('Enable this feature').setRequired(true));
});

async function prerequisites(ctx: AppContext, guild: Guild, feature: Feature) {
  const notes: string[] = [];
  const keys =
    feature === 'research'
      ? ['daily-intelligence', 'intelligence-review']
      : feature === 'forecasts'
        ? [ctx.settings.get(guild.id).community.forecasts.channel]
        : [];
  if (feature === 'research' && !ctx.cfg.intelligence.enabled)
    notes.push('The operator must enable intelligence in the runtime configuration for background research.');
  for (const key of keys) {
    const id = ctx.store.channelId(guild.id, key);
    const ch = id ? await guild.channels.fetch(id).catch(() => null) : null;
    notes.push(
      ch
        ? `<#${ch.id}> · ${channelIssues(ch, 'post').join(' ') || 'posting ready'}`
        : `Provision or configure the ${key} channel for automatic posts.`,
    );
  }
  if (feature === 'community') {
    notes.push('Catch-up needs an opted-in channel with View Channel and Read Message History.');
    notes.push('Weekly roundups need a destination with View Channel and Send Messages.');
  }
  return notes.join('\n');
}

export const featureSwitchCommand: Command = {
  data: features.toJSON(),
  async execute(ctx, i) {
    const gid = i.guildId;
    await defer(i);
    if (i.options.getSubcommand() === 'status') {
      const e = ok(ctx, 'Server features');
      for (const feature of FEATURES)
        field(
          e,
          `${feature} · ${featureEnabled(ctx.db, gid, feature) ? 'enabled' : 'paused'}`,
          await prerequisites(ctx, i.guild, feature),
        );
      return reply(i, e);
    }
    const feature = i.options.getString('feature', true) as Feature;
    if (!FEATURES.includes(feature)) return replyError(ctx, i, 'Choose a listed feature.');
    const enabled = i.options.getBoolean('enabled', true);
    const needs = enabled ? await prerequisites(ctx, i.guild, feature) : '';
    ctx.db.tx(() => {
      ctx.db.run(
        'INSERT INTO feature_switches VALUES (?, ?, ?) ON CONFLICT (guild_id, feature) DO UPDATE SET enabled = excluded.enabled',
        [gid, feature, enabled],
      );
      if (feature === 'research' && enabled && ctx.settings.intelligenceEnabled(gid))
        ctx.intelligence.enableGuild(gid, ctx.scheduler);
      audit(ctx, gid, i.user.id, 'features.set', { feature, enabled });
    });
    return reply(i, ok(ctx, `${feature} ${enabled ? 'enabled' : 'paused'}`, needs || undefined));
  },
};

const appeals = slash('appeal-status', 'Check your own appeal or mark it under review as staff');
sub(appeals, 'mine', 'Check the private status of your appeal', (b) =>
  int(b, 'case', 'Moderation case number'),
);
sub(appeals, 'reviewing', 'Mark a received appeal as under review', (b) =>
  int(b, 'id', 'Appeal number in the staff review item'),
);

export const appealStatusCommand: Command = {
  data: appeals.toJSON(),
  async execute(ctx, i) {
    const gid = i.guildId;
    const opts = i.options;
    if (opts.getSubcommand() === 'reviewing') {
      const id = opts.getInteger('id', true);
      const r = ctx.db.run(
        "UPDATE appeals SET review_started_at = ? WHERE guild_id = ? AND id = ? AND status = 'open' AND review_started_at IS NULL",
        [Date.now(), gid, id],
      );
      if (!r.changes) return replyError(ctx, i, 'No newly received appeal matched that number.');
      audit(ctx, gid, i.user.id, 'appeal.reviewing', { id });
      return reply(i, ok(ctx, 'Appeal marked under review'));
    }
    const n = opts.getInteger('case', true);
    const appeal = ctx.db.get<{
      status: string;
      created_at: number;
      review_started_at: number | null;
      decided_at: number | null;
    }>(
      'SELECT status, created_at, review_started_at, decided_at FROM appeals WHERE guild_id = ? AND case_number = ? AND user_id = ?',
      [gid, n, i.user.id],
    );
    if (!appeal) return replyError(ctx, i, 'There is no appeal filed by you for that case.');
    const status =
      appeal.status === 'open'
        ? appeal.review_started_at === null
          ? 'received'
          : 'under review'
        : appeal.status;
    return reply(
      i,
      ok(
        ctx,
        `Appeal for case #${n} · ${status}`,
        `Received <t:${Math.floor(appeal.created_at / 1000)}:f>.${appeal.decided_at ? ` Decided <t:${Math.floor(appeal.decided_at / 1000)}:f>.` : ''}`,
      ),
    );
  },
};
