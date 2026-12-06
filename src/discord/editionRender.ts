/**
 * Rendering of EPOCH editions as native Discord embeds (packed into messages within Discord's limits)
 * plus a Markdown export. Custom emojis appear only in descriptions/field values; mentions are never
 * parsed. The header message is concise; deeper sections go to a thread for weekly+ editions.
 */
import { EmbedBuilder, type APIEmbed } from 'discord.js';
import { emoji, type Concept } from '../emojis/semantic.js';
import { label } from '../research/editorial.js';
import { fmtDate, isoWeek, type Edition, type Story } from '../research/editions.js';
import type { TopicFamily } from '../research/topics.js';
import { sanitizeInline, truncate } from '../services/embeds.js';

const SLATE = 0x3b5b8c;
const SECTION = 0x55657a;
const FOOTER = 'EPOCH Intelligence Network · Observe. Analyze. Inform. Advance.';

const FAMILY_CONCEPT: Record<TopicFamily, Concept> = {
  si: 'synthetic_intelligence',
  robotics: 'robotics',
  longevity: 'longevity',
  biotech: 'dna',
  neuro: 'bci',
  digital: 'consciousness',
  space: 'space_exploration',
  quantum: 'quantum',
  energy: 'emerging_technology',
  philosophy: 'philosophy',
  economics: 'economics',
  emerging: 'science',
};

const clean = (s: string) => sanitizeInline(s).replace(/\s+/g, ' ').trim();

function sourcesLine(s: Story): string {
  const parts = [`[${truncate(clean(s.source), 50)}](${s.url})`];
  if (s.identifiers.doi) parts.push(`[DOI](https://doi.org/${s.identifiers.doi})`);
  if (s.identifiers.nct)
    parts.push(`[${s.identifiers.nct}](https://clinicaltrials.gov/study/${s.identifiers.nct})`);
  if (s.identifiers.arxiv)
    parts.push(`[arXiv:${s.identifiers.arxiv}](https://arxiv.org/abs/${s.identifiers.arxiv})`);
  if (s.identifiers.pmid)
    parts.push(`[PMID ${s.identifiers.pmid}](https://pubmed.ncbi.nlm.nih.gov/${s.identifiers.pmid}/)`);
  return parts.join(' · ');
}

const evidenceLine = (s: Story) =>
  `${label(s.sourceClass)} · ${label(s.verification)} · ${label(s.maturity)}`;

/** One story block: emoji, factual headline, description, why it matters, evidence, score, source. */
function storyBlock(s: Story, guildId: string, max = 700, withLimits = false): string {
  const lines = [
    `${emoji.prefix(FAMILY_CONCEPT[s.family], guildId)}**${truncate(clean(s.title), 180)}**`,
    truncate(clean(s.summary), 320),
  ];
  if (s.why) lines.push(`*Why it matters:* ${truncate(clean(s.why), 220)}`);
  if (withLimits && s.limitations[0]) lines.push(`*Limitations:* ${truncate(clean(s.limitations[0]), 200)}`);
  lines.push(`-# ${evidenceLine(s)} · priority ${s.score}/100`);
  lines.push(sourcesLine(s));
  return truncate(lines.join('\n'), max);
}

