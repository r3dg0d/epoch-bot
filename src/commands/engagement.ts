import { AnnualStore } from '../annual/store.js';
import { emoji } from '../emojis/semantic.js';
import {
  ActionRowBuilder,
  ChannelType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  InteractionContextType,
  ModalBuilder,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { CID } from '../components/ids.js';
import { field, relTime, sanitizeInline } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, logTo, ok, reply, replyError } from './util.js';
import { badgeSummary, earnedBadges } from '../explore/badges.js';
import { SKILLS } from '../explore/evidence/types.js';
import { MAX_SUBMISSIONS_PER_DAY, submissionsToday } from '../explore/submissions.js';
import { describeLadder, parseLadder } from '../moderation/cases.js';

const g = (name: string, desc: string) =>
  new SlashCommandBuilder().setName(name).setDescription(desc).setContexts(InteractionContextType.Guild);

export const pollCommand: Command = {
  data: g('poll', 'Create a community poll (native Discord poll)')
    .addStringOption((o) =>
      o.setName('question').setDescription('Question').setRequired(true).setMaxLength(300),
    )
    .addStringOption((o) =>
      o
        .setName('options')
        .setDescription('Answers separated by | (2–10)')
        .setRequired(true)
        .setMaxLength(550),
    )
    .addIntegerOption((o) =>
      o
        .setName('hours')
        .setDescription('Duration in hours (1–168, default 24)')
        .setMinValue(1)
        .setMaxValue(168),
    )
    .addBooleanOption((o) => o.setName('multiple').setDescription('Allow multiple answers'))
    .toJSON(),
  async execute(ctx, i) {
    const rl = ctx.limiter.hit(`poll:${i.guildId}:${i.user.id}`, 3, 3_600_000);
    if (!rl.ok) return replyError(ctx, i, 'You can create up to 3 polls per hour.');
    const answers = i.options
      .getString('options', true)
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (answers.length < 2 || answers.length > 10 || answers.some((a) => a.length > 55))
      return replyError(ctx, i, 'Provide 2–10 answers separated by `|`, each up to 55 characters.');
    const ch = i.channel;
    if (!ch?.isSendable()) return replyError(ctx, i, 'Cannot post here.');
    await ch.send({
      poll: {
        question: { text: i.options.getString('question', true) },
        answers: answers.map((text) => ({ text })),
        duration: i.options.getInteger('hours') ?? 24,
        allowMultiselect: i.options.getBoolean('multiple') ?? false,
      },
      allowedMentions: { parse: [] },
    });
    return reply(i, ok(ctx, 'Poll created'));
  },
};

