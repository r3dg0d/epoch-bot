/**
 * /socials, /listings, /support (members) and /socials-admin, /listings-admin (administrators).
 * Everything reads the social registry and the listing registry; nothing here hard-codes a URL.
 */
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { KEY_RE, listings, updateListing, type ProviderRow } from '../community/providers.js';
import {
  EXPANSION_VERSION,
  embedChars,
  fmtCooldown,
  listingsPayload,
  socialsPayload,
  supportPayload,
} from '../community/socialRender.js';
import { SOCIAL_CATEGORIES, validateMark, validateUrl, type SocialCategory } from '../community/socials.js';
import type { Payload } from '../community/render.js';
import { field, sanitizeInline } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, warn } from './util.js';

type I = ChatInputCommandInteraction<'cached'>;

const ephemeral = (p: Payload) => ({ ...p, flags: MessageFlags.Ephemeral as const });

/** Turn validation errors into a private, member-readable reply. */
async function guarded(ctx: AppContext, i: I, fn: () => Promise<unknown>) {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/^(Unknown|A |Only|That|Links|URLs|Text|Use |This |Built-in|Platform|Provider|The display)/.test(msg))
      return replyError(ctx, i, msg);
    throw err;
  }
}

// ── Member commands ──────────────────────────────────────────────────────────

export const socialsCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('socials')
    .setDescription('Discover all official The Next Epoch platforms')
    .setContexts(InteractionContextType.Guild)
    .toJSON(),
  async execute(ctx, i) {
    const hub = ctx.community;
    return i.reply(ephemeral(socialsPayload(hub.look(i.guildId), await hub.socialModel(i.guildId))));
  },
};

export const listingsCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('listings')
    .setDescription('Discover The Next Epoch’s official Discord server listings')
    .setContexts(InteractionContextType.Guild)
    .toJSON(),
  async execute(ctx, i) {
    const hub = ctx.community;
    hub.providers.seed(i.guildId);
    return i.reply(ephemeral(listingsPayload(hub.look(i.guildId), await hub.socialModel(i.guildId))));
  },
};

export const supportCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('support')
    .setDescription('Learn how to support the growth of The Next Epoch')
    .setContexts(InteractionContextType.Guild)
    .toJSON(),
  async execute(ctx, i) {
    const hub = ctx.community;
    return i.reply(ephemeral(supportPayload(hub.look(i.guildId), await hub.socialModel(i.guildId))));
  },
};

// ── /socials-admin ───────────────────────────────────────────────────────────

const categoryChoices = SOCIAL_CATEGORIES.map((c) => ({ name: c, value: c }));