/** Join blocks into ≤ maxLen chunks at block boundaries (never mid-story, never mid-link). */
function chunk(blocks: string[], maxLen = 3900): string[] {
  const out: string[] = [];
  let cur = '';
  for (const b of blocks) {
    if (cur && cur.length + b.length + 2 > maxLen) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n\n${b}` : b;
  }
  if (cur) out.push(cur);
  return out;
}

function section(title: string, body: string[], color = SECTION): EmbedBuilder[] {
  return chunk(body).map((d, i) =>
    new EmbedBuilder()
      .setColor(color)
      .setTitle(i ? `${title} (continued)` : title)
      .setDescription(d),
  );
}

function windowText(e: Edition): string {
  if (e.kind === 'monthly')
    return new Intl.DateTimeFormat('en-GB', { timeZone: e.tz, month: 'long', year: 'numeric' }).format(
      new Date(e.periodStart),
    );
  if (e.kind === 'annual')
    return new Intl.DateTimeFormat('en-GB', { timeZone: e.tz, year: 'numeric' }).format(
      new Date(e.periodStart),
    );
  const opts: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  };
  return `${fmtDate(e.periodStart, e.tz, opts)} → ${fmtDate(e.periodEnd, e.tz, opts)} (${e.tz.split('/').pop()?.replace('_', ' ')} time)`;
}

function subtitle(e: Edition): string {
  const ed = `Edition ${e.edition}`;
  if (e.kind === 'daily') return `${ed} · ${fmtDate(e.periodEnd, e.tz)}`;
  if (e.kind === 'weekly') return `Week ${isoWeek(e.periodEnd, e.tz)} · ${ed}`;
  return `${ed} · ${windowText(e)}`;
}

function coverageNote(e: Edition): string {
  const f = e.stats.sourcesFailing;
  return f.length
    ? `${f.length} of ${e.stats.sourcesEnabled} sources were unavailable (${truncate(f.join(', '), 300)}). Gaps in collection are not gaps in progress.`
    : `All ${e.stats.sourcesEnabled} enabled sources were collected.`;
}

export interface RenderedEdition {
  /** Messages to post, in order; the first is the channel header, the rest may go to a thread. */
  messages: APIEmbed[][];
  markdown: string;
  threadName: string | null;
}

export function renderEdition(e: Edition, guildId: string): RenderedEdition {
  const head = new EmbedBuilder()
    .setColor(SLATE)
    .setAuthor({ name: truncate(subtitle(e), 256) })
    .setTitle(e.title)
    .setFooter({ text: FOOTER });
  const overviewLabel =
    e.kind === 'daily'
      ? 'Executive overview'
      : e.kind === 'weekly'
        ? 'Executive assessment'
        : 'Executive summary';
  const method =
    e.overviewMethod === 'extractive'
      ? '\n-# Extractive summary of the records — model synthesis was unavailable.'
      : '';
  const headParts = [
    `${emoji.prefix('briefing', guildId)}**${overviewLabel}**\n${truncate(clean(e.overview), 1500)}${method}`,
  ];
  const definingLabel =
    e.kind === 'daily'
      ? 'Top development'
      : e.kind === 'weekly'
        ? 'Defining development of the week'
        : e.kind === 'monthly'
          ? 'Defining development of the month'
          : 'The year’s defining achievement';
  if (e.top) headParts.push(`**${definingLabel}**\n${storyBlock(e.top, guildId, 1600, true)}`);
  head.setDescription(truncate(headParts.join('\n\n'), 4000));
  const embeds: EmbedBuilder[] = [head];

  if (e.kind === 'daily') {
    if (e.stories.length)
      embeds.push(
        ...section(
          "TODAY'S DEVELOPMENTS",
          e.stories.map((s) => storyBlock(s, guildId)),
        ),
      );
  } else {
    for (const sec of e.sectors) {
      const stories = sec.stories.filter((s) => s.itemId !== e.top?.itemId);
      if (!stories.length) continue;
      embeds.push(
        ...section(
          `${sec.label.toUpperCase()}`,
          stories.map((s) => storyBlock(s, guildId, 900, true)),
        ),
      );
    }
    if (e.setbacks.length || e.corrections.length)
      embeds.push(
        ...section('IMPORTANT SETBACKS & CORRECTIONS', [
          ...e.setbacks.map(
            (s) =>
              `${emoji.prefix('warning', guildId)}**${truncate(clean(s.title), 180)}**\n${truncate(clean(s.summary), 260)}\n${sourcesLine(s)}`,
          ),
          ...e.corrections.map(
            (c) =>
              `${emoji.prefix('correction', guildId)}**${c.kind.toUpperCase()}:** ${truncate(clean(c.title), 160)}\n${truncate(clean(c.note), 200)}`,
          ),
        ]),
      );
    if (e.crossDisciplinary.length)
      embeds.push(
        ...section(
          'CROSS-DISCIPLINARY ANALYSIS',
          e.crossDisciplinary.map(
            (c) =>
              `${c.documented ? '**Documented:**' : '**Analytical hypothesis:**'} ${truncate(clean(c.text), 380)}`,
          ),
        ),
      );
  }
  if (e.emerging.length)
    embeds.push(
      ...section(
        'EMERGING SIGNALS',
        e.emerging.map(
          (s) =>
            `**${truncate(clean(s.title), 180)}**\n${truncate(clean(s.summary), 240)}\n-# Status: ${label(s.verification)} (${label(s.sourceClass).toLowerCase()}) — not yet established. ${sourcesLine(s)}`,
        ),
      ),
    );
  if (e.outlook.length)
    embeds.push(
      ...section(
        'OUTLOOK FOR THE COMING YEAR',
        e.outlook.map((o) => `**Forecast (${o.confidence} confidence):** ${truncate(clean(o.text), 280)}`),
      ),
    );
  if (e.radar)
    embeds.push(
      ...section(
        'EPOCH RADAR',
        e.radar.length
          ? e.radar.map(
              (r) =>
                `**RADAR-${r.id} · ${clean(r.identifier)}** — ${clean(r.lab)}\n${clean(r.category)} · ${clean(r.status)}`,
            )
          : ['No approved Radar discoveries were published during this period.'],
      ),
    );
  const watchTitle = e.kind === 'weekly' ? "NEXT WEEK'S WATCHLIST" : 'WHAT TO WATCH';
  if (e.watch.length)
    embeds.push(
      ...section(
        watchTitle,
        e.watch.map(
          (w) =>
            `**${w.status === 'scheduled' ? 'Scheduled' : 'Tentative'} · ${fmtDate(w.date, e.tz)}** — [${truncate(clean(w.title), 160)}](${w.url})`,
        ),
      ),
    );
  if (e.kind === 'monthly' || e.kind === 'annual') {
    const s = e.stats;
    embeds.push(
      new EmbedBuilder()
        .setColor(SECTION)
        .setTitle('EPOCH COVERAGE STATISTICS')
        .setDescription(
          [
            `Unique research events: **${s.uniqueEvents}**`,
            `Developments published: **${s.published}**`,
            `Peer-reviewed publications covered: **${s.peerReviewed}**`,
            `Clinical trials covered: **${s.clinicalTrials}**`,
            `Regulatory decisions covered: **${s.regulatory}**`,
            `Corrections and retractions: **${s.corrections}**`,
            `Coverage: ${coverageNote(e)}`,
            '-# These are EPOCH coverage statistics, not measurements of global scientific progress.',
          ].join('\n'),
        ),
    );
  }
  if (e.kind !== 'daily') {
    const appendix = [e.top, ...e.stories]
      .filter((x): x is Story => !!x)
      .map((s) => `• ${truncate(clean(s.title), 120)} — ${sourcesLine(s)}`);
    if (appendix.length) embeds.push(...section('SOURCE APPENDIX', appendix));
  }
  // Edition metadata (always last).
  embeds.push(
    new EmbedBuilder()
      .setColor(SECTION)
      .setTitle('EDITION METADATA')
      .setDescription(
        [
          `Reporting window: ${windowText(e)}`,
          `Items analysed: ${e.stats.itemsConsidered} · unique events: ${e.stats.uniqueEvents}`,
          coverageNote(e),
          'Scores are editorial priorities (impact, evidence, novelty, relevance, maturity), not measures of scientific certainty. Nothing here is medical or financial advice.',
        ].join('\n'),
      )
      .setFooter({ text: FOOTER }),
  );

  // Pack into messages: ≤ 10 embeds and ≤ 6000 characters each.
  const json = embeds.map((x) => x.toJSON());
  const size = (x: APIEmbed) =>
    (x.title?.length ?? 0) +
    (x.description?.length ?? 0) +
    (x.footer?.text.length ?? 0) +
    (x.author?.name.length ?? 0);
  const messages: APIEmbed[][] = [];
  let cur: APIEmbed[] = [];
  let total = 0;
  for (const x of json) {
    const n = size(x);
    // The header always stands alone in the channel for weekly+ editions (deeper analysis goes to a thread).
    const newMsg =
      cur.length >= 10 ||
      total + n > 5900 ||
      (e.kind !== 'daily' && messages.length === 0 && cur.length === 1);
    if (cur.length && newMsg) {
      messages.push(cur);
      cur = [];
      total = 0;
    }
    cur.push(x);
    total += n;
  }
  if (cur.length) messages.push(cur);
  return {
    messages,
    markdown: editionMarkdown(e),
    threadName: e.kind === 'daily' ? null : truncate(`${e.title} — ${subtitle(e)}`, 100),
  };
}

