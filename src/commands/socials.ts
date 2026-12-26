/**
 * /listings, /support (members) and /listings-admin (administrators).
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
import { fmtCooldown, listingsPayload, supportPayload } from '../community/socialRender.js';
import { validateUrl } from '../community/socials.js';
import type { Payload } from '../community/render.js';
import { sanitizeInline } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, ok, reply, replyError } from './util.js';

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

export const listingsCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('listings')
    .setDescription('Discover The Next Epoch’s official Discord server listings')
    .setContexts(InteractionContextType.Guild)
    .toJSON(),
  execute(ctx, i) {
    const hub = ctx.community;
    hub.providers.seed(i.guildId);
    return i.reply(ephemeral(listingsPayload(hub.look(i.guildId), hub.socialModel(i.guild))));
  },
};

export const supportCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('support')
    .setDescription('Learn how to support the growth of The Next Epoch')
    .setContexts(InteractionContextType.Guild)
    .toJSON(),
  execute(ctx, i) {
    const hub = ctx.community;
    return i.reply(ephemeral(supportPayload(hub.look(i.guildId), hub.socialModel(i.guild))));
  },
};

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
    .addBooleanOption((o) => o.setName('public').setDescription('Show it in /listings and /support'));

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
      audit(ctx, gid, i.user.id, `listings.${sub}`, { key });
      const p = hub.providers.get(gid, key)!;
      return reply(
        i,
        ok(ctx, sub === 'add' ? 'Listing registered' : 'Listing updated', listingRow(ctx, gid, p)),
      );
    });
  },
};

export const SOCIAL_COMMANDS: Command[] = [listingsCommand, supportCommand, listingsAdminCommand];
