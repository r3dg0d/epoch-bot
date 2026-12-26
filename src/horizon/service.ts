import { createHash } from 'node:crypto';
import {
  AttachmentBuilder,
  ChannelFlagsBitField,
  ChannelType,
  PermissionFlagsBits as P,
  type EmbedBuilder,
  type ForumChannel,
  type Guild,
  type GuildMember,
  type Message,
  type NewsChannel,
  type TextChannel,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { audit } from '../commands/util.js';
import { sanitizeInline, truncate } from '../services/embeds.js';
import { horizonArt } from './assets.js';
import {
  announcement,
  awardNames,
  entryEmbed,
  methodEmbed,
  resultEmbed,
  rulesEmbed,
  winnersNotice,
  type AnnouncementKind,
  type LaneIds,
} from './messages.js';
import {
  CHANNELS,
  FIRST_YEAR,
  HORIZON_CATEGORY,
  HorizonStore,
  content,
  dates,
  editionYear,
  phase,
  type HorizonChannel,
} from './model.js';

type PostChannel = TextChannel | NewsChannel;
export type Lanes = {
  forum: ForumChannel;
  post: Record<Exclude<HorizonChannel, 'research-submissions'>, PostChannel>;
  ids: LaneIds;
};

/** The managed channels from the gateway cache (no API calls), or null if any is missing or ambiguous. */
export function lanes(guild: Guild): Lanes | null {
  const categories = guild.channels.cache.filter(
    (c) => c.type === ChannelType.GuildCategory && c.name === HORIZON_CATEGORY,
  );
  if (categories.size !== 1) return null;
  const children = guild.channels.cache.filter((c) => c.parentId === categories.first()!.id);
  const post = {} as Lanes['post'];
  const ids = {} as LaneIds;
  let forum: ForumChannel | undefined;
  for (const name of CHANNELS) {
    const found = children.filter((c) => c.name === name);
    const ch = found.first();
    if (found.size !== 1 || !ch) return null;
    ids[name] = ch.id;
    if (name === 'research-submissions') {
      if (ch.type !== ChannelType.GuildForum) return null;
      forum = ch;
    } else {
      if (ch.type !== ChannelType.GuildText && ch.type !== ChannelType.GuildAnnouncement) return null;
      post[name] = ch;
    }
  }
  return forum ? { forum, post, ids } : null;
}
export const visibleTo = (l: Lanes, member: GuildMember, lane: HorizonChannel = 'horizon-challenge') =>
  (lane === 'research-submissions' ? l.forum : l.post[lane]).permissionsFor(member).has(P.ViewChannel);

const GRAPHICS: Record<string, [image: string, thumbnail?: string]> = {
  teaser: ['announcement-teaser', 'main-event-banner'],
  rules: ['visual-timeline'],
  launch: ['submissions-open'],
  voting: ['community-voting'],
  winners: ['winner-announcement', 'annual-award-emblem'],
};
const marker = (year: number, key: string) => `EPOCH Horizon ${year} • ${key}`;
/** A launch ping sent later than this is noise, so an overdue launch is published silently. */
export const PING_WINDOW_MS = 2 * 3_600_000;
const FORUM_TAGS: Record<string, string> = {
  'AI and machine intelligence': 'AI & computing',
  'Computing architectures': 'AI & computing',
  'Robotics and autonomy': 'Robotics',
  'Biotechnology and longevity': 'Biotech & longevity',
  'Brain-computer interfaces': 'BCI & neurotechnology',
  'Computational neuroscience': 'BCI & neurotechnology',
  'Human augmentation': 'Human augmentation',
  'Quantum technologies': 'Quantum',
  'Advanced materials': 'Materials & nano',
  Nanotechnology: 'Materials & nano',
  'Fusion and energy': 'Energy & fusion',
  'Space exploration': 'Space & physics',
  'Fundamental physics': 'Space & physics',
  'Synthetic biology': 'Synthetic biology',
  'Climate engineering': 'Climate & environment',
  Transportation: 'Transportation',
  Other: 'Other emerging science',
};
const errorCode = (err: unknown) => (err as { code?: number | string }).code;

/** Mirror one accepted entry into its forum thread. SQLite is authoritative; safe to repeat. */
export async function syncEntry(ctx: AppContext, store: HorizonStore, l: Lanes, entryId: number) {
  const { forum } = l;
  const gid = forum.guild.id;
  return ctx.mutex.run(`horizon-entry:${gid}:${entryId}`, async () => {
    const e = store.get(gid, entryId);
    if (!e || e.excluded_at !== null) return null;
    const prefix = `HC${e.year}-${e.id} · `;
    const name = truncate(prefix + sanitizeInline(content(e).title).replace(/\s+/g, ' '), 100);
    const foot = marker(e.year, `entry-${e.id}-r${e.revision}`);
    let thread;
    if (e.thread_id) {
      // Only "Unknown Channel" means deleted; an outage must not look like one.
      const found = await forum.guild.channels.fetch(e.thread_id).catch((err: unknown) => {
        if (errorCode(err) === 10003) return null;
        throw err;
      });
      if (!found) throw new Error('The entry thread was deleted. The entry itself is still stored.');
      if (!found.isThread() || found.parentId !== forum.id)
        throw new Error('The recorded entry thread is not in the Horizon forum.');
      thread = found;
    } else {
      // A thread created just before a crash is recognised by its unique prefix instead of duplicated.
      const mine = <T extends { name: string; ownerId: string | null }>(t: T) =>
        t.name.startsWith(prefix) && t.ownerId === ctx.client.user?.id;
      thread =
        (await forum.threads.fetchActive()).threads.find(mine) ??
        (await forum.threads.fetchArchived({ limit: 100 })).threads.find(mine) ??
        null;
    }
    if (!thread) {
      const tag = forum.availableTags.find((t) => !t.moderated && t.name === FORUM_TAGS[content(e).field]);
      if (!tag && forum.flags.has(ChannelFlagsBitField.Flags.RequireTag))
        throw new Error('The Horizon forum requires a tag that no longer exists.');
      thread = await forum.threads.create({
        name,
        message: { embeds: [entryEmbed(e).setFooter({ text: foot })], allowedMentions: { parse: [] } },
        autoArchiveDuration: 10080,
        ...(tag ? { appliedTags: [tag.id] } : {}),
      });
    }
    store.rememberThread(e, thread.id, 0);
    if (e.synced_revision !== e.revision) {
      if (thread.archived) await thread.setArchived(false, 'Horizon entry revision');
      const starter = await thread.fetchStarterMessage({ force: true });
      if (!starter || starter.author.id !== ctx.client.user?.id)
        throw new Error('The entry thread does not start with an EPOCH message.');
      if (!starter.embeds.some((b) => b.footer?.text === foot))
        await starter.edit({
          embeds: [entryEmbed(e).setFooter({ text: foot })],
          allowedMentions: { parse: [] },
        });
      if (thread.name !== name) await thread.setName(name, 'Horizon entry revision');
      store.rememberThread(e, thread.id, e.revision);
    }
    return thread.url;
  });
}

export interface HorizonDeps {
  /** Open the staged channels to members. Must refuse before the teaser. */
  reveal(guild: Guild, year: number, now: number): Promise<void>;
  /** Create or verify the native launch event; returns its ID. */
  launchEvent(guild: Guild, year: number, now: number): Promise<string>;
  /** Register `/horizon`, which is withheld from Discord until the first teaser. */
  syncCommands(): Promise<unknown>;
}

/**
 * Brings Discord in line with the calendar. Every delivery is its own step with a stored receipt, so any
 * tick, restart or partial failure resumes exactly where it stopped, and one failing step (an upload, a
 * role) never holds up the others. Deadlines are enforced by HorizonStore, never by this schedule.
 */
export class HorizonRunner {
  private readonly backoff = new Map<string, { failures: number; until: number }>();
  constructor(
    private readonly ctx: AppContext,
    private readonly deps: HorizonDeps,
    private readonly clock: () => number = Date.now,
  ) {}

  async tick(): Promise<void> {
    const year = editionYear(this.clock());
    if (phase(year, this.clock()) === 'preparing') return;
    for (const guild of this.ctx.client.guilds.cache.values()) {
      // Staging the hidden channels is the operator's explicit opt-in for a server.
      if (!guild.channels.cache.some((c) => c.name === HORIZON_CATEGORY)) continue;
      await this.ctx.mutex
        .run(`horizon-tick:${guild.id}`, () => this.reconcile(guild, year))
        .catch((err: unknown) =>
          this.ctx.log.error(
            { guildId: guild.id, year, err: (err as Error).message },
            'Horizon reconciliation failed',
          ),
        );
    }
  }

  /** Run `fn` unless it recently failed. Failures are logged and retried after 1, 2, 4 … 60 minutes. */
  private async attempt(guild: Guild, year: number, key: string, fn: () => Promise<void>): Promise<boolean> {
    const id = `${guild.id}:${year}:${key}`;
    const wait = this.backoff.get(id);
    if (wait && this.clock() < wait.until) return false;
    try {
      await fn();
      this.backoff.delete(id);
      return true;
    } catch (err) {
      const failures = (wait?.failures ?? 0) + 1;
      // Slightly under whole minutes, so a retry is not pushed past the next minute's tick.
      const delay = Math.min(60, 2 ** (failures - 1)) * 60_000 - 5_000;
      this.backoff.set(id, { failures, until: this.clock() + delay });
      this.ctx.log.warn(
        { guildId: guild.id, year, step: key, failures, err: (err as Error).message },
        'Horizon step failed; it will be retried',
      );
      return false;
    }
  }

  private async reconcile(guild: Guild, year: number): Promise<void> {
    const { ctx } = this;
    const store = new HorizonStore(ctx.db, this.clock);
    const now = this.clock();
    const d = dates(year);
    const p = phase(year, now);
    const paused = () => store.ensure(guild.id, year).paused === 1;
    if (paused()) return;
    const entries = () => store.list(guild.id, year).filter((e) => e.excluded_at === null);
    // Channels first staged after an edition ended must not announce that edition's "results".
    if (
      !['teaser', 'submissions'].includes(p) &&
      !store.delivery(guild.id, year, 'launch') &&
      !entries().length
    )
      return;

    const step = async (key: string, fn: () => Promise<string>) => {
      if (store.delivery(guild.id, year, key)) return true;
      if (paused()) return false;
      return this.attempt(guild, year, key, async () => {
        const id = await fn();
        store.record(guild.id, year, key, id);
        audit(ctx, guild.id, null, 'horizon.delivery', { year, key, id });
      });
    };
    const post = (ch: PostChannel, key: string, embed: EmbedBuilder, ping = false) =>
      step(key, () => this.postOnce(store, ch, year, key, embed, ping));

    // Nothing else is meaningful until members can see the channels.
    const open = await step('infrastructure-revealed', async () => {
      await this.deps.reveal(guild, year, now);
      return 'ok';
    });
    if (!open) return;
    if (year === FIRST_YEAR)
      await step('commands-registered', async () => {
        await this.deps.syncCommands();
        return 'ok';
      });
    if (now < d.launch) await step('native-event', () => this.deps.launchEvent(guild, year, now));

    const l = lanes(guild);
    if (!l) throw new Error('A Horizon channel is missing, renamed or duplicated; nothing was published.');
    const say = (ch: PostChannel, kind: AnnouncementKind, ping = false) =>
      post(ch, kind, announcement(year, kind, l.ids), ping);
    const hub = l.post['horizon-challenge'];
    const booth = l.post['community-voting'];

    await post(l.post['challenge-rules'], 'rules', rulesEmbed(year));
    await post(l.post['challenge-rules'], 'method', methodEmbed(year));

    if (p === 'teaser') await say(hub, 'teaser');
    if (p === 'submissions') {
      await say(hub, 'launch');
      await step('launch-summary', async () => {
        const ch = this.announcements(guild);
        const embed = announcement(year, 'launch-summary', l.ids);
        return this.postOnce(store, ch, year, 'launch-summary', embed, now - d.launch <= PING_WINDOW_MS);
      });
      if (now >= d.reminder) await say(hub, 'submit-reminder');
      if (store.editions(guild.id).some((e) => e.year < year && e.finalized_at !== null))
        await say(l.post['prediction-archive'], 'annual-review');
    }

    // Entries whose thread could not be created or updated when they were submitted.
    for (const e of entries()
      .filter((e) => e.synced_revision < e.revision)
      .slice(0, 8))
      await this.attempt(
        guild,
        year,
        `entry-${e.id}`,
        async () => void (await syncEntry(ctx, store, l, e.id)),
      );

    if (p === 'review') await say(hub, 'closed');
    if (p === 'voting') {
      await say(booth, 'voting');
      if (now >= d.voteReminder) await say(booth, 'vote-reminder');
    }
    if (p === 'tally') await say(booth, 'vote-closed');
    if (p === 'finished' && !paused()) {
      const result = store.finalize(guild.id, year);
      await post(l.post['hall-of-fame'], 'winners', resultEmbed(result));
      await post(hub, 'winners-notice', winnersNotice(result, l.ids));
      for (const [i, r] of result.podium.entries())
        await step(`award-${i + 1}`, () => this.award(guild, awardNames(year)[i]!, r.authorId));
      for (const e of entries()
        .filter((e) => !store.delivery(guild.id, year, `archive-${e.id}`))
        .slice(0, 8))
        await post(l.post['prediction-archive'], `archive-${e.id}`, entryEmbed(e));
    }
  }

  private announcements(guild: Guild): PostChannel {
    const id = this.ctx.store.channelId(guild.id, 'announcements');
    const ch = id
      ? guild.channels.cache.get(id)
      : guild.channels.cache.find((c) => c.name === 'announcements');
    if (ch?.type !== ChannelType.GuildText && ch?.type !== ChannelType.GuildAnnouncement)
      throw new Error('No #announcements channel for the launch notice.');
    return ch;
  }

  private async findMarked(ch: PostChannel, foot: string): Promise<Message<true> | undefined> {
    const recent = await ch.messages.fetch({ limit: 100, cache: false });
    return recent.find(
      (m) => m.author.id === this.ctx.client.user?.id && m.embeds.some((b) => b.footer?.text === foot),
    );
  }

  /** Send once. A message that was delivered but never recorded is recognised by its footer. */
  private async postOnce(
    store: HorizonStore,
    ch: PostChannel,
    year: number,
    key: string,
    embed: EmbedBuilder,
    ping: boolean,
  ): Promise<string> {
    const { ctx } = this;
    const gid = ch.guild.id;
    const me = ch.guild.members.me ?? (await ch.guild.members.fetchMe());
    const perms = ch.permissionsFor(me);
    if (!perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory]))
      throw new Error(`EPOCH cannot post in #${ch.name}.`);
    const foot = marker(year, key);
    const before = await this.findMarked(ch, foot);
    if (before) return before.id;

    const attemptKey = `${key}:ping-attempt`;
    if (ping && store.delivery(gid, year, attemptKey)) {
      // An earlier attempt may have reached members. Publish the text, but never risk a second ping.
      ctx.log.warn({ guildId: gid, year, key }, 'Horizon ping was already attempted; posting silently');
      ping = false;
    }
    if (ping && !perms.has(P.MentionEveryone))
      throw new Error(`EPOCH cannot mention everyone in #${ch.name}.`);

    embed.setFooter({ text: foot });
    const files: AttachmentBuilder[] = [];
    if (perms.has(P.AttachFiles))
      for (const [i, name] of (GRAPHICS[key] ?? []).entries()) {
        const art = await horizonArt(year, name!).catch((err: unknown) => {
          ctx.log.warn({ year, key, err: (err as Error).message }, 'Horizon artwork unavailable');
          return null;
        });
        if (!art) continue;
        files.push(new AttachmentBuilder(art.data, { name: art.name }));
        if (i === 0) embed.setImage(`attachment://${art.name}`);
        else embed.setThumbnail(`attachment://${art.name}`);
      }
    const payload = {
      embeds: [embed],
      ...(ping ? { content: '@everyone' } : {}),
      allowedMentions: { parse: ping ? ['everyone' as const] : [] },
      nonce: createHash('sha256').update(`${gid}:${year}:${key}`).digest('hex').slice(0, 24),
      enforceNonce: true,
    };
    if (ping) store.record(gid, year, attemptKey, 'attempted');
    let sent: Message<true>;
    try {
      sent = await ch.send({ ...payload, files });
    } catch (err) {
      // Discord's own JSON error codes mean the message was refused, so a retry may still ping.
      if (ping && typeof errorCode(err) === 'number') store.forget(gid, year, attemptKey);
      if (!files.length) throw err;
      const delivered = await this.findMarked(ch, foot);
      if (delivered) return delivered.id;
      ctx.log.warn(
        { guildId: gid, year, key, err: (err as Error).message },
        'Horizon artwork upload failed; publishing without it',
      );
      embed.setImage(null).setThumbnail(null);
      return (await ch.send({ ...payload, files: [] })).id;
    }
    // An uploaded file used by an embed is listed on the embed, not in message.attachments.
    if (files.length && !sent.embeds[0]?.image?.url.startsWith('https://')) {
      ctx.log.warn({ guildId: gid, year, key }, 'Horizon artwork is missing from the message; re-attaching');
      await sent
        .edit({ embeds: [embed], files, allowedMentions: { parse: [] } })
        .catch((err: unknown) =>
          ctx.log.warn({ guildId: gid, key, err: (err as Error).message }, 'Horizon artwork retry failed'),
        );
    }
    if (ping && !sent.mentions.everyone)
      ctx.log.warn({ guildId: gid, year, key }, 'Discord did not register the launch @everyone mention');
    return sent.id;
  }

  /** Give one cosmetic role. A winner who left keeps the archive recognition; nobody inherits the role. */
  private async award(guild: Guild, roleName: string, userId: string): Promise<string> {
    const named = (await guild.roles.fetch()).filter((r) => r.name === roleName);
    const role = named.first();
    if (named.size !== 1 || !role || role.managed || role.permissions.bitfield !== 0n || !role.editable)
      throw new Error(`The role “${roleName}” is missing, duplicated, not cosmetic or above EPOCH.`);
    const winner = await guild.members.fetch({ user: userId, force: true }).catch((err: unknown) => {
      if (errorCode(err) === 10007 || errorCode(err) === 10013) return null;
      throw err;
    });
    if (!winner) return 'member-departed';
    if (!winner.roles.cache.has(role.id)) await winner.roles.add(role, 'Horizon Challenge cosmetic award');
    return role.id;
  }
}