export const eventCommand: Command = {
  data: g('event', 'Community events')
    .addSubcommand((s) =>
      s
        .setName('create')
        .setDescription('Schedule a server event (debate, paper discussion, talk…)')
        .addStringOption((o) =>
          o.setName('title').setDescription('Title').setRequired(true).setMaxLength(100),
        )
        .addStringOption((o) =>
          o
            .setName('start')
            .setDescription('Start time, ISO 8601 (e.g. 2026-12-01T18:00:00Z)')
            .setRequired(true),
        )
        .addIntegerOption((o) =>
          o
            .setName('duration-minutes')
            .setDescription('Duration (default 60)')
            .setMinValue(10)
            .setMaxValue(1440),
        )
        .addChannelOption((o) =>
          o
            .setName('voice')
            .setDescription('Voice channel (otherwise an external location)')
            .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice),
        )
        .addStringOption((o) =>
          o.setName('location').setDescription('Location if no voice channel').setMaxLength(100),
        )
        .addStringOption((o) => o.setName('description').setDescription('Description').setMaxLength(1000)),
    )
    .addSubcommand((s) => s.setName('list').setDescription('Upcoming events'))
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    if (i.options.getSubcommand() === 'list') {
      const events = await i.guild.scheduledEvents.fetch();
      return reply(
        i,
        ok(
          ctx,
          'Upcoming events',
          [...events.values()]
            .sort((a, b) => (a.scheduledStartTimestamp ?? 0) - (b.scheduledStartTimestamp ?? 0))
            .slice(0, 10)
            .map((e) => `• **${sanitizeInline(e.name)}** ${relTime(e.scheduledStartTimestamp ?? Date.now())}`)
            .join('\n') || 'No scheduled events.',
        ),
      );
    }
    const start = Date.parse(i.options.getString('start', true));
    if (!Number.isFinite(start) || start < Date.now() + 60_000)
      return replyError(ctx, i, 'Start must be a valid future ISO 8601 time, e.g. `2026-12-01T18:00:00Z`.');
    const end = start + (i.options.getInteger('duration-minutes') ?? 60) * 60_000;
    const voice = i.options.getChannel('voice');
    const ev = await i.guild.scheduledEvents.create({
      name: i.options.getString('title', true),
      scheduledStartTime: start,
      scheduledEndTime: end,
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      ...(voice
        ? {
            entityType:
              voice.type === ChannelType.GuildStageVoice
                ? GuildScheduledEventEntityType.StageInstance
                : GuildScheduledEventEntityType.Voice,
            channel: voice.id,
          }
        : {
            entityType: GuildScheduledEventEntityType.External,
            entityMetadata: { location: i.options.getString('location') ?? 'The Next Epoch' },
          }),
      ...(i.options.getString('description') ? { description: i.options.getString('description')! } : {}),
      reason: `EPOCH /event by ${i.user.tag}`,
    });
    ctx.db.run(
      `INSERT INTO community_event_hosts (guild_id, event_id, host_id, event_channel_id, title) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (guild_id, event_id) DO UPDATE SET host_id = excluded.host_id`,
      [i.guildId, ev.id, i.user.id, ev.channelId, ev.name],
    );
    audit(ctx, i.guildId, i.user.id, 'event.create', { id: ev.id });
    return reply(i, ok(ctx, 'Event scheduled', `**${ev.name}** ${relTime(start)} — ${ev.url}`));
  },
};

export const suggestCommand: Command = {
  data: g('suggest', 'Submit a suggestion (anonymous by default)')
    .addBooleanOption((o) => o.setName('anonymous').setDescription('Hide your name (default: yes)'))
    .toJSON(),
  async execute(ctx, i) {
    if (ctx.engagement.suggestionsToday(i.guildId, i.user.id) >= 5)
      return replyError(ctx, i, 'You can submit up to 5 suggestions per day.');
    const anon = i.options.getBoolean('anonymous') ?? true;
    const modal = new ModalBuilder()
      .setCustomId(`${CID.suggestModal}:${anon ? 1 : 0}`)
      .setTitle(anon ? 'Anonymous suggestion' : 'Suggestion')
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('content')
            .setLabel('Your suggestion')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(10)
            .setMaxLength(1500)
            .setRequired(true),
        ),
      );
    return i.showModal(modal);
  },
};

export const submitCaseCommand: Command = {
  data: g('submit-case', 'Write an Evidence Detective case for the community (curators review it)')
    .addStringOption((o) =>
      o
        .setName('skill')
        .setDescription('The reasoning skill your case practises')
        .setRequired(true)
        .addChoices(...Object.entries(SKILLS).map(([k, s]) => ({ name: s.title, value: k }))),
    )
    .toJSON(),
  async execute(ctx, i) {
    if (submissionsToday(ctx.db, i.guildId, i.user.id, Date.now()) >= MAX_SUBMISSIONS_PER_DAY)
      return replyError(ctx, i, `You can submit up to ${MAX_SUBMISSIONS_PER_DAY} cases per day.`);
    const input = (id: string, label: string, style: TextInputStyle, max: number, placeholder: string) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId(id)
          .setLabel(label)
          .setStyle(style)
          .setMaxLength(max)
          .setPlaceholder(placeholder)
          .setRequired(true),
      );
    const modal = new ModalBuilder()
      .setCustomId(CID.caseSubmitModal(i.options.getString('skill', true)))
      .setTitle('Write a case · credited if it runs')
      .addComponents(
        input(
          'headline',
          'Real headline, quoted exactly',
          TextInputStyle.Short,
          250,
          'As the outlet published it',
        ),
        input('url', 'Link to the article (https://)', TextInputStyle.Short, 500, 'https://'),
        input(
          'clues',
          'Evidence, one per line (2–5)',
          TextInputStyle.Paragraph,
          1500,
          'Facts from the source that decide it',
        ),
        input(
          'answers',
          'Three conclusions, one per line, BEST FIRST',
          TextInputStyle.Paragraph,
          800,
          'EPOCH shuffles them when the case is posted',
        ),
        input(
          'why',
          'Why the best conclusion holds up',
          TextInputStyle.Paragraph,
          1000,
          'Shown when the answer is revealed',
        ),
      );
    return i.showModal(modal);
  },
};

