import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findAssetsDir } from '../emojis/generator.js';
import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits as P,
  ChannelFlagsBitField,
  type Guild,
  type ForumChannel,
  type TextChannel,
  type NewsChannel,
  type GuildMember,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { absTime, sanitizeInline, field, truncate } from '../services/embeds.js';
import { audit } from '../commands/util.js';
import {
  CHANNELS,
  dates,
  editionYear,
  phase,
  content,
  HorizonStore,
  MIN_RATERS,
  PRIOR_STRENGTH,
  FIRST_YEAR,
  type Entry,
  type Ranked,
  type Results,
  type HorizonChannel,
  type EntryPayload,
} from './model.js';

const CATEGORY = '🌌 THE HORIZON CHALLENGE';
const CYAN = 0x00e5ff;
const VIOLET = 0x9a75ff;
type PostChannel = TextChannel | NewsChannel;
type Lanes = {
  forum: ForumChannel;
  post: Record<Exclude<HorizonChannel, 'research-submissions'>, PostChannel>;
};
export const awardNames = (year: number) => [
  `Horizon Laureate ${year}`,
  `Distinguished Futurist ${year}`,
  `Emerging Visionary ${year}`,
];
export function hasHorizon(guild: Guild): boolean {
  return (
    guild.channels.cache.filter((c) => c.type === ChannelType.GuildCategory && c.name === CATEGORY).size === 1
  );
}
export async function lanes(guild: Guild): Promise<Lanes | null> {
  const list = await guild.channels.fetch();
  const categories = list.filter((c) => c?.type === ChannelType.GuildCategory && c.name === CATEGORY);
  if (categories.size !== 1) return null;
  const parent = categories.first()!.id;
  const forum = list.filter((c) => c?.parentId === parent && c.name === 'research-submissions');
  if (forum.size !== 1 || forum.first()?.type !== ChannelType.GuildForum) return null;
  const post = {} as Lanes['post'];
  for (const name of CHANNELS) {
    if (name === 'research-submissions') continue;
    const choices = list.filter((c) => c?.parentId === parent && c.name === name);
    if (choices.size !== 1) return null;
    const ch = choices.first();
    if (!ch || !(ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement)) return null;
    post[name] = ch;
  }
  const ch = forum.first();
  if (ch?.type !== ChannelType.GuildForum) return null;
  return { forum: ch, post };
}
export function visibleTo(l: Lanes, member: GuildMember, mode: 'forum' | 'vote' | 'archive') {
  const ch =
    mode === 'forum' ? l.forum : mode === 'vote' ? l.post['community-voting'] : l.post['prediction-archive'];
  return ch.permissionsFor(member)?.has(P.ViewChannel) === true;
}
const base = (title: string, description?: string, color = VIOLET) =>
  new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(description ?? null);
