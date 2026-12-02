import {
  ActionRowBuilder,
  ApplicationCommandType,
  ButtonBuilder,
  ButtonStyle,
  ContextMenuCommandBuilder,
  InteractionContextType,
  MessageFlags,
  type ButtonInteraction,
  type Message,
  type MessageActionRowComponentBuilder,
  type MessageContextMenuCommandInteraction,
  type UserContextMenuCommandInteraction,
} from 'discord.js';
import { ok, replyError } from '../commands/util.js';
import { CID, type ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { SKILLS, type SkillKey } from '../explore/evidence/types.js';
import { ROLES } from '../templates/architecture.js';
import { featureEnabled } from './permissions.js';

/** Right-click commands. They use no slash-command slots (Discord allows 5 per type). */
export const CHECK_CLAIM = 'Check this claim';
export const SAVE_TO_LIBRARY = 'Save to library';
export const SHARED_INTERESTS = 'Shared interests';

const menu = (name: string, type: ApplicationCommandType.Message | ApplicationCommandType.User) =>
  new ContextMenuCommandBuilder()
    .setName(name)
    .setType(type)
    .setContexts(InteractionContextType.Guild)
    .toJSON();

export const contextMenus = [
  menu(CHECK_CLAIM, ApplicationCommandType.Message),
  menu(SAVE_TO_LIBRARY, ApplicationCommandType.Message),
  menu(SHARED_INTERESTS, ApplicationCommandType.User),
];

// ── Check this claim ─────────────────────────────────────────────────────────

/** Plain-text signals for each reasoning skill. Simple rules, no model: easy to audit and to explain. */
const SIGNALS: Readonly<Record<SkillKey, readonly RegExp[]>> = {
  rel: [
    /\d+(?:\.\d+)?\s?%/,
    /\bpercent\b/i,
    /\b(?:doubl|tripl|halv)\w*/i,
    /\b\d+(?:\.\d+)?\s?x\b/i,
    /\btimes (?:more|less|higher|lower|faster)\b/i,
  ],
  cause: [
    /\blinked to\b/i,
    /\bassociated with\b/i,
    /\bcause[sd]?\b/i,
    /\bleads? to\b/i,
    /\btied to\b/i,
    /\bcorrelat\w*/i,
    /\bbecause of\b/i,
  ],
  bench: [
    /\bbenchmark\w*/i,
    /\bleaderboard\b/i,
    /\boutperform\w*/i,
    /\bbeats?\b/i,
    /\bin (?:the )?lab\b/i,
    /\brated\b/i,
    /\btop \d+%/i,
  ],
  proxy: [
    /\bhabitable\b/i,
    /\brecyclable\b/i,
    /\bzero[- ]emissions?\b/i,
    /\bnet[- ]zero\b/i,
    /\bcarbon[- ]neutral\b/i,
    /\bcapacity\b/i,
    /\bbiomarker\w*/i,
  ],
  sample: [
    /\bsurvey\w*/i,
    /\bpoll\w*/i,
    /\b\d{1,3} (?:people|participants|patients|users|respondents)\b/i,
    /\bone (?:study|city|case|person)\b/i,
    /\banecdot\w*/i,
  ],
  base: [
    /\bsince \d{4}\b/i,
    /\brecord (?:high|low)\b/i,
    /\bfirst time since\b/i,
    /\b(?:surged|plunged|soared|crashed|fell|rose)\b/i,
    /\bthis (?:year|quarter|month|week)\b/i,
  ],
  error: [
    /\bexactly\b/i,
    /\bprecisely\b/i,
    /\b\d+\.\d{2,}\b/,
    /\b(?:probability|chance|odds|sigma|margin of error)\b/i,
    /\b(?:projected|estimated?|up to)\b/i,
  ],
  instr: [
    /\b(?:image|photo|picture)\w*/i,
    /\bsatellite\w*/i,
    /\bdetect\w*/i,
    /\bsensor\w*/i,
    /\btelescope\w*/i,
    /\b(?:measured|observed|scan\w*)\b/i,
  ],
};

export function claimSkills(text: string): SkillKey[] {
  const scores = (Object.keys(SIGNALS) as SkillKey[])
    .map((k) => ({ k, n: SIGNALS[k].filter((re) => re.test(text)).length }))
    .filter((s) => s.n > 0)
    .sort((a, b) => b.n - a.n);
  return scores.slice(0, 2).map((s) => s.k);
}

function messageText(m: Message): string {
  return [m.content, ...m.embeds.flatMap((e) => [e.title ?? '', e.description ?? ''])]
    .join('\n')
    .slice(0, 4000);
}

async function checkClaim(ctx: AppContext, i: MessageContextMenuCommandInteraction<'cached'>) {
  const text = messageText(i.targetMessage);
  if (!text.trim()) return replyError(ctx, i, 'That message has no text to check.');
  const skills = claimSkills(text);
  const picks = skills.length ? skills : (['instr', 'sample'] as SkillKey[]);
  const e = ok(
    ctx,
    'Check this claim',
    skills.length
      ? 'These questions are a good place to start with this message. They come from simple text rules, not a judgement of whether it is true.'
      : 'Nothing obvious stood out, so start with two general questions. These come from simple text rules, not a judgement of whether it is true.',
  );
  for (const k of picks)
    e.addFields({ name: SKILLS[k].title, value: `${SKILLS[k].blurb}\n**Ask:** ${SKILLS[k].tip}` });
  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    picks.map((k) =>
      new ButtonBuilder()
        .setCustomId(CID.exploreOpen(`e1s-${k}`))
        .setLabel(`Practise: ${SKILLS[k].title}`.slice(0, 80))
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  return i.reply({
    embeds: [e],
    components: [row],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

// ── Save to library ──────────────────────────────────────────────────────────

const URL_RE = /https?:\/\/[^\s<>()]+/gi;
const DOI_RE = /\b10\.\d{4,9}\/[^\s<>()]+/i;

export function normaliseUrl(raw: string): string {
  try {
    const u = new URL(raw.replace(/[.,;:!?'"\]]+$/, ''));
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_|fbclid|gclid|ref$)/i.test(k)) u.searchParams.delete(k);
    u.hash = '';
    return `${u.protocol}//${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}${u.search}`.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

export function linksIn(text: string): { urls: string[]; dois: string[] } {
  const urls = [...new Set([...text.matchAll(URL_RE)].map((m) => normaliseUrl(m[0])))];
  const dois = [
    ...new Set(
      [...text.matchAll(new RegExp(DOI_RE, 'gi'))].map((m) => m[0].replace(/[.,;)]+$/, '').toLowerCase()),
    ),
  ];
  return { urls, dois };
}

/** Library items matching any link or DOI in the text. Only items EPOCH has already verified count. */
export function libraryMatches(db: Database, guildId: string, text: string): { id: number; title: string }[] {
  const { urls, dois } = linksIn(text);
  if (!urls.length && !dois.length) return [];
  const rows = db.all<{ id: number; title: string; url: string; doi: string | null }>(
    `SELECT id, title, url, doi FROM ein_items WHERE guild_id = ? AND status IN ('published','archived')
     ORDER BY id DESC LIMIT 5000`,
    [guildId],
  );
  return rows
    .filter((r) => urls.includes(normaliseUrl(r.url)) || (r.doi && dois.includes(r.doi.toLowerCase())))
    .slice(0, 5)
    .map(({ id, title }) => ({ id, title }));
}

async function saveToLibrary(ctx: AppContext, i: MessageContextMenuCommandInteraction<'cached'>) {
  if (!featureEnabled(ctx.db, i.guildId, 'research'))
    return replyError(ctx, i, 'The research library is paused in this server.');
  const text = [messageText(i.targetMessage), ...i.targetMessage.embeds.map((e) => e.url ?? '')].join('\n');
  const { urls, dois } = linksIn(text);
  if (!urls.length && !dois.length) return replyError(ctx, i, 'That message has no link or DOI to save.');
  const items = libraryMatches(ctx.db, i.guildId, text);
  if (!items.length)
    return i.reply({
      embeds: [
        ok(
          ctx,
          'Not in the library yet',
          'Your research library holds items EPOCH has already found and checked, and this link is not one of them. Try `/research search` for related work, or post it in #research-papers so curators can look at it.',
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  const t = Date.now();
  for (const item of items)
    ctx.db.run(
      'INSERT OR IGNORE INTO ein_saved (guild_id, user_id, item_id, created_at) VALUES (?, ?, ?, ?)',
      [i.guildId, i.user.id, item.id, t],
    );
  return i.reply({
    embeds: [
      ok(
        ctx,
        'Saved to your library',
        `${items.map((x) => `**#${x.id}** ${x.title.slice(0, 200)}`).join('\n')}\n\nFind it with \`/research saved\`.`,
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

// ── Shared interests (opt-in on both sides) ──────────────────────────────────

export const optedIn = (db: Database, guildId: string, userId: string) =>
  !!db.get('SELECT 1 FROM shared_interest_optin WHERE guild_id = ? AND user_id = ?', [guildId, userId]);

const INTEREST_KEYS = new Set(ROLES.filter((r) => r.group === 'interest').map((r) => r.key));

export interface Shared {
  roles: string[];
  path: string | null;
  forecasts: string[];
  projects: string[];
}

export function sharedBetween(
  ctx: Pick<AppContext, 'db' | 'store'>,
  guildId: string,
  a: { id: string; roles: readonly string[] },
  b: { id: string; roles: readonly string[] },
): Shared {
  const interestIds = new Set(
    [...INTEREST_KEYS].map((k) => ctx.store.roleId(guildId, k)).filter((x): x is string => !!x),
  );
  const roles = a.roles.filter((r) => interestIds.has(r) && b.roles.includes(r));
  const choice = (u: string) =>
    ctx.db.get<{ interest: string }>(
      'SELECT interest FROM onboarding_choices WHERE guild_id = ? AND user_id = ?',
      [guildId, u],
    )?.interest ?? null;
  const pa = choice(a.id);
  const forecasts = ctx.db
    .all<{ title: string }>(
      `SELECT q.title FROM forecast_questions q
       WHERE q.guild_id = ? AND q.status = 'open'
         AND EXISTS (SELECT 1 FROM forecast_predictions p WHERE p.question_id = q.id AND p.user_id = ?)
         AND EXISTS (SELECT 1 FROM forecast_predictions p WHERE p.question_id = q.id AND p.user_id = ?)
       ORDER BY q.close_at LIMIT 5`,
      [guildId, a.id, b.id],
    )
    .map((r) => r.title);
  const projects = ctx.db
    .all<{ title: string }>(
      'SELECT title FROM community_projects WHERE guild_id = ? AND owner_id = ? AND active = 1 ORDER BY id DESC LIMIT 5',
      [guildId, b.id],
    )
    .map((r) => r.title);
  return { roles, path: pa && pa === choice(b.id) ? pa : null, forecasts, projects };
}

function optInRow(on: boolean) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(on ? CID.sharedOptOut : CID.sharedOptIn)
      .setLabel(on ? 'Stop sharing' : 'Let members compare interests with me')
      .setStyle(on ? ButtonStyle.Secondary : ButtonStyle.Primary),
  );
}

async function sharedInterests(ctx: AppContext, i: UserContextMenuCommandInteraction<'cached'>) {
  if (!featureEnabled(ctx.db, i.guildId, 'community'))
    return replyError(ctx, i, 'Community tools are paused in this server.');
  const mine = optedIn(ctx.db, i.guildId, i.user.id);
  if (i.targetUser.id === i.user.id || !mine) {
    return i.reply({
      embeds: [
        ok(
          ctx,
          'Shared interests',
          `This compares interest roles, onboarding paths, open forecasts you have both made, and the other person’s active projects. Both people must opt in, and you can stop at any time.\n\nYou are currently **${mine ? 'sharing' : 'not sharing'}**.`,
        ),
      ],
      components: [optInRow(mine)],
      flags: MessageFlags.Ephemeral,
    });
  }
  if (!optedIn(ctx.db, i.guildId, i.targetUser.id))
    return replyError(ctx, i, 'They have not opted in to comparing interests.');
  const target = i.targetMember;
  if (!target) return replyError(ctx, i, 'That person is not in the server.');
  const s = sharedBetween(
    ctx,
    i.guildId,
    { id: i.user.id, roles: [...i.member.roles.cache.keys()] },
    { id: target.id, roles: [...target.roles.cache.keys()] },
  );
  const e = ok(ctx, `You and ${target.displayName}`.slice(0, 256));
  const empty = !s.roles.length && !s.path && !s.forecasts.length && !s.projects.length;
  e.setDescription(empty ? 'Nothing in common yet. A good excuse to say hello.' : null);
  if (s.roles.length)
    e.addFields({ name: 'Shared interests', value: s.roles.map((r) => `<@&${r}>`).join(' ') });
  if (s.path) e.addFields({ name: 'Same starting path', value: s.path });
  if (s.forecasts.length)
    e.addFields({
      name: 'Forecasts you have both made',
      value: s.forecasts.map((t) => `• ${t.slice(0, 150)}`).join('\n'),
    });
  if (s.projects.length)
    e.addFields({ name: 'Their projects', value: s.projects.map((t) => `• ${t.slice(0, 150)}`).join('\n') });
  return i.reply({ embeds: [e], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function handleSharedButton(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  const on = p.action === 'optin';
  if (on)
    ctx.db.run(
      'INSERT OR IGNORE INTO shared_interest_optin (guild_id, user_id, opted_in_at) VALUES (?, ?, ?)',
      [i.guildId, i.user.id, Date.now()],
    );
  else
    ctx.db.run('DELETE FROM shared_interest_optin WHERE guild_id = ? AND user_id = ?', [
      i.guildId,
      i.user.id,
    ]);
  return i.update({
    embeds: [
      ok(
        ctx,
        'Shared interests',
        on
          ? 'You are now sharing. Members who also opted in can right-click you → Apps → Shared interests.'
          : 'You have stopped sharing. Nobody can compare interests with you now.',
      ),
    ],
    components: [optInRow(on)],
  });
}

export async function handleContextMenu(
  ctx: AppContext,
  i: MessageContextMenuCommandInteraction<'cached'> | UserContextMenuCommandInteraction<'cached'>,
) {
  if (!ctx.limiter.hit(`menu:${i.guildId}:${i.user.id}`, 10, 60_000).ok)
    return replyError(ctx, i, 'You are using that too quickly.');
  if (i.isMessageContextMenuCommand()) {
    if (i.commandName === CHECK_CLAIM) return checkClaim(ctx, i);
    if (i.commandName === SAVE_TO_LIBRARY) return saveToLibrary(ctx, i);
  } else if (i.commandName === SHARED_INTERESTS) return sharedInterests(ctx, i);
  return replyError(ctx, i, 'Unknown command.');
}