export const statsCommand: Command = {
  data: g('stats', 'Community statistics')
    .addIntegerOption((o) =>
      o.setName('days').setDescription('Window (default 30)').setMinValue(1).setMaxValue(365),
    )
    .toJSON(),
  async execute(ctx, i) {
    const s = ctx.engagement.guildStats(i.guildId, i.options.getInteger('days') ?? 30);
    const e = ok(ctx, `${ctx.cfg.branding.serverName} — last ${s.days} days`);
    field(e, 'Members', String(i.guild.memberCount), true);
    field(e, 'Active members', String(s.activeMembers), true);
    field(e, 'Messages', String(s.messages), true);
    field(e, 'Joins / leaves', `${s.joins} / ${s.leaves}`, true);
    field(e, 'Verified', String(s.verified), true);
    field(e, 'Open suggestions', String(s.openSuggestions), true);
    return reply(i, e, { ephemeral: false });
  },
};

export const profileCommand: Command = {
  data: g('profile', 'Member profile')
    .addUserOption((o) => o.setName('member').setDescription('Member (default: you)'))
    .toJSON(),
  async execute(ctx, i) {
    const user = i.options.getUser('member') ?? i.user;
    const self = user.id === i.user.id;
    let member = self ? i.member : (i.options.getMember('member') ?? i.guild.members.cache.get(user.id));
    if (!member) {
      await defer(i, false);
      member = await i.guild.members.fetch(user.id).catch(() => undefined);
    }
    const p = ctx.engagement.profile(i.guildId, user.id);
    const interests = member
      ? member.roles.cache
          .filter((r) => ctx.store.keyFor(i.guildId, r.id)?.startsWith('role:interest-'))
          .map((r) => r.name)
      : [];
    const e = ok(ctx, user.displayName).setThumbnail(user.displayAvatarURL());
    field(e, 'Joined', member?.joinedTimestamp ? relTime(member.joinedTimestamp) : '—', true);
    field(e, 'Messages', String(p?.messages ?? 0), true);
    field(e, 'Interests', interests.join(', ') || 'none selected');
    // Explore badges are private progress: shown only on your own profile.
    if (self) {
      try {
        field(e, 'Explore badges', badgeSummary(earnedBadges(ctx.db, i.guildId, i.user.id)));
      } catch {
        // Badges are decoration; the profile still shows without them.
      }
    }
    return reply(i, e, { ephemeral: self });
  },
};

export const feedbackCommand: Command = {
  data: g('feedback', 'Send feedback about the server or EPOCH to the staff')
    .addStringOption((o) =>
      o.setName('message').setDescription('Your feedback').setRequired(true).setMaxLength(1500),
    )
    .addStringOption((o) =>
      o
        .setName('category')
        .setDescription('Category')
        .addChoices(
          ...['server', 'bot', 'intelligence', 'moderation', 'other'].map((c) => ({ name: c, value: c })),
        ),
    )
    .addBooleanOption((o) => o.setName('anonymous').setDescription('Do not record your name'))
    .toJSON(),
  async execute(ctx, i) {
    const rl = ctx.limiter.hit(`feedback:${i.guildId}:${i.user.id}`, 5, 3_600_000);
    if (!rl.ok) return replyError(ctx, i, 'Please wait before sending more feedback.');
    const anon = i.options.getBoolean('anonymous') ?? false;
    const cat = i.options.getString('category') ?? 'other';
    await defer(i);
    const id = ctx.engagement.addFeedback(
      i.guildId,
      anon ? null : i.user.id,
      cat,
      i.options.getString('message', true),
    );
    await logTo(
      ctx,
      i.guildId,
      'staff-chat',
      ok(ctx, `Feedback #${id} · ${cat}`, sanitizeInline(i.options.getString('message', true))).setFooter({
        text: anon ? 'anonymous' : `from ${i.user.tag}`,
      }),
    );
    return reply(i, ok(ctx, 'Thank you', 'Your feedback was delivered to the staff.'));
  },
};