const safe = (s: string) => sanitizeInline(s);
export function entryEmbed(e: Entry, payload: EntryPayload = content(e), showRevision = e.revision) {
  const b = base(
    `Horizon ${e.year} · Entry #${e.id}: ${truncate(safe(payload.title), 90)}`,
    `Author: <@${e.author_id}> · ${safe(payload.field)}\nSubmitted ${absTime(e.created_at)} · Revision ${showRevision}`,
  );
  field(b, `Current state — ${e.year}`, safe(payload.current));
  field(b, 'The breakthrough', safe(payload.breakthrough));
  field(b, `The world of ${e.year + 30}`, safe(payload.future));
  field(
    b,
    `Development timeline (${e.year + 5} / ${e.year + 10} / ${e.year + 20} / ${e.year + 30})`,
    safe(payload.timeline),
  );
  field(b, 'Civilizational impact', safe(payload.impact));
  field(b, 'Bottlenecks and limitations', safe(payload.limitations));
  field(b, 'Confidence', `${payload.confidence}%`);
  field(b, 'Sources', safe(payload.sources));
  field(b, 'AI assistance disclosure', safe(payload.aiDisclosure));
  field(b, 'Supporting material', safe(payload.supporting));
  return b;
}
export function votingMethod() {
  return `Private /horizon vote: rate each entry from 1–5 in **impact (30%)**, **scientific/technical plausibility (25%)**, **originality/obscurity (20%)**, **research/evidence (15%)**, and **explanation/forecasting (10%)**.
One editable ballot per voter per entry; self-votes forbidden. Voters must be non-bot members who joined by the launch and had accounts at least seven days old at launch. No alternate accounts, brigading or vote manipulation. Administrators may exclude entries or voters for documented rule violations before finalization.
Weighted mean is smoothed toward the pooled eligible weighted rating mean with ${PRIOR_STRENGTH} prior ratings (or neutral 3/5 if no ratings): (n × entry mean + ${PRIOR_STRENGTH} × pooled mean) / (n + ${PRIOR_STRENGTH}). Minimum ${MIN_RATERS} independent eligible voters for any award. Scores are calculated on the 1–5 scale and ties break on smoothed impact, plausibility, original submission time then entry ID. No live vote counts or scores; moderators never publish individual ballots.
Secondary recognition (archive only): top smoothed originality, top smoothed impact, best mean of plausibility/research, most ambitious mean of impact/originality, and Community Favorite by unsmoothed weighted mean. The same entry may win different categories. Awards may be unfilled if too few entries qualify. No paid prizes.`;
}
export function scheduleText(year: number) {
  const d = dates(year);
  return [
    `Teaser: ${absTime(d.teaser)}`,
    `Official launch: ${absTime(d.launch)}`,
    `Submissions close: ${absTime(d.submissionsClose)}`,
    `Voting opens: ${absTime(d.votingOpen)}`,
    `Voting closes: ${absTime(d.votingClose)}`,
    `Winners: ${absTime(d.winners)}`,
  ].join('\n');
}
export function rulesEmbed(year: number) {
  const e = base(
    `Horizon Challenge ${year} → ${year + 30} · Official rules`,
    `**One original, evidence-grounded research submission per person.** Identify a specific discovery, experimental technology or research direction, not a broad assertion like “AI will change everything.” Similar technologies are allowed if analysis is meaningfully distinct. AI-assisted research is allowed with disclosure. No fabricated findings or citations; differentiate demonstrated results from speculation. Revisions of your entry are accepted until the submission deadline. Critique respectfully. Sources must include at least two distinct URLs (primary literature preferred); the bot checks structure, not factual truth. Members and staff may flag misinformation for review.
 
 **Entry format:** technology/discovery; field; current demonstrated state; overlooked breakthrough; ${year + 30} vision; timeline (${year + 5}, ${year + 10}, ${year + 20}, ${year + 30}); civilizational impact; limitations; confidence (0–100%); sources; AI assistance disclosure; optional supporting links. Use /horizon submit (same command to revise), and attach diagrams/papers/videos as supporting posts inside your entry's discussion thread. The database preserves your original and all revisions, and the final accepted forecast is archived.
 `,
  );
  field(e, 'Timeline (Pacific Time; displayed locally)', scheduleText(year));
  field(
    e,
    'Awards (cosmetic only)',
    awardNames(year)
      .map((name, i) => ['🥇', '🥈', '🥉'][i] + ' ' + name)
      .join('\n'),
  );
  return e;
}
export function announcement(
  year: number,
  kind: 'teaser' | 'launch' | 'reminder' | 'closed' | 'voting' | 'voteReminder' | 'voteClosed',
  l: Lanes,
) {
  const horizon = year + 30;
  const launch = `Somewhere in a laboratory, a university, a research paper, or an overlooked experiment, the foundations of humanity’s future may already exist.\n\nThe technologies that will define civilization thirty years from now could be sitting right in front of us.\n\n**Your challenge is to find them.**\n\nThe Horizon Challenge is The Next Epoch’s new annual tradition, originated by **Palantír**. Each year we look thirty years ahead: ${year} → ${horizon}. Identify a specific overlooked discovery or emerging technology; trace its evidence, forecast a timeline and evaluate its civilizational potential.\n\n`;
  const common = `Rules: <#${l.post['challenge-rules'].id}> · Submit with /horizon submit in <#${l.forum.id}> · <#${l.post['horizon-discussion'].id}>\n${scheduleText(year)}`;
  switch (kind) {
    case 'teaser':
      return base(`🌌 The Horizon Challenge · ${year} Edition — The World of ${horizon}`, launch + common);
    case 'launch':
      return base(`🌌 The Horizon Challenge ${year} — LAUNCHED`, launch + common, CYAN);
    case 'reminder':
      return base(
        '🔬 Submissions close soon',
        `One discovery, one researched forecast. Revise with /horizon submit until ${absTime(dates(year).submissionsClose)}. <#${l.forum.id}>`,
      );
    case 'closed':
      return base(
        '⌛ Submissions closed',
        `Submitted forecasts are now frozen for review. Community voting opens ${absTime(dates(year).votingOpen)}. Read entries in <#${l.forum.id}>.`,
      );
    case 'voting':
      return base(
        '🗳️ Community voting is open',
        `Read /horizon entries and privately rate each entry with /horizon vote. Voting closes ${absTime(dates(year).votingClose)}. No results or counts are visible while voting is open.\n\n${votingMethod()}`,
        CYAN,
      );
    case 'voteReminder':
      return base(
        '🗳️ Voting closes soon',
        `Vote privately using /horizon vote by ${absTime(dates(year).votingClose)}. Read entries first. No live results.`,
      );
    case 'voteClosed':
      return base(
        '⌛ Voting closed',
        `Private ballots are frozen. Winners will be announced ${absTime(dates(year).winners)} at <#${l.post['hall-of-fame'].id}>.`,
      );
  }
}
const rankText = (r: Ranked) =>
  `#${r.entryId} · **${safe(r.title)}** · <@${r.authorId}> • ${r.score.toFixed(2)}/5 (${r.ratings} eligible ratings)`;