const socialsAdminData = new SlashCommandBuilder()
  .setName('socials-admin')
  .setDescription('[Admin] Official platforms and the community-expansion announcement')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('announce')
      .setDescription('Publish the community-expansion announcement in #announcements')
      .addBooleanOption((o) =>
        o
          .setName('publish-new')
          .setDescription('Publish a new message even though one already exists (the old one stays)'),
      ),
  )
  .addSubcommand((s) => s.setName('preview').setDescription('Privately preview the announcement'))
  .addSubcommand((s) =>
    s.setName('refresh').setDescription('Update the existing announcement in place from the registry'),
  )
  .addSubcommand((s) =>
    s
      .setName('add')
      .setDescription('Register a new official platform')
      .addStringOption((o) =>
        o.setName('key').setDescription('Identifier, e.g. reddit').setRequired(true).setMaxLength(32),
      )
      .addStringOption((o) =>
        o.setName('name').setDescription('Display name').setRequired(true).setMaxLength(80),
      )
      .addStringOption((o) =>
        o.setName('url').setDescription('Official https:// URL').setRequired(true).setMaxLength(512),
      )
      .addStringOption((o) =>
        o
          .setName('category')
          .setDescription('Platform category')
          .addChoices(...categoryChoices),
      )
      .addStringOption((o) =>
        o.setName('button-label').setDescription('Button text, e.g. Follow on X').setMaxLength(40),
      )
      .addStringOption((o) =>
        o.setName('description').setDescription('What members find there').setMaxLength(700),
      )
      .addStringOption((o) => o.setName('emoji').setDescription('One emoji or symbol').setMaxLength(64))
      .addIntegerOption((o) =>
        o.setName('position').setDescription('Display order (lower first)').setMinValue(0).setMaxValue(1000),
      )
      .addBooleanOption((o) => o.setName('enabled').setDescription('Show it (default: yes)')),
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Modify a platform')
      .addStringOption((o) =>
        o.setName('key').setDescription('Platform').setRequired(true).setAutocomplete(true),
      )
      .addStringOption((o) => o.setName('name').setDescription('Display name').setMaxLength(80))
      .addStringOption((o) => o.setName('url').setDescription('Official https:// URL').setMaxLength(512))
      .addStringOption((o) =>
        o
          .setName('category')
          .setDescription('Platform category')
          .addChoices(...categoryChoices),
      )
      .addStringOption((o) => o.setName('button-label').setDescription('Button text').setMaxLength(40))
      .addStringOption((o) =>
        o.setName('description').setDescription('What members find there').setMaxLength(700),
      )
      .addStringOption((o) =>
        o.setName('emoji').setDescription('One emoji or symbol ("none" to clear)').setMaxLength(64),
      )
      .addIntegerOption((o) =>
        o.setName('position').setDescription('Display order (lower first)').setMinValue(0).setMaxValue(1000),
      )
      .addBooleanOption((o) => o.setName('enabled').setDescription('Show or hide it')),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove a platform')
      .addStringOption((o) =>
        o.setName('key').setDescription('Platform').setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((s) => s.setName('list').setDescription('Display configured platforms'))
  .toJSON();

/** Custom emoji must belong to this server or EPOCH; Unicode marks are validated syntactically. */
function checkEmoji(i: I, raw: string | null): string | null | undefined {
  if (raw === null) return undefined;
  if (raw.trim().toLowerCase() === 'none') return null;
  const m = validateMark(raw);
  const custom = /:(\d{17,20})>$/.exec(m);
  if (custom && !i.guild.emojis.cache.has(custom[1]!) && !i.client.application.emojis.cache.has(custom[1]!))
    throw new Error('That custom emoji is not available to EPOCH in this server.');
  return m;
}

export const socialsAdminCommand: Command = {
  data: socialsAdminData,
  async autocomplete(ctx, i) {
    const q = i.options.getFocused().toLowerCase();
    await i.respond(
      ctx.community.socials
        .all(i.guildId)
        .filter((p) => p.key.includes(q) || p.name.toLowerCase().includes(q))
        .slice(0, 25)
        .map((p) => ({
          name: `${p.name} (${p.key})${p.enabled ? '' : ' · hidden'}`.slice(0, 100),
          value: p.key,
        })),
    );
  },
  async execute(ctx, i) {
    const hub = ctx.community;
    const gid = i.guildId;
    const o = i.options;
    const sub = o.getSubcommand();
    return guarded(ctx, i, async () => {
      switch (sub) {
        case 'preview': {
          await defer(i);
          const p = await hub.expansionPayload(gid, Date.now());
          const cur = hub.activeAnnouncement(gid);
          await i.editReply({ ...p });
          return i.followUp({
            embeds: [
              ok(
                ctx,
                'Announcement preview',
                [
                  `${p.embeds.length} embeds · ${embedChars(p.embeds)}/6000 characters · ${p.components.reduce((a, r) => a + r.components.length, 0)} link buttons`,
                  cur
                    ? `Live: https://discord.com/channels/${gid}/${cur.channel_id}/${cur.message_id} (v${cur.template_version}, registry v${cur.registry_version}; current registry v${hub.socials.version(gid)})`
                    : 'Not published yet — `/socials-admin announce` posts it in #announcements.',
                ].join('\n'),
              ).toJSON(),
            ],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          });
        }
        case 'announce': {
          await defer(i);
          const res = await hub.publishExpansion(gid, i.user.id, {
            forceNew: o.getBoolean('publish-new') ?? false,
          });
          if (res.status === 'no-channel')
            return replyError(ctx, i, 'The announcements channel was not found.');
          if (res.status === 'exists')
            return reply(
              i,
              warn(
                ctx,
                'Already published',
                `The announcement is live: ${link(gid, res.row)}\nUse \`/socials-admin refresh\` to update it in place, or \`/socials-admin announce publish-new:true\` to post a new one.`,
              ),
            );
          audit(ctx, gid, i.user.id, 'socials.announce', {
            channelId: res.row.channel_id,
            messageId: res.row.message_id,
            version: EXPANSION_VERSION,
            registryVersion: res.row.registry_version,
          });
          return reply(i, ok(ctx, 'Announcement published', link(gid, res.row)));
        }
        case 'refresh': {
          await defer(i);
          const res = await hub.refreshExpansion(gid);
          if (res.status === 'none')
            return replyError(ctx, i, 'No announcement is published yet — use `/socials-admin announce`.');
          if (res.status === 'missing')
            return replyError(
              ctx,
              i,
              'The announcement message no longer exists. Publish it again with `/socials-admin announce`.',
            );
          if (res.status === 'edited')
            audit(ctx, gid, i.user.id, 'socials.refresh', { messageId: res.row.message_id });
          return reply(
            i,
            ok(
              ctx,
              res.status === 'edited' ? 'Announcement updated' : 'Already up to date',
              link(gid, res.row),
            ),
          );
        }
        case 'add': {
          const p = hub.socials.add(
            gid,
            {
              key: o.getString('key', true).trim().toLowerCase(),
              name: o.getString('name', true),
              url: o.getString('url', true),
              ...opt('category', o.getString('category') as SocialCategory | null),
              ...opt('buttonLabel', o.getString('button-label')),
              ...opt('description', o.getString('description')),
              ...emojiOpt(checkEmoji(i, o.getString('emoji'))),
              ...opt('position', o.getInteger('position')),
              ...opt('enabled', o.getBoolean('enabled')),
            },
            i.user.id,
          );
          audit(ctx, gid, i.user.id, 'socials.add', { key: p.key, url: p.url });
          return reply(i, ok(ctx, 'Platform added', platformSummary(p)).setFooter({ text: refreshHint }));
        }
        case 'edit': {
          const key = o.getString('key', true);
          const p = hub.socials.edit(
            gid,
            key,
            {
              ...opt('name', o.getString('name')),
              ...opt('url', o.getString('url')),
              ...opt('category', o.getString('category') as SocialCategory | null),
              ...opt('buttonLabel', o.getString('button-label')),
              ...opt('description', o.getString('description')),
              ...emojiOpt(checkEmoji(i, o.getString('emoji'))),
              ...opt('position', o.getInteger('position')),
              ...opt('enabled', o.getBoolean('enabled')),
            },
            i.user.id,
          );
          audit(ctx, gid, i.user.id, 'socials.edit', { key });
          return reply(i, ok(ctx, 'Platform updated', platformSummary(p)).setFooter({ text: refreshHint }));
        }
        case 'remove': {
          const key = o.getString('key', true);
          if (!hub.socials.remove(gid, key)) return replyError(ctx, i, `Unknown platform \`${key}\`.`);
          audit(ctx, gid, i.user.id, 'socials.remove', { key });
          return reply(i, ok(ctx, 'Platform removed', `\`${key}\``).setFooter({ text: refreshHint }));
        }
        case 'list': {
          const all = hub.socials.all(gid);
          const cur = hub.activeAnnouncement(gid);
          const e = ok(
            ctx,
            'Official platforms',
            all.length ? all.map(platformSummary).join('\n\n') : 'No platforms registered.',
          );
          field(
            e,
            'Announcement',
            cur
              ? `${link(gid, cur)}\nv${cur.template_version} · registry v${cur.registry_version} (current v${hub.socials.version(gid)})${cur.registry_version !== hub.socials.version(gid) ? ' — run `/socials-admin refresh`' : ''}`
              : 'not published',
          );
          return reply(i, e);
        }
      }
      return replyError(ctx, i, 'Unknown subcommand.');
    });
  },
};

const refreshHint = 'Run /socials-admin refresh to apply registry changes to the live announcement.';

const link = (gid: string, r: { channel_id: string; message_id: string }) =>
  `https://discord.com/channels/${gid}/${r.channel_id}/${r.message_id}`;

/** `{ [k]: v }` when the option was given, `{}` otherwise. */
function opt<K extends string, V>(k: K, v: V | null): Partial<Record<K, V>> {
  return v === null ? {} : ({ [k]: v } as Record<K, V>);
}

/** The emoji option: undefined = not given, null = clear ("none"), string = set. */
const emojiOpt = (v: string | null | undefined) => (v === undefined ? {} : { emoji: v });

function platformSummary(p: {
  key: string;
  name: string;
  url: string;
  emoji: string | null;
  enabled: boolean;
  category: string;
  position: number;
  buttonLabel: string | null;
}) {
  return `${p.emoji ? `${p.emoji} ` : ''}**${sanitizeInline(p.name)}** · \`${p.key}\` · ${p.category} · #${p.position}${p.enabled ? '' : ' · **hidden**'}\n${p.url}${p.buttonLabel ? ` · button “${sanitizeInline(p.buttonLabel)}”` : ''}`;
}

// ── /listings-admin ──────────────────────────────────────────────────────────

const CLEARABLE = ['listing-url', 'vote-url', 'description', 'bot-id', 'bump-command', 'cooldown'] as const;

const listingFields = <T extends SlashCommandSubcommandBuilder>(s: T) =>
  s
    .addStringOption((o) => o.setName('name').setDescription('Platform name').setMaxLength(60))
    .addStringOption((o) =>
      o.setName('listing-url').setDescription('Official listing page (https://)').setMaxLength(512),
    )
    .addStringOption((o) =>
      o.setName('vote-url').setDescription('Voting page, if the platform supports votes').setMaxLength(512),
    )
    .addStringOption((o) =>
      o.setName('website').setDescription('Platform home page (https://)').setMaxLength(512),
    )
    .addStringOption((o) =>
      o.setName('bot-id').setDescription('User ID of the platform’s Discord bot').setMaxLength(20),
    )
    .addStringOption((o) =>
      o
        .setName('bump-command')
        .setDescription('The platform’s own bump command, as documented by the platform (without /)')
        .setMaxLength(32),
    )
    .addIntegerOption((o) =>
      o
        .setName('cooldown-minutes')
        .setDescription('The platform’s documented cooldown')
        .setMinValue(1)
        .setMaxValue(10_080),
    )
    .addStringOption((o) =>
      o.setName('description').setDescription('Short platform description').setMaxLength(300),
    )
    .addBooleanOption((o) =>
      o.setName('public').setDescription('Show it in /listings, /support and announcements'),
    );

const listingsAdminData = new SlashCommandBuilder()
  .setName('listings-admin')
  .setDescription('[Admin] The registry of verified Discord server listings')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    listingFields(
      s
        .setName('add')
        .setDescription('Register a verified server listing')
        .addStringOption((o) =>
          o.setName('key').setDescription('Identifier, e.g. discadia').setRequired(true).setMaxLength(32),
        ),
    ),
  )
  .addSubcommand((s) =>
    listingFields(
      s
        .setName('edit')
        .setDescription('Modify listing information')
        .addStringOption((o) =>
          o.setName('key').setDescription('Listing').setRequired(true).setAutocomplete(true),
        ),
    ).addStringOption((o) =>
      o
        .setName('clear')
        .setDescription('Clear one field')
        .addChoices(...CLEARABLE.map((c) => ({ name: c, value: c }))),
    ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove a listing (built-in directories are hidden instead)')
      .addStringOption((o) =>
        o.setName('key').setDescription('Listing').setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((s) => s.setName('list').setDescription('Display configured server listings'))
  .toJSON();

const SNOWFLAKE = /^\d{17,20}$/;
const COMMAND_RE = /^[a-z0-9_-]{1,32}$/;

function listingRow(ctx: AppContext, gid: string, p: ProviderRow) {
  const l = listings(ctx.db, gid).find((x) => x.provider_key === p.key);
  return [
    `**${sanitizeInline(p.name)}** · \`${p.key}\`${l?.public ? ' · public' : ' · hidden'}${p.enabled ? ' · promotion on' : ''}`,
    [
      l?.listing_url ? `listing ${l.listing_url}` : 'no listing URL',
      l?.vote_url ? `vote ${l.vote_url}` : null,
      p.botId ? `bot <@${p.botId}>` : null,
      p.command ? `/${p.command}` : null,
      p.cooldownSeconds ? `cooldown ${fmtCooldown(p.cooldownSeconds)}` : null,
      p.policyStatus === 'verified' ? 'policy verified' : 'policy unverified',
    ]
      .filter(Boolean)
      .join(' · '),
    l?.description ? sanitizeInline(l.description) : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export const listingsAdminCommand: Command = {
  data: listingsAdminData,
  async autocomplete(ctx, i) {
    const q = i.options.getFocused().toLowerCase();
    await i.respond(
      ctx.community.providers
        .all(i.guildId)
        .filter((p) => p.key.includes(q) || p.name.toLowerCase().includes(q))
        .slice(0, 25)
        .map((p) => ({ name: `${p.name} (${p.key})`, value: p.key })),
    );
  },
  async execute(ctx, i) {
    const hub = ctx.community;
    const gid = i.guildId;
    const o = i.options;
    const sub = o.getSubcommand();
    hub.providers.seed(gid);
    return guarded(ctx, i, async () => {
      if (sub === 'list') {
        const all = hub.providers.all(gid);
        const e = ok(
          ctx,
          'Server listings',
          all
            .map((p) => listingRow(ctx, gid, p))
            .join('\n\n')
            .slice(0, 4000),
        );
        return reply(i, e);
      }
      const key = o.getString('key', true).trim().toLowerCase();
      if (sub === 'remove') {
        const p = hub.providers.get(gid, key);
        if (!p) return replyError(ctx, i, `Unknown listing \`${key}\`.`);
        if (p.builtin) {
          updateListing(ctx.db, gid, key, i.user.id, { public: false });
          hub.socials.touch(gid);
          audit(ctx, gid, i.user.id, 'listings.hide', { key });
          return reply(
            i,
            ok(
              ctx,
              'Listing hidden',
              `**${p.name}** is a built-in directory, so it was hidden instead of deleted (its history is kept).`,
            ),
          );
        }
        hub.providers.remove(gid, key);
        hub.socials.touch(gid);
        audit(ctx, gid, i.user.id, 'listings.remove', { key });
        return reply(i, ok(ctx, 'Listing removed', `\`${key}\``));
      }

      const url = (name: string) => {
        const v = o.getString(name);
        return v === null ? undefined : validateUrl(v);
      };
      const botId = o.getString('bot-id');
      if (botId !== null && !SNOWFLAKE.test(botId.trim())) throw new Error('That is not a Discord user ID.');
      const command = o.getString('bump-command')?.replace(/^\//, '').trim().toLowerCase() ?? null;
      if (command !== null && !COMMAND_RE.test(command))
        throw new Error('Use the command name only, e.g. bump.');
      const cooldown = o.getInteger('cooldown-minutes');
      const listingUrl = url('listing-url');
      const voteUrl = url('vote-url');
      const website = url('website');
      const description = o.getString('description');
      const isPublic = o.getBoolean('public');
      const name = o.getString('name');

      if (sub === 'add') {
        if (!KEY_RE.test(key))
          throw new Error('Platform keys are 2–32 lowercase letters, digits or hyphens.');
        if (!name) throw new Error('A platform name is required.');
        hub.providers.add(gid, {
          key,
          name: sanitizeInline(name),
          website: website ?? null,
          // Commands and cooldowns are recorded as the administrator documented them; reminders stay off
          // until the platform's policy is reviewed with /promotion configure.
          method: command ? 'slash-command' : 'listing-only',
          botId: botId?.trim() ?? null,
          command,
          cooldownSeconds: cooldown ? cooldown * 60 : null,
          verification: 'manual',
          policyStatus: 'unverified',
          policyNotes: 'Added with /listings-admin. Review the platform’s rules before enabling reminders.',
          instructions: 'Follow the platform’s own instructions.',
          reminders: false,
          enabled: false,
        });
      } else {
        const cur = hub.providers.get(gid, key);
        if (!cur) throw new Error(`Unknown listing \`${key}\`.`);
        const clear = o.getString('clear') as (typeof CLEARABLE)[number] | null;
        const patch: Partial<ProviderRow> = {};
        if (name) patch.name = sanitizeInline(name);
        if (website !== undefined) patch.website = website;
        if (botId !== null) patch.botId = botId.trim();
        if (command !== null) {
          patch.command = command;
          if (cur.method === 'listing-only') patch.method = 'slash-command';
        }
        if (cooldown !== null) patch.cooldownSeconds = cooldown * 60;
        if (clear === 'bot-id') {
          if (cur.verification === 'bot-message')
            throw new Error('This directory is detected by its bot ID; disable detection first.');
          patch.botId = null;
        }
        if (clear === 'bump-command') {
          patch.command = null;
          if (cur.method === 'slash-command') patch.method = 'listing-only';
          if (cur.verification === 'bot-message')
            throw new Error('This directory’s bump detection needs its command.');
        }
        if (clear === 'cooldown') patch.cooldownSeconds = null;
        if (Object.keys(patch).length) hub.providers.update(gid, key, patch);
        if (clear === 'listing-url' || clear === 'vote-url' || clear === 'description')
          updateListing(ctx.db, gid, key, i.user.id, {
            ...(clear === 'listing-url' ? { url: null } : {}),
            ...(clear === 'vote-url' ? { voteUrl: null } : {}),
            ...(clear === 'description' ? { description: null } : {}),
          });
      }
      updateListing(ctx.db, gid, key, i.user.id, {
        ...(listingUrl !== undefined ? { url: listingUrl } : {}),
        ...(voteUrl !== undefined ? { voteUrl } : {}),
        ...(description !== null ? { description: sanitizeInline(description) } : {}),
        ...(isPublic !== null ? { public: isPublic } : sub === 'add' ? { public: true } : {}),
      });
      hub.socials.touch(gid);
      audit(ctx, gid, i.user.id, `listings.${sub}`, { key });
      const p = hub.providers.get(gid, key)!;
      return reply(
        i,
        ok(ctx, sub === 'add' ? 'Listing registered' : 'Listing updated', listingRow(ctx, gid, p)).setFooter({
          text: refreshHint,
        }),
      );
    });
  },
};

export const SOCIAL_COMMANDS: Command[] = [
  socialsCommand,
  listingsCommand,
  supportCommand,
  socialsAdminCommand,
  listingsAdminCommand,
];