export const engagementCommands: Command[] = [
  pollCommand,
  eventCommand,
  suggestCommand,
  submitCaseCommand,
  statsCommand,
  profileCommand,
  feedbackCommand,
];

export const configCommand: Command = {
  data: g('config', 'Admin: EPOCH configuration for this server')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) =>
      s.setName('view').setDescription('Show effective configuration (secrets are never shown)'),
    )
    .addSubcommand((s) =>
      s
        .setName('si')
        .setDescription('SI assistant settings')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Enable the assistant here'))
        .addChannelOption((o) =>
          o
            .setName('allow-channel')
            .setDescription('Add a channel to the allowlist (empty list = everywhere)')
            .addChannelTypes(ChannelType.GuildText),
        )
        .addBooleanOption((o) =>
          o.setName('clear-allowlist').setDescription('Remove all allowlisted channels'),
        )
        .addBooleanOption((o) =>
          o.setName('history').setDescription('Keep short per-user conversation history'),
        )
        .addBooleanOption((o) =>
          o
            .setName('channel-context')
            .setDescription('Let the assistant read recent messages in the channel'),
        )
        .addBooleanOption((o) =>
          o
            .setName('web-search')
            .setDescription('Search the web before answering /ask, /explain, /debate, /forecast ask'),
        )
        .addBooleanOption((o) =>
          o.setName('knowledge').setDescription('Use the community knowledge base (/knowledge)'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('moderation')
        .setDescription('Moderation settings')
        .addBooleanOption((o) => o.setName('anti-spam').setDescription('Heuristic anti-spam'))
        .addStringOption((o) =>
          o.setName('allow-domain').setDescription('Never flag links to this domain').setMaxLength(100),
        )
        .addStringOption((o) =>
          o
            .setName('escalation')
            .setDescription(
              'Warnings ladder, e.g. "3:timeout:60, 5:detain, 8:ban" (detain/kick/ban need staff confirm)',
            )
            .setMaxLength(200),
        )
        .addIntegerOption((o) =>
          o
            .setName('escalation-window')
            .setDescription('Count warnings from the last N days (default 90)')
            .setMinValue(1)
            .setMaxValue(365),
        )
        .addBooleanOption((o) =>
          o.setName('reset-escalation').setDescription('Go back to the default ladder and window'),
        )
        .addBooleanOption((o) =>
          o.setName('staff-summary').setDescription('Post a weekly moderation summary in #staff-chat'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('links')
        .setDescription('X/Twitter link fixer (embeds with video, likes and reposts)')
        .addBooleanOption((o) =>
          o.setName('fix-twitter').setDescription('Reply to x.com links with a working embed'),
        )
        .addStringOption((o) =>
          o
            .setName('service')
            .setDescription('Embed service')
            .addChoices(
              { name: 'FxTwitter (fxtwitter.com)', value: 'fxtwitter' },
              { name: 'FixupX (fixupx.com)', value: 'fixupx' },
              { name: 'vxTwitter (vxtwitter.com)', value: 'vxtwitter' },
            ),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('engagement')
        .setDescription('Engagement settings')
        .addBooleanOption((o) =>
          o.setName('daily-topic').setDescription('Post a daily discussion question in #general'),
        )
        .addBooleanOption((o) =>
          o.setName('milestones').setDescription('Announce message milestones (no pings)'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('rules')
        .setDescription(
          'Replace the community rules (one rule per line via modal is not supported; use | separators)',
        )
        .addStringOption((o) =>
          o
            .setName('rules')
            .setDescription('Rules separated by |  (empty = reset to defaults)')
            .setMaxLength(4000),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('forget-member')
        .setDescription(
          'Delete stored data about a member (stats, SI history, feedback). Cases are retained.',
        )
        .addStringOption((o) =>
          o.setName('user-id').setDescription('User ID').setRequired(true).setMinLength(17).setMaxLength(20),
        ),
    )
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const gid = i.guildId;
    const sub = i.options.getSubcommand();
    const o = i.options;
    switch (sub) {
      case 'view': {
        const { redactConfig } = await import('../configuration/load.js');
        const effective = { operator: redactConfig(ctx.cfg), guild: ctx.settings.get(gid) };
        const text = JSON.stringify(
          effective,
          (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
          1,
        );
        return reply(i, ok(ctx, 'Configuration', '```json\n' + text.slice(0, 3900) + '\n```'));
      }
      case 'si':
        ctx.settings.update(gid, (s) => {
          if (o.getBoolean('enabled') !== null) s.si.enabled = o.getBoolean('enabled')!;
          if (o.getBoolean('history') !== null) s.si.historyEnabled = o.getBoolean('history')!;
          if (o.getBoolean('channel-context') !== null)
            s.si.channelContext = o.getBoolean('channel-context')!;
          if (o.getBoolean('web-search') !== null) s.si.webSearch = o.getBoolean('web-search')!;
          if (o.getBoolean('knowledge') !== null) s.si.knowledge = o.getBoolean('knowledge')!;
          if (o.getBoolean('clear-allowlist')) s.si.channelAllowlist = [];
          const ch = o.getChannel('allow-channel');
          if (ch && !s.si.channelAllowlist.includes(ch.id)) s.si.channelAllowlist.push(ch.id);
        });
        break;
      case 'moderation': {
        const ladderText = o.getString('escalation');
        const ladder = ladderText ? parseLadder(ladderText) : null;
        if (typeof ladder === 'string') return replyError(ctx, i, ladder);
        ctx.settings.update(gid, (s) => {
          if (o.getBoolean('reset-escalation')) {
            delete s.moderation.escalation;
            delete s.moderation.escalationWindowDays;
          }
          if (ladder) s.moderation.escalation = ladder;
          if (o.getBoolean('staff-summary') !== null)
            s.moderation.staffSummary = o.getBoolean('staff-summary')!;
          const days = o.getInteger('escalation-window');
          if (days !== null) s.moderation.escalationWindowDays = days;
          if (o.getBoolean('anti-spam') !== null) s.moderation.antiSpam = o.getBoolean('anti-spam')!;
          const d = o
            .getString('allow-domain')
            ?.toLowerCase()
            .replace(/^https?:\/\//, '')
            .replace(/\/.*$/, '');
          if (d && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))
            s.moderation.allowedLinkDomains = [...new Set([...(s.moderation.allowedLinkDomains ?? []), d])];
        });
        if (ladder || o.getInteger('escalation-window') !== null || o.getBoolean('reset-escalation')) {
          const eff = ctx.settings.escalation(gid);
          return reply(
            i,
            ok(
              ctx,
              'Escalation ladder',
              `Warnings from the last **${eff.windowDays} days** count.\n${describeLadder(eff.steps)}`,
            ),
          );
        }
        break;
      }
      case 'links':
        ctx.settings.update(gid, (s) => {
          if (o.getBoolean('fix-twitter') !== null) s.links.fixTwitter = o.getBoolean('fix-twitter')!;
          const svc = o.getString('service') as 'fxtwitter' | 'fixupx' | 'vxtwitter' | null;
          if (svc) s.links.service = svc;
        });
        break;
      case 'engagement':
        ctx.settings.update(gid, (s) => {
          if (o.getBoolean('daily-topic') !== null) s.engagement.dailyTopic = o.getBoolean('daily-topic')!;
          if (o.getBoolean('milestones') !== null)
            s.engagement.milestoneAnnouncements = o.getBoolean('milestones')!;
        });
        ctx.scheduler.ensure(
          gid,
          'engagement:daily-topic',
          '0 17 * * *',
          ctx.cfg.timezone,
          ctx.settings.get(gid).engagement.dailyTopic,
        );
        break;
      case 'rules': {
        const raw = o.getString('rules');
        const rules = raw
          ? raw
              .split('|')
              .map((r) => r.trim())
              .filter((r) => r.length >= 3)
          : undefined;
        if (rules && (rules.length > 20 || rules.some((r) => r.length > 300)))
          return replyError(ctx, i, 'Up to 20 rules, 300 characters each.');
        ctx.settings.update(gid, (s) => {
          if (rules) s.rules = rules;
          else delete s.rules;
        });
        audit(ctx, gid, i.user.id, 'config.rules', { count: rules?.length ?? 'default' });
        return reply(
          i,
          ok(ctx, 'Rules updated', 'Run `/setup repair` to refresh the published rules message.'),
        );
      }
      case 'forget-member': {
        const id = o.getString('user-id', true);
        if (!/^\d{17,20}$/.test(id)) return replyError(ctx, i, 'Invalid user ID.');
        const n = ctx.db.tx(
          () =>
            ctx.engagement.forgetMember(gid, id) +
            ctx.forecasts.forget(gid, id) +
            new AnnualStore(ctx.db).forget(gid, id) +
            ctx.forecastCommunity.forget(gid, id) +
            ctx.following.forget(gid, id) +
            ctx.readingClubs.forget(gid, id),
        );
        audit(ctx, gid, i.user.id, 'config.forget-member', { target: id, rows: n });
        return reply(
          i,
          ok(
            ctx,
            'Member data deleted',
            `${n} record(s) removed. Moderation cases are retained for community safety.`,
          ),
        );
      }
    }
    audit(ctx, gid, i.user.id, `config.${sub}`);
    return reply(i, ok(ctx, 'Configuration updated'));
  },
};

export const epochCommand: Command = {
  data: g('epoch', 'About EPOCH')
    .addSubcommand((s) => s.setName('status').setDescription('Health and version'))
    .addSubcommand((s) => s.setName('privacy').setDescription('What data EPOCH stores and why'))
    .addSubcommand((s) => s.setName('invite').setDescription('Least-privilege invite link'))
    .toJSON(),
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    if (sub === 'invite') {
      const { inviteUrl } = await import('../services/invite.js');
      return reply(i, ok(ctx, 'Invite EPOCH', inviteUrl(ctx.cfg.discord.clientId ?? i.client.user.id)));
    }
    if (sub === 'privacy') {
      return reply(
        i,
        ok(
          ctx,
          'Privacy',
          [
            '**Stored:** verification state and events (no answers in plain text), moderation cases, aggregate message counts (never message content), suggestions (anonymous ones store only a keyed hash), research metadata and links.',
            '**Optional:** SI conversation history (off by default; auto-deleted), automod review copies of removed messages (scrubbed after 30 days).',
            '**Never:** passwords, tokens, government ID, biometrics, DMs, or full copyrighted articles.',
            'Observatory follows, saved research, and weekly DM preferences are private. Forecast proposals and reading-club nominations are stored for review.',
            'Use `/si privacy` to control assistant data. Staff can delete a member’s data with `/config forget-member`.',
          ].join('\n\n'),
        ),
      );
    }
    const e = ok(
      ctx,
      'EPOCH status',
      `${emoji.prefix('epoch', i.guildId)}**EPOCH operational** · uptime ${Math.round((Date.now() - ctx.startedAt) / 60_000)} min · ping ${Math.round(ctx.client.ws.ping)} ms`,
    );
    field(
      e,
      'Modules',
      [
        `provisioning ✓`,
        `verification ${ctx.settings.verification(i.guildId).enabled ? '✓' : '·'}`,
        `moderation ✓`,
        `intelligence ${ctx.settings.intelligenceEnabled(i.guildId) ? '✓' : '·'}`,
        `SI assistant ${ctx.settings.siEnabled(i.guildId) && ctx.gateway.available ? '✓' : '·'}`,
      ].join(' · '),
    );
    return reply(i, e);
  },
};
