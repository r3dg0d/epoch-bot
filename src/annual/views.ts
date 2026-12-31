import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';
import { endOfDay, founderKey, type Edition, type Prediction } from './data.js';
import {
  calibration,
  MIN_RANKED,
  score,
  STATUS_LABEL,
  type AnnualStore,
  type Resolution,
  type Score,
  type Status,
} from './store.js';

type Row = ActionRowBuilder<MessageActionRowComponentBuilder>;
export interface View {
  embeds: EmbedBuilder[];
  components: Row[];
}
const CYAN = 0x22d3ee;
const VIOLET = 0x8b6cff;
const GREEN = 0x34d399;
const RED = 0xf87171;
const GREY = 0x64748b;
export const PAGE = 8;

export const pct = (p: number | null) => (p === null ? '—' : `${Math.round(p * 1000) / 10}%`);
const bar = (p: number, n = 20) => '▰'.repeat(Math.round(p * n)) + '▱'.repeat(n - Math.round(p * n));
const row = (...b: MessageActionRowComponentBuilder[]): Row =>
  new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...b);
const button = (id: string, label: string, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const link = (url: string, label: string) =>
  new ButtonBuilder().setURL(url).setLabel(label).setStyle(ButtonStyle.Link);
const foot = (e: Edition) => `EPOCH · ${e.title} · Forecasts, not facts`;
const day = (e: Edition, p: Prediction) => `<t:${endOfDay(p.deadline, e.timezone) / 1000 - 1}:D>`;

export const siteUrl = (e: Edition, id?: string) => `${e.site}/${e.year}/${id ? `${id}/` : ''}`;
/** `2027-VIN-001`: the edition travels with every control, so an old button never answers for a new year. */
export const refOf = (e: Edition, p: Prediction) => `${e.year}-${p.id}`;

/** Ranges store their middle value; the button text says so. */
export const RANGES = [
  { label: '0–20', value: 10 },
  { label: '21–40', value: 30 },
  { label: '41–60', value: 50 },
  { label: '61–80', value: 70 },
  { label: '81–100', value: 90 },
] as const;

export function predictionView(
  s: AnnualStore,
  e: Edition,
  p: Prediction,
  guild: string,
  user: string,
  notice?: string,
): View {
  const history = s.history(guild, e.year, p.id);
  const last = history.at(-1);
  const status: Status = last?.status ?? 'pending';
  const open = s.isOpen(guild, e, p);
  const mine = s.mine(guild, e.year, user, p.id);
  const crowd = s.community(guild, e.year, p.id);
  const embed = new EmbedBuilder()
    .setColor(
      status === 'yes'
        ? GREEN
        : status === 'no'
          ? RED
          : status !== 'pending'
            ? GREY
            : founderKey(p) === 'VIN'
              ? CYAN
              : VIOLET,
    )
    .setAuthor({ name: `${p.id} · ${e.categoryNames.get(p.category) ?? p.category}` })
    .setTitle(truncate(p.title, 256))
    .setURL(siteUrl(e, p.id))
    .setDescription(
      `${notice ? `${notice}\n\n` : ''}> ${p.statement}\n\n${p.explanation}\n\n**${p.author}: ${pct(p.probability)}** · ${p.confidence}\n${bar(p.probability)}`,
    )
    .setFooter({ text: foot(e) });
  field(
    embed,
    'Your forecast',
    mine
      ? `**${pct(mine.probability)}**${mine.revision > 1 ? ` · revision ${mine.revision}` : ''}`
      : 'Not submitted',
    true,
  );
  const people = `${crowd.n} forecaster${crowd.n === 1 ? '' : 's'}`;
  field(
    embed,
    'Community',
    mine || !open
      ? crowd.n
        ? `Median **${pct(crowd.median)}** · mean ${pct(crowd.mean)} · ${people}`
        : 'No forecasts yet'
      : `${people} · the numbers appear after you submit yours`,
    true,
  );
  field(
    embed,
    status === 'pending' ? 'Deadline' : 'Status',
    status === 'pending' ? day(e, p) : `**${STATUS_LABEL[status]}** · deadline ${day(e, p)}`,
    true,
  );
  if (last && status !== 'pending') field(embed, 'Latest decision', decision(last));
  const evidence = s.evidence(guild, e.year, 'evidence', p.id, 4);
  if (evidence.length)
    field(
      embed,
      'Evidence',
      evidence.map((v) => `[${truncate(sanitizeInline(v.title), 90)}](${v.url})`).join('\n'),
    );
  field(embed, 'How it resolves', p.criteria);
  if (p.related.length)
    field(
      embed,
      'Related',
      p.related
        .slice(0, 4)
        .map((r) => {
          const q = e.byId.get(r.id)!;
          return `${q.id} · ${q.title} · ${pct(q.probability)}`;
        })
        .join('\n'),
    );
  const ref = refOf(e, p);
  const rows: Row[] = [];
  if (open) {
    rows.push(
      row(
        ...RANGES.map((r) =>
          button(
            `ep:annual:vote:${ref}:${r.value}`,
            `${r.label} (${r.value}%)`,
            mine?.probability === r.value / 100 ? ButtonStyle.Success : ButtonStyle.Primary,
          ),
        ),
      ),
    );
    rows.push(
      row(
        button(`ep:annual:exact:${ref}`, 'Enter exact %'),
        button(`ep:annual:start:${e.year}:${p.id}`, 'Next prediction'),
        button(`ep:annual:random:${e.year}`, 'Random'),
        link(siteUrl(e, p.id), 'Open on the web'),
      ),
    );
  } else
    rows.push(row(button(`ep:annual:random:${e.year}`, 'Random'), link(siteUrl(e, p.id), 'Open on the web')));
  return { embeds: [embed], components: rows };
}
const decision = (r: Resolution) =>
  `**${STATUS_LABEL[r.status]}** <t:${Math.floor(r.created_at / 1000)}:D>: ${truncate(sanitizeInline(r.reason), 500)}${
    r.source_url ? `\n[Source](${r.source_url})` : ''
  }`;

export function exactModal(e: Edition, p: Prediction) {
  return new ModalBuilder()
    .setCustomId(`ep:annual:modal:${refOf(e, p)}`)
    .setTitle(truncate(`${p.id}: your probability`, 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('probability')
          .setLabel('Chance that this happens, 0 to 100')
          .setPlaceholder('e.g. 35')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(6),
      ),
    );
}
/** "35", "35%", "35.5" → a probability. Plain numbers are always percentages, so "1" means 1%. */
export function parsePercent(raw: string): number | null {
  const m = /^(\d{1,3}(?:[.,]\d)?)\s*%?$/.exec(raw.trim());
  if (!m) return null;
  const v = Number(m[1]!.replace(',', '.'));
  return v <= 100 ? Math.round(v * 10) / 1000 : null;
}

export const SORTS = {
  original: 'Original order',
  high: 'Most likely',
  low: 'Least likely',
  even: 'Closest to 50%',
  deadline: 'Deadline',
} as const;
export type Sort = keyof typeof SORTS;
export interface Filter {
  category?: string | null;
  founder?: string | null;
  status?: string | null;
  sort?: string | null;
  query?: string | null;
}
export function select(
  e: Edition,
  statuses: Map<string, Resolution>,
  f: Filter,
  from = e.predictions,
): Prediction[] {
  const out = from.filter(
    (p) =>
      (!f.category || p.category === f.category) &&
      (!f.founder || founderKey(p) === f.founder) &&
      (!f.status || (statuses.get(p.id)?.status ?? 'pending') === f.status),
  );
  const by: Record<Sort, ((a: Prediction, b: Prediction) => number) | null> = {
    original: null,
    high: (a, b) => b.probability - a.probability,
    low: (a, b) => a.probability - b.probability,
    even: (a, b) => Math.abs(a.probability - 0.5) - Math.abs(b.probability - 0.5),
    deadline: (a, b) => a.deadline.localeCompare(b.deadline),
  };
  const cmp = by[(f.sort ?? 'original') as Sort] ?? null;
  return cmp ? [...out].sort(cmp) : out;
}
const code = (v: string | null | undefined) => v ?? '-';
export const encodeFilter = (f: Filter) =>
  [f.category, f.founder, f.status, f.sort].map((v) => code(v).replace('_', '')).join('_');
export function decodeFilter(s: string): Filter {
  const [category, founder, status, sort] = s.split('_').map((v) => (v === '-' ? null : v));
  return { category, founder, status: status === 'underreview' ? 'under_review' : status, sort };
}

export function listView(
  s: AnnualStore,
  e: Edition,
  guild: string,
  user: string,
  items: Prediction[],
  page: number,
  heading: string,
  filter?: Filter,
): View {
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const n = Math.min(Math.max(0, page), pages - 1);
  const shown = items.slice(n * PAGE, (n + 1) * PAGE);
  const statuses = s.statuses(guild, e.year);
  const answered = s.answered(guild, e.year, user);
  const embed = new EmbedBuilder()
    .setColor(CYAN)
    .setTitle(truncate(heading, 256))
    .setDescription(
      shown.length
        ? shown
            .map((p) => {
              const st = statuses.get(p.id)?.status ?? 'pending';
              const you = answered.get(p.id);
              return `**${pct(p.probability)}** · [${p.title}](${siteUrl(e, p.id)})\n-# ${p.id} · ${p.author} · ${STATUS_LABEL[st]}${you === undefined ? '' : ` · you: ${pct(you)}`}`;
            })
            .join('\n')
        : 'Nothing matches. Try fewer filters.',
    )
    .setFooter({
      text: `${items.length} prediction${items.length === 1 ? '' : 's'} · page ${n + 1} of ${pages}`,
    });
  const rows: Row[] = [];
  if (shown.length)
    rows.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`ep:annual:pick:${e.year}`)
          .setPlaceholder('Open a prediction')
          .addOptions(
            shown.map((p) => ({
              label: truncate(p.title, 100),
              description: `${p.id} · ${p.author} ${pct(p.probability)}`,
              value: p.id,
            })),
          ),
      ),
    );
  const web = link(siteUrl(e), `Explore all ${e.predictions.length}`);
  if (filter && pages > 1)
    rows.push(
      row(
        button(
          `ep:annual:page:${e.year}:${encodeFilter(filter)}:${Math.max(0, n - 1)}`,
          '← Previous',
        ).setDisabled(n === 0),
        // A distinct ID even on the last page: Discord rejects duplicate custom IDs in one message.
        button(`ep:annual:page:${e.year}:${encodeFilter(filter)}:${n + 1}`, 'Next →').setDisabled(
          n + 1 >= pages,
        ),
        web,
      ),
    );
  else rows.push(row(web));
  return { embeds: [embed], components: rows };
}