export function resultEmbed(result: Results) {
  const e = base(
    `🏆 Horizon Challenge ${result.year} · Hall of Fame`,
    result.podium.length
      ? result.podium
          .map((r, i) => `${['🥇', '🥈', '🥉'][i]} **${awardNames(result.year)[i]}**\n${rankText(r)}`)
          .join('\n\n')
      : 'No entries received enough eligible ratings to award a podium.',
  );
  field(
    e,
    'Archive recognition',
    Object.entries(result.secondary)
      .map(([award, r]) => `${award}: ${r ? `#${r.entryId} · ${safe(r.title)}` : 'Not awarded'}`)
      .join('\n'),
  );
  field(
    e,
    'Scoring',
    `Smoothed weighted 1–5 scores; pooled prior ${result.priorMean.toFixed(2)}/5. Minimum ${MIN_RATERS} eligible ratings. Individual ballots remain private. Full historical results: /horizon results year:${result.year}.`,
  );
  return e;
}
const GRAPHICS: Record<string, [string, string?]> = {
  teaser: ['announcement-teaser.png', 'main-event-banner.png'],
  rules: ['visual-timeline.png'],
  launch: ['submissions-open.png'],
  voting: ['community-voting.png'],
  winners: ['winner-announcement.png', 'annual-award-emblem.png'],
};
async function artFor(year: number, key: string) {
  const names = year === 2027 ? GRAPHICS[key] : undefined;
  if (!names) return [];
  try {
    return await Promise.all(
      names
        .filter((n): n is string => !!n)
        .map(async (name) => ({
          name,
          attachment: await readFile(join(findAssetsDir(), '..', 'horizon', name)),
        })),
    );
  } catch {
    return [];
  }
}
const marker = (year: number, key: string) => `EPOCH Horizon ${year} • ${key}`;
/** Reuse a marked prior send after interruption. Channel must permit history reads. */
async function postOnce(
  ctx: AppContext,
  store: HorizonStore,
  ch: PostChannel,
  year: number,
  key: string,
  embed: EmbedBuilder,
  ping = false,
) {
  const gid = ch.guild.id;
  if (store.delivery(gid, year, key)) return;
  const me = ch.guild.members.me ?? (await ch.guild.members.fetchMe());
  if (!ch.permissionsFor(me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory]))
    throw new Error(`Missing safe announcement/history permissions in #${ch.name}.`);
  if (ping && !ch.permissionsFor(me)?.has(P.MentionEveryone))
    throw new Error('EPOCH lacks permission for the one official launch mention.');
  const foot = marker(year, key);
  let existing = (await ch.messages.fetch({ limit: 100, cache: false })).find(
    (m) => m.author.id === me.id && m.embeds.some((b) => b.footer?.text === foot),
  );
  if (!existing) {
    const nonce = createHash('sha256').update(`${gid}:${year}:${key}`).digest('hex').slice(0, 24);
    const art = await artFor(year, key);
    const payload = {
      embeds: [embed.setFooter({ text: foot })],
      ...(ping ? { content: '@everyone' } : {}),
      nonce,
      enforceNonce: true,
      allowedMentions: { parse: ping ? ['everyone' as const] : [] },
    };
    if (art[0]) embed.setImage('attachment://' + art[0].name);
    if (art[1]) embed.setThumbnail('attachment://' + art[1].name);
    try {
      existing = await ch.send({ ...payload, ...(art.length ? { files: art } : {}) });
    } catch (err) {
      if (!art.length) throw err;
      // If Discord rejects an upload, verify the marker before any text-only fallback.
      existing = (await ch.messages.fetch({ limit: 100, cache: false })).find(
        (m) => m.author.id === me.id && m.embeds.some((b) => b.footer?.text === foot),
      );
      if (!existing) {
        embed.setImage(null).setThumbnail(null);
        existing = await ch.send(payload);
      }
    }
    if (art.length) {
      if (!art.every((f) => existing?.attachments.some((a) => a.name === f.name)))
        ctx.log.warn(
          { guildId: gid, year, key },
          'Horizon artwork attachment was not retained; text announcement remains published.',
        );
    }
  }
  if (ping && !existing.mentions.everyone)
    ctx.log.warn(
      { guildId: gid, year, key },
      'Horizon launch message did not ping everyone; recording to prevent duplicate sends.',
    );
  store.record(gid, year, key, existing.id);
  audit(ctx, gid, null, 'horizon.delivery', { year, key, messageId: existing.id });
}
/** Forum data is mirrored from SQLite; retry a partial creation by stable thread prefix. */
export async function syncEntry(ctx: AppContext, store: HorizonStore, l: Lanes, entryId: number) {
  const gid = l.forum.guild.id;
  return ctx.mutex.run(`horizon-entry:${gid}:${entryId}`, async () => {
    const e = store.get(gid, entryId);
    if (!e || e.excluded_at !== null) return null;
    const prefix = `HC${e.year}-${e.id} · `;
    const name = truncate(prefix + safe(content(e).title).replace(/\s+/g, ' '), 100);
    const forum = l.forum;
    const find = <T extends { name: string }>(t: T) => t.name.startsWith(prefix);
    let thread = e.thread_id ? await forum.guild.channels.fetch(e.thread_id).catch(() => null) : null;
    if (thread && (!thread.isThread() || thread.parentId !== forum.id))
      throw new Error('Entry thread does not belong to this forum.');
    if (e.thread_id && !thread)
      throw new Error('The original entry thread was removed; contact staff; database archive retained.');
    if (!thread) {
      thread =
        (await forum.threads.fetchActive()).threads.find(find) ??
        (await forum.threads.fetchArchived({ limit: 100 })).threads.find(find) ??
        null;
    }
    if (!thread) {
      const tags: Record<string, string> = {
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
      const tag = forum.availableTags.find((t) => !t.moderated && t.name === tags[content(e).field]);
      const requireTag = forum.flags.has(ChannelFlagsBitField.Flags.RequireTag);
      if (requireTag && !tag) throw new Error('Forum requires a matching tag. Contact staff.');
      thread = await forum.threads.create({
        name,
        message: {
          embeds: [entryEmbed(e).setFooter({ text: marker(e.year, `entry-${e.id}-r${e.revision}`) })],
          allowedMentions: { parse: [] },
        },
        autoArchiveDuration: 10080,
        ...(tag ? { appliedTags: [tag.id] } : {}),
      });
    }
    if (!thread.isThread() || thread.parentId !== forum.id) throw new Error('Invalid entry forum thread.');
    store.rememberThread(e, thread.id, 0);
    if (e.synced_revision !== e.revision) {
      if (thread.archived) await thread.setArchived(false, 'Horizon entry revision synchronization');
      const starter = await thread.fetchStarterMessage({ force: true });
      if (!starter || starter.author.id !== ctx.client.user?.id)
        throw new Error('Cannot revise a forum post authored by somebody else.');
      const expected = marker(e.year, `entry-${e.id}-r${e.revision}`);
      if (!starter.embeds.some((b) => b.footer?.text === expected))
        await starter.edit({
          embeds: [entryEmbed(e).setFooter({ text: expected })],
          allowedMentions: { parse: [] },
        });
      if (thread.name !== name) await thread.setName(name, 'Horizon entry revision');
      store.rememberThread(e, thread.id, e.revision);
    }
    return thread.url;
  });
}
async function awardRoles(ctx: AppContext, store: HorizonStore, guild: Guild, result: Results) {
  const roles = await guild.roles.fetch();
  const me = guild.members.me ?? (await guild.members.fetchMe());
  for (const [i, r] of result.podium.entries()) {
    const key = `award-${i + 1}`;
    if (store.delivery(guild.id, result.year, key)) continue;
    const named = roles.filter((role) => role.name === awardNames(result.year)[i]);
    const role = named.first();
    if (
      named.size !== 1 ||
      !role ||
      role.managed ||
      role.permissions.bitfield !== 0n ||
      role.id === guild.id ||
      !me.permissions.has(P.ManageRoles) ||
      !role.editable
    )
      throw new Error('Winner role missing, elevated or not safely assignable.');
    const winner = await guild.members.fetch(r.authorId).catch((err: unknown) => {
      if ((err as { code?: number }).code === 10007) return null;
      throw err;
    });
    if (!winner) {
      store.record(guild.id, result.year, key, 'member-departed');
      continue;
    }
    if (!winner.roles.cache.has(role.id)) await winner.roles.add(role, 'Horizon Challenge cosmetic award');
    store.record(guild.id, result.year, key, role.id);
    audit(ctx, guild.id, null, 'horizon.award', {
      year: result.year,
      rank: i + 1,
      authorId: r.authorId,
      roleId: role.id,
    });
  }
}
const eventKey = 'infrastructure-revealed';
export function needsReconcile(store: HorizonStore, guild: string, year: number, now: number): boolean {
  const p = phase(year, now);
  if (p === 'preparing') return false;
  const d = dates(year);
  const ed = store.getEdition(guild, year);
  if (ed?.paused) return false;
  const missing = (...keys: string[]) => keys.some((key) => !store.delivery(guild, year, key));
  const entries = store.list(guild, year).filter((e) => e.excluded_at === null);
  if (entries.some((e) => e.synced_revision < e.revision)) return true;
  if (missing(eventKey, 'rules', 'method')) return true;
  if (p === 'teaser') return missing('teaser');
  if (p === 'submissions')
    return (
      missing('launch', 'launch-summary') ||
      (now >= d.reminder && missing('submit-reminder')) ||
      (store.editions(guild).some((e) => e.year < year && e.finalized_at !== null) &&
        missing('annual-review'))
    );
  if (p === 'review') return missing('closed');
  if (p === 'voting') return missing('voting') || (now >= d.voteReminder && missing('vote-reminder'));
  if (p === 'tally') return missing('vote-closed');
  const results = store.results(guild, year);
  return (
    !results ||
    missing(
      'winners',
      ...results.podium.map((_, i) => `award-${i + 1}`),
      ...entries.map((e) => `archive-${e.id}`),
    )
  );
}
/** Check overdue phases every minute: deterministic dates are independent of scheduler catch-up limits. */
export async function tickHorizon(
  ctx: AppContext,
  now = Date.now(),
  reveal?: (g: Guild, year: number) => Promise<void>,
) {
  const store = new HorizonStore(ctx.db, () => now);
  const year = editionYear(now);
  for (const guild of ctx.client.guilds.cache.values()) {
    if (!hasHorizon(guild)) continue;
    await ctx.mutex
      .run(`horizon-tick:${guild.id}`, async () => {
        const d = dates(year),
          p = phase(year, now);
        if (now < d.teaser || year < FIRST_YEAR) return;
        const ed = store.ensure(guild.id, year);
        if (ed.paused) return;
        if (!needsReconcile(store, guild.id, year, now)) return;
        if (reveal && !store.delivery(guild.id, year, eventKey)) {
          await reveal(guild, year);
          store.record(guild.id, year, eventKey, 'ok');
        }
        const l = await lanes(guild);
        if (!l) throw new Error('Horizon managed channels not provisioned; refusing publication.');
        // Teaser/rules may be repaired after restart, but dated prompts never spam once their window has ended.
        {
          await postOnce(ctx, store, l.post['challenge-rules'], year, 'rules', rulesEmbed(year));
          await postOnce(
            ctx,
            store,
            l.post['challenge-rules'],
            year,
            'method',
            base('Community scoring methodology', votingMethod()),
          );
        }
        if (p === 'teaser')
          await postOnce(
            ctx,
            store,
            l.post['horizon-challenge'],
            year,
            'teaser',
            announcement(year, 'teaser', l),
          );
        if (p === 'submissions') {
          await postOnce(
            ctx,
            store,
            l.post['horizon-challenge'],
            year,
            'launch',
            announcement(year, 'launch', l),
          );
          const announceId = ctx.store.channelId(guild.id, 'announcements');
          const announce = announceId
            ? await guild.channels.fetch(announceId)
            : guild.channels.cache.find(
                (c) =>
                  c.name === 'announcements' &&
                  (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement),
              );
          if (
            announce &&
            (announce.type === ChannelType.GuildText || announce.type === ChannelType.GuildAnnouncement)
          ) {
            await postOnce(
              ctx,
              store,
              announce,
              year,
              'launch-summary',
              base(
                `🌌 Horizon Challenge ${year} is live`,
                `The Next Epoch's new annual research competition, conceived by **Palantír**, asks you to find the overlooked discovery that could reshape civilization by ${year + 30}. Submit your original, evidence-based forecast using /horizon submit before ${absTime(d.submissionsClose)}. Read the official launch in <#${l.post['horizon-challenge'].id}> and rules in <#${l.post['challenge-rules'].id}>. Cosmetic winner roles and a permanent prediction archive await.`,
                CYAN,
              ),
              true,
            );
          } else
            ctx.log.warn(
              { guildId: guild.id },
              'Horizon launch mention blocked: announcements channel not found',
            );
          if (now >= d.reminder)
            await postOnce(
              ctx,
              store,
              l.post['horizon-challenge'],
              year,
              'submit-reminder',
              announcement(year, 'reminder', l),
            );
        }
        // Correctly mirror entries left pending by network failure, even after submissions close.
        for (const e of store
          .list(guild.id, year)
          .filter((e) => e.excluded_at === null && e.synced_revision < e.revision)
          .slice(0, 8)) {
          await syncEntry(ctx, store, l, e.id).catch((err: unknown) =>
            ctx.log.warn(
              { guildId: guild.id, entryId: e.id, error: (err as Error).message },
              'Horizon forum mirror failed',
            ),
          );
        }
        if (p === 'review')
          await postOnce(
            ctx,
            store,
            l.post['horizon-challenge'],
            year,
            'closed',
            announcement(year, 'closed', l),
          );
        if (p === 'voting') {
          await postOnce(
            ctx,
            store,
            l.post['community-voting'],
            year,
            'voting',
            announcement(year, 'voting', l),
          );
          if (now >= d.voteReminder)
            await postOnce(
              ctx,
              store,
              l.post['community-voting'],
              year,
              'vote-reminder',
              announcement(year, 'voteReminder', l),
            );
        }
        if (p === 'tally')
          await postOnce(
            ctx,
            store,
            l.post['community-voting'],
            year,
            'vote-closed',
            announcement(year, 'voteClosed', l),
          );
        if (p === 'finished') {
          const result = store.finalize(guild.id, year);
          await postOnce(ctx, store, l.post['hall-of-fame'], year, 'winners', resultEmbed(result));
          await awardRoles(ctx, store, guild, result).catch((err: unknown) =>
            ctx.log.warn(
              { guildId: guild.id, year, error: (err as Error).message },
              'Horizon role assignment blocked; retrying safely',
            ),
          );
          // Post immutable final forecast for each accepted entry in the protected permanent archive.
          for (const e of store
            .list(guild.id, year)
            .filter((e) => e.excluded_at === null && !store.delivery(guild.id, year, `archive-${e.id}`))
            .slice(0, 8)) {
            await postOnce(ctx, store, l.post['prediction-archive'], year, `archive-${e.id}`, entryEmbed(e));
          }
        }
        // Annual review prompt belongs at the new edition launch, not a fabricated evaluation.
        if (p === 'submissions' && store.editions(guild.id).some((x) => x.year < year && x.finalized_at)) {
          await postOnce(
            ctx,
            store,
            l.post['prediction-archive'],
            year,
            'annual-review',
            base(
              '🔭 Annual prediction review',
              `Review earlier forecasts with /horizon archive and cite new evidence. Staff can record fresh evidence separately using /horizon assess; original predictions stay unchanged. Statuses: 🟢 Achieved · 🔵 Ahead of Schedule · 🟡 On Track · 🟠 Behind Schedule · 🔴 Disproven · ⚪ Insufficient Evidence.`,
            ),
          );
        }
      })
      .catch((err: unknown) =>
        ctx.log.warn(
          { guildId: guild.id, year, error: (err as Error).message },
          'Horizon schedule reconciliation failed',
        ),
      );
  }
}