/** Full Markdown export (attached to monthly and annual editions). */
export function editionMarkdown(e: Edition): string {
  const out: string[] = [`# ${e.title}`, `_${subtitle(e)} · reporting window ${windowText(e)}_`, ''];
  out.push(
    `## ${e.kind === 'daily' ? 'Executive overview' : 'Executive summary'}`,
    e.overview,
    e.overviewMethod === 'extractive' ? '_Extractive summary — model synthesis unavailable._' : '',
    '',
  );
  const block = (s: Story) =>
    [
      `### ${s.title}`,
      s.summary,
      s.why ? `**Why it matters:** ${s.why}` : '',
      s.limitations.length ? `**Limitations:** ${s.limitations.join(' ')}` : '',
      `**Evidence:** ${evidenceLine(s)} · priority ${s.score}/100`,
      `**Source:** ${s.url}${s.identifiers.doi ? ` · DOI ${s.identifiers.doi}` : ''}${s.identifiers.nct ? ` · ${s.identifiers.nct}` : ''}`,
      '',
    ]
      .filter((x) => x !== '')
      .join('\n\n');
  if (e.top) out.push('## Defining development', block(e.top));
  for (const sec of e.sectors) {
    out.push(`## ${sec.label}`);
    for (const s of sec.stories) out.push(block(s));
  }
  if (e.setbacks.length) out.push('## Important setbacks', ...e.setbacks.map(block));
  if (e.radar)
    out.push(
      '## EPOCH Radar',
      ...(e.radar.length
        ? e.radar.map((r) => `- RADAR-${r.id} · ${r.identifier} · ${r.lab} — ${r.category} · ${r.status}`)
        : ['No approved Radar discoveries were published during this period.']),
    );
  if (e.corrections.length)
    out.push('## Corrections', ...e.corrections.map((c) => `- **${c.kind}:** ${c.title} — ${c.note}`));
  if (e.crossDisciplinary.length)
    out.push(
      '## Cross-disciplinary analysis',
      ...e.crossDisciplinary.map(
        (c) => `- ${c.documented ? 'Documented' : 'Analytical hypothesis'}: ${c.text}`,
      ),
    );
  if (e.outlook.length)
    out.push('## Outlook', ...e.outlook.map((o) => `- Forecast (${o.confidence} confidence): ${o.text}`));
  if (e.watch.length)
    out.push(
      '## What to watch',
      ...e.watch.map(
        (w) => `- ${w.status} ${new Date(w.date).toISOString().slice(0, 10)}: ${w.title} — ${w.url}`,
      ),
    );
  const s = e.stats;
  out.push(
    '## EPOCH coverage statistics',
    `- Items analysed: ${s.itemsConsidered}; unique events: ${s.uniqueEvents}; published: ${s.published}`,
    `- Peer-reviewed: ${s.peerReviewed}; clinical trials: ${s.clinicalTrials}; regulatory: ${s.regulatory}; corrections: ${s.corrections}`,
    `- ${coverageNote(e)}`,
    '',
    '_Coverage statistics describe what EPOCH observed, not global scientific progress._',
  );
  return out.join('\n');
}