export const pages = (n: number) => Math.max(1, Math.ceil(n / PAGE));

export function statsView(s: AnnualStore, e: Edition, guild: string): View {
  const ps = e.predictions;
  const mean = (xs: Prediction[]) => xs.reduce((a, p) => a + p.probability, 0) / xs.length;
  const statuses = s.statuses(guild, e.year);
  const count = (x: Status) => [...statuses.values()].filter((r) => r.status === x).length;
  const settled = count('yes') + count('no') + count('ambiguous') + count('void');
  const part = s.participation(guild, e.year);
  const cats = e.categories
    .map((c) => ({ ...c, n: ps.filter((p) => p.category === c.key).length }))
    .sort((a, b) => b.n - a.n);
  const embed = new EmbedBuilder()
    .setColor(CYAN)
    .setTitle(`${e.title}: statistics`)
    .setDescription(
      `**${ps.length}** predictions · **${settled}** settled · **${count('under_review')}** under review · **${ps.length - settled - count('under_review')}** pending`,
    )
    .setFooter({ text: foot(e) });
  for (const f of e.founders) {
    const own = ps.filter((p) => founderKey(p) === f.key);
    field(
      embed,
      f.name,
      `${own.length} predictions\nMean probability ${pct(mean(own))}\n${own.filter((p) => p.probability > 0.5).length} above 50%`,
      true,
    );
  }
  field(
    embed,
    'Community',
    `${part.members} member${part.members === 1 ? '' : 's'}\n${part.forecasts} forecasts`,
    true,
  );
  const bands = Array.from(
    { length: 5 },
    (_, k) => ps.filter((p) => Math.min(4, Math.floor(p.probability * 5)) === k).length,
  );
  const top = Math.max(...bands);
  field(
    embed,
    'Founder probabilities',
    '```\n' +
      bands
        .map(
          (n, k) =>
            `${String(k * 20).padStart(2)}–${String(k * 20 + 20).padEnd(3)}% ${'█'.repeat(Math.round((n / top) * 18)).padEnd(18)} ${n}`,
        )
        .join('\n') +
      '\n```',
  );
  field(embed, 'Categories', cats.map((c) => `${c.name} **${c.n}**`).join(' · '));
  return {
    embeds: [embed],
    components: [
      row(
        button(`ep:annual:start:${e.year}`, 'Make your predictions', ButtonStyle.Primary),
        link(siteUrl(e), 'Charts on the web'),
      ),
    ],
  };
}

