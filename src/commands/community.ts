import {
  AttachmentBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { communityDashboard, configWarnings } from '../community/components.js';
import { offerCommunitySetup } from '../community/setup.js';
import { listings } from '../community/providers.js';
import { DiscordInitGateway } from '../discord/initGateway.js';
import { CATEGORIES } from '../templates/architecture.js';
import { field } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

const staffChannels = CATEGORIES.find((c) => c.key === 'administration')!.channels.map((c) => ({
  name: c.name,
  value: c.key,
}));

const data = new SlashCommandBuilder()
  .setName('community')
  .setDescription('[Admin] Community growth & utilities control panel')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s.setName('dashboard').setDescription('Members, growth, promotion, partnerships, assistant and warnings'),
  )
  .addSubcommand((s) =>
    s.setName('setup').setDescription('Preview, then provision the complete utilities system'),
  )
  .addSubcommand((s) => s.setName('status').setDescription('Short health check with configuration warnings'))
  .addSubcommand((s) =>
    s
      .setName('configure')
      .setDescription('Bot-commands hygiene, assistant limits and partnership intake')
      .addBooleanOption((o) =>
        o
          .setName('restrict-commands')
          .setDescription('Redirect nonessential EPOCH commands to #bot-commands'),
      )
      .addIntegerOption((o) =>
        o
          .setName('cleanup-seconds')
          .setDescription('Delete EPOCH’s own replies in #bot-commands after N seconds (0 = keep)')
          .setMinValue(0)
          .setMaxValue(3600),
      )
      .addBooleanOption((o) =>
        o
          .setName('assistant-conversational')
          .setDescription('Answer every message in #epoch-assistant (default: mentions/replies only)'),
      )
      .addIntegerOption((o) =>
        o
          .setName('assistant-per-user-day')
          .setDescription('Assistant requests per member per day')
          .setMinValue(1)
          .setMaxValue(1000),
      )
      .addIntegerOption((o) =>
        o
          .setName('assistant-global-hour')
          .setDescription('Assistant requests per hour, server-wide')
          .setMinValue(1)
          .setMaxValue(10_000),
      )
      .addIntegerOption((o) =>
        o
          .setName('assistant-concurrency')
          .setDescription('Simultaneous assistant requests')
          .setMinValue(1)
          .setMaxValue(8),
      )
      .addIntegerOption((o) =>
        o
          .setName('assistant-queue')
          .setDescription('Requests allowed to wait')
          .setMinValue(0)
          .setMaxValue(50),
      )
      .addBooleanOption((o) =>
        o.setName('assistant-archive').setDescription('Use the Intelligence Network archive as context'),
      )
      .addBooleanOption((o) =>
        o.setName('partnerships-open').setDescription('Accept partnership applications'),
      )
      .addStringOption((o) =>
        o
          .setName('partnerships-review-channel')
          .setDescription('Private staff channel for applications')
          .addChoices(...staffChannels),
      )
      .addIntegerOption((o) =>
        o
          .setName('partnerships-per-member')
          .setDescription('Applications per member per 30 days')
          .setMinValue(1)
          .setMaxValue(20),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('repair')
      .setDescription('Re-seed data, restore dashboards, guides and partnership announcements'),
  )
  .addSubcommand((s) =>
    s
      .setName('export')
      .setDescription('Download the community configuration and aggregate statistics (JSON)'),
  )
  .toJSON();

export const communityCommand: Command = {
  data,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const hub = ctx.community;
    const gid = i.guildId;
    if (sub === 'setup') {
      await defer(i);
      return offerCommunitySetup(ctx, i, 'utilities');
    }
    switch (sub) {
      case 'dashboard': {
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        hub.seed(gid);
        return i.editReply(await communityDashboard(ctx, i.guild, 'overview'));
      }
      case 'status': {
        const w = configWarnings(ctx, i.guild);
        return reply(
          i,
          ok(
            ctx,
            'Community status',
            w.length ? w.map((x) => `⚠ ${x}`).join('\n') : '✓ The community system is fully configured.',
          ),
        );
      }
      case 'configure': {
        const o = i.options;
        const changes: string[] = [];
        ctx.settings.update(gid, (s) => {
          const c = s.community;
          const b = (name: string, apply: (v: boolean) => void) => {
            const v = o.getBoolean(name);
            if (v !== null) {
              apply(v);
              changes.push(name);
            }
          };
          const n = (name: string, apply: (v: number) => void) => {
            const v = o.getInteger(name);
            if (v !== null) {
              apply(v);
              changes.push(name);
            }
          };
          b('restrict-commands', (v) => (c.commands.restrict = v));
          n('cleanup-seconds', (v) => (c.commands.cleanupSeconds = v));
          b('assistant-conversational', (v) => (c.assistant.conversational = v));
          n('assistant-per-user-day', (v) => (c.assistant.perUserPerDay = v));
          n('assistant-global-hour', (v) => (c.assistant.globalPerHour = v));
          n('assistant-concurrency', (v) => (c.assistant.maxConcurrent = v));
          n('assistant-queue', (v) => (c.assistant.maxQueue = v));
          b('assistant-archive', (v) => (c.assistant.archiveContext = v));
          b('partnerships-open', (v) => (c.partnerships.enabled = v));
          n('partnerships-per-member', (v) => (c.partnerships.maxApplicationsPer30Days = v));
          const rc = o.getString('partnerships-review-channel');
          if (rc) {
            c.partnerships.reviewChannel = rc;
            changes.push('partnerships-review-channel');
          }
        });
        if (changes.length) audit(ctx, gid, i.user.id, 'community.configure', { changes });
        const c = ctx.settings.get(gid).community;
        const e = ok(ctx, changes.length ? 'Community settings updated' : 'Community settings');
        field(
          e,
          '#bot-commands',
          `redirect ${c.commands.restrict ? 'on' : 'off'} · cleanup ${c.commands.cleanupSeconds ? `${c.commands.cleanupSeconds}s` : 'off'}`,
        );
        field(
          e,
          'Assistant',
          `${c.assistant.conversational ? 'conversational' : 'mention/reply/command'} · ${c.assistant.perUserPerDay}/member/day · ${c.assistant.globalPerHour}/hour · ${c.assistant.maxConcurrent} concurrent, queue ${c.assistant.maxQueue} · archive ${c.assistant.archiveContext ? 'on' : 'off'}`,
        );
        field(
          e,
          'Partnerships',
          `${c.partnerships.enabled ? 'open' : 'closed'} · review in #${c.partnerships.reviewChannel} · ${c.partnerships.maxApplicationsPer30Days}/member/30 days`,
        );
        return reply(i, e);
      }
      case 'repair': {
        await defer(i);
        const seeded = hub.seed(gid);
        const dash = await hub.refreshDashboard(gid, { create: true });
        const invites = await hub.syncInvites(i.guild).catch(() => false);
        ctx.scheduler.ensure(gid, 'community:daily', '5 0 * * *', hub.tz);
        const gw = new DiscordInitGateway(i.guild);
        let restored = 0;
        for (const key of ['bump', 'bot-commands', 'epoch-assistant', 'server-partnerships']) {
          const chId = ctx.store.channelId(gid, key);
          if (!chId) continue;
          const r = await ctx.init.execute(
            gw,
            await ctx.init.plan(gw, 'channel', { channelId: chId }),
            i.user.id,
          );
          restored += r.created + r.updated;
        }
        let announcements = 0;
        for (const p of hub.partnerships.partnerships(gid, ['active'])) {
          const r = await hub.publishPartnership(gid, p).catch(() => 'failed');
          if (r === 'created' || r === 'edited') announcements++;
        }
        audit(ctx, gid, i.user.id, 'community.repair', { ...seeded, dash, invites, restored, announcements });
        return reply(
          i,
          ok(
            ctx,
            'Community repaired',
            `Providers +${seeded.providers} · sources +${seeded.sources} · reminders recovered ${seeded.reminders}\nDashboard: ${dash} · invites ${invites ? 'synchronised' : 'not readable'}\nChannel guides restored/updated: ${restored} · partnership announcements restored: ${announcements}`,
          ),
        );
      }
      case 'export': {
        const s = hub.promotion.stats(gid, hub.tz);
        const bundle = {
          format: 'epoch-community',
          version: 1,
          exportedAt: new Date().toISOString(),
          settings: ctx.settings.get(gid).community,
          providers: hub.providers.all(gid),
          listings: listings(ctx.db, gid),
          promotion: s,
          recruitmentSources: hub.recruitment.sources(gid),
          growthSnapshots: hub.growth.snapshots(gid, 400),
          milestones: hub.growth.milestones(gid),
          partnerships: hub.partnerships.counts(gid),
        };
        audit(ctx, gid, i.user.id, 'community.export', {});
        return i.reply({
          embeds: [
            ok(
              ctx,
              'Community export',
              'Configuration and aggregate statistics. No member-level data or secrets.',
            ),
          ],
          files: [
            new AttachmentBuilder(Buffer.from(JSON.stringify(bundle, null, 2)), {
              name: `epoch-community-${gid}.json`,
            }),
          ],
          flags: MessageFlags.Ephemeral,
        });
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};

// ── /epoch help ──────────────────────────────────────────────────────────────

import type { SlashCommandSubcommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import type { AppContext } from '../context.js';

export const epochHelpSub: [
  (b: SlashCommandSubcommandBuilder) => SlashCommandSubcommandBuilder,
  (ctx: AppContext, i: ChatInputCommandInteraction<'cached'>) => Promise<unknown>,
] = [
  (b) => b.setName('help').setDescription('How to use EPOCH: assistant, research, community and utilities'),
  async (ctx, i) => {
    await defer(i);
    const look = ctx.community.look(i.guildId);
    const ch = (k: string) =>
      ctx.store.channelId(i.guildId, k) ? `<#${ctx.store.channelId(i.guildId, k)}>` : `#${k}`;
    const e = look.thumb(look.embed('ein', '◈ EPOCH · HELP'), 'assistant');
    e.setDescription(
      `${look.p('assistant')}EPOCH is The Next Epoch’s synthetic intelligence (SI) and community infrastructure. It can be wrong: it labels evidence, cites only what it can see, and has no access to private channels or administrative tools when it answers you.`,
    );
    field(
      e,
      'Talk to EPOCH',
      `Mention **@EPOCH** or reply to it in ${ch('epoch-assistant')} (threads keep their own context).\n\`/ask\` · \`/explain\` · \`/summarize\` · \`/debate\` · \`/forecast\` · \`/search\``,
    );
    field(
      e,
      'Observatory & forecasts',
      '`/observatory overview` · `/observatory technology` · `/observatory timeline`\n`/predict list` · `/predict make` · `/predict leaderboard` — calibrated forecasts, Brier-scored, no money',
    );
    field(
      e,
      'Explore at your own pace',
      '`/future-fork` · `/evidence-detective` · `/lineage` · `/futures-museum`',
    );
    field(
      e,
      'Research',
      '`/research search` · `/research query` · `/research latest` · `/research sources` · `/intel` · `/briefing latest`',
    );
    field(
      e,
      'Community',
      `\`/promotion status\` · \`/promotion subscribe\` · \`/promotion leaderboard\` in ${ch('bump')}\n\`/partnership apply\` · \`/partnership list\`\n\`/stats\` · \`/profile\` · \`/suggest\` · \`/topic random\`\nBeyond Discord: \`/socials\` · \`/listings\` · \`/support\``,
    );
    field(
      e,
      'Where',
      `General commands belong in ${ch('bot-commands')}. Moderation, verification and reporting work everywhere.`,
    );
    field(
      e,
      'Privacy',
      '`/si privacy opt-out` stops the assistant processing your messages and deletes stored history.',
    );
    return reply(i, e);
  },
];