const line = (name: string, r: Score) =>
  r.n
    ? `**${name}** · Brier ${r.brier!.toFixed(3)} · ${pct(r.accuracy)} on the right side of 50% · ${r.n} scored`
    : `**${name}** · nothing scored yet`;

export function resultsView(s: AnnualStore, e: Edition, guild: string): View {
  const recent = [...s.statuses(guild, e.year).values()]
    .filter((r) => !['pending', 'under_review'].includes(r.status))
    .sort((a, b) => b.id - a.id);
  const embed = new EmbedBuilder()
    .setColor(CYAN)
    .setTitle(`${e.title}: results`)
    .setDescription(
      recent.length
        ? recent
            .slice(0, 10)
            .map((r) => {
              const p = e.byId.get(r.prediction_id);
              return p
                ? `**${STATUS_LABEL[r.status]}** · [${p.title}](${siteUrl(e, p.id)}) · ${p.author} ${pct(p.probability)}`
                : '';
            })
            .filter(Boolean)
            .join('\n')
        : 'No outcomes have been verified yet. Each one is recorded here with its source as it is confirmed.',
    )
    .setFooter({ text: 'Brier score: 0 is perfect, 0.25 is always saying 50%. Lower is better.' });
  const rows = e.founders.map((f) => ({ f, rows: s.founderRows(guild, e, f.key) }));
  field(
    embed,
    'Founders so far',
    rows.map((r) => `${line(r.f.name, score(r.rows))} of ${r.f.count}`).join('\n'),
  );
  const all = rows.flatMap((r) => r.rows);
  if (all.length >= 10)
    field(
      embed,
      'Calibration',
      calibration(all)
        .filter((b) => b.n)
        .map(
          (b) =>
            `${b.band * 10}–${b.band * 10 + 10}%: said ${pct(b.predicted)}, happened ${pct(b.observed)} (${b.n})`,
        )
        .join('\n'),
    );
  field(
    embed,
    'Reading this fairly',
    'The founders made different numbers of forecasts on different questions, so their scores are not a head-to-head contest.',
  );
  return { embeds: [embed], components: [row(link(siteUrl(e), 'Full results on the web'))] };
}

export function leaderboardView(s: AnnualStore, e: Edition, guild: string, user: string): View {
  const board = s.leaderboard(guild, e);
  const me = board.findIndex((r) => r.user === user);
  const embed = new EmbedBuilder()
    .setColor(CYAN)
    .setTitle(`${e.title}: leaderboard`)
    .setDescription(
      board.length
        ? board
            .slice(0, 15)
            .map(
              (r, k) =>
                `**${k + 1}.** ${r.user ? (s.isAnonymous(guild, r.user) ? 'Anonymous member' : `<@${r.user}>`) : `**${r.name}** (founder)`} · ${r.brier!.toFixed(3)} · ${r.n} scored`,
            )
            .join('\n')
        : `Rankings start once someone has ${MIN_RANKED} scored forecasts. Submit yours now so they count.`,
    )
    .setFooter({ text: `Average Brier score, lower is better · minimum ${MIN_RANKED} scored` });
  if (me >= 15) field(embed, 'You', `#${me + 1} · ${board[me]!.brier!.toFixed(3)} · ${board[me]!.n} scored`);
  field(
    embed,
    'What counts',
    'Your last forecast before the event happened. People answer different questions, so use `/forecast compare` for a like-for-like score.',
  );
  return {
    embeds: [embed],
    components: [row(button(`ep:annual:start:${e.year}`, 'Make your predictions', ButtonStyle.Primary))],
  };
}

export function compareView(s: AnnualStore, e: Edition, guild: string, user: string): View {
  const mine = s.answered(guild, e.year, user);
  const diffs = [...mine]
    .map(([id, v]) => ({ p: e.byId.get(id)!, v }))
    .filter((r) => r.p)
    .sort((a, b) => Math.abs(b.v - b.p.probability) - Math.abs(a.v - a.p.probability));
  const embed = new EmbedBuilder()
    .setColor(CYAN)
    .setTitle('You and the founders')
    .setDescription(
      diffs.length
        ? `You have forecast **${diffs.length}** of ${e.predictions.length}. Your biggest disagreements:\n\n${diffs
            .slice(0, 8)
            .map(
              (r) =>
                `[${r.p.title}](${siteUrl(e, r.p.id)})\n-# you **${pct(r.v)}** · ${r.p.author} **${pct(r.p.probability)}**`,
            )
            .join('\n')}`
        : 'You have not submitted any forecasts yet.',
    )
    .setFooter({ text: foot(e) });
  for (const f of e.founders) {
    const m = s.matched(guild, e, user, f.key);
    if (m.member.n)
      field(
        embed,
        `Same questions as ${f.name}`,
        `You ${m.member.brier!.toFixed(3)} · ${f.name} ${m.founder.brier!.toFixed(3)} · ${m.member.n} scored`,
        true,
      );
  }
  for (const c of e.comparisons.slice(0, 3)) field(embed, `Founders ${c.kind}: ${c.theme}`, c.note);
  return {
    embeds: [embed],
    components: [
      row(
        button(`ep:annual:start:${e.year}`, 'Keep forecasting', ButtonStyle.Primary),
        link(siteUrl(e), 'Explore on the web'),
      ),
    ],
  };
}
