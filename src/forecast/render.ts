/** EPOCH Forecasts and Observatory rendering. Never mentions anyone; all user/external text escaped. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type APIActionRowComponent,
  type APIComponentInMessageActionRow,
  type APIEmbed,
} from 'discord.js';
import { CID } from '../components/ids.js';
import { BRAND, EPOCH_FOOTER } from '../community/socialRender.js';
import { label } from '../research/editorial.js';
import type { MilestoneRow, TrackerRow } from '../research/trackers.js';
import { absTime, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import { MIN_RESOLVED_FOR_RANK, UNINFORMED_BRIER } from './scoring.js';
import type { Aggregate, LeaderRow, Question } from './service.js';

type Rows = APIActionRowComponent<APIComponentInMessageActionRow>[];
export interface View {
  embeds: APIEmbed[];
  components: Rows;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;
const esc = (s: string, n: number) => truncate(sanitizeInline(s).replace(/\s+/g, ' ').trim(), n);

// ── Forecast question card ──────────────────────────────────────────────────

const STATUS: Record<Question['status'], string> = {
  open: 'Open for predictions',
  closed: 'Closed — awaiting resolution',
  resolved: 'Resolved',
  annulled: 'Annulled (not scored)',
};

export function questionCard(
  q: Question,
  agg: Aggregate,
  tracker: { name: string } | null,
  top: Array<{ user_id: string; brier: number; final_p: number }> = [],
): View {
  const e = new EmbedBuilder()
    .setColor(
      q.status === 'resolved' ? BRAND.champagne : q.status === 'annulled' ? 0x6b6b6b : BRAND.highlight,
    )
    .setAuthor({ name: `EPOCH FORECAST #${q.id}${tracker ? ` · ${tracker.name}` : ''}` })
    .setTitle(esc(q.title, 256))
    .setDescription(`**Resolves YES if:** ${esc(q.criteria, 1500)}`)
    .addFields(
      {
        name: 'Community forecast',
        value:
          agg.median === null
            ? 'No predictions yet — be the first.'
            : `**${pct(agg.median)}** YES (median of ${agg.forecasters} forecaster${agg.forecasters === 1 ? '' : 's'})`,
        inline: true,
      },
      {
        name: q.status === 'open' ? 'Closes' : 'Closed',
        value: `${absTime(q.close_at).replace(':f>', ':D>')} (${relTime(q.close_at)})`,
        inline: true,
      },
      { name: 'Status', value: STATUS[q.status], inline: true },
    )
    .setFooter({ text: `${EPOCH_FOOTER} · Brier-scored, reputation only — no money involved` });
  if (q.criteria_source)
    e.addFields({ name: 'Resolution reference', value: truncate(q.criteria_source, 512) });
  if (q.status === 'resolved') {
    e.addFields({
      name: `Outcome: ${q.outcome ? 'YES' : 'NO'}`,
      value: truncate(
        [
          q.resolution_source ? `Source: ${q.resolution_source}` : null,
          q.resolution_note ? esc(q.resolution_note, 300) : null,
          top.length
            ? `Best forecasts: ${top
                .slice(0, 3)
                .map((t) => `<@${t.user_id}> ${t.brier.toFixed(3)}`)
                .join(' · ')}`
            : null,
        ]
          .filter(Boolean)
          .join('\n') || '—',
        1024,
      ),
    });
  }
  if (q.status === 'annulled' && q.resolution_note)
    e.addFields({ name: 'Why', value: esc(q.resolution_note, 1024) });
  const components: Rows =
    q.status === 'open'
      ? [
          new ActionRowBuilder<ButtonBuilder>()
            .addComponents(
              new ButtonBuilder()
                .setCustomId(CID.predictOpen(q.id))
                .setLabel('Make a prediction')
                .setStyle(ButtonStyle.Primary),
              new ButtonBuilder()
                .setCustomId(CID.predictMine(q.id))
                .setLabel('My forecast')
                .setStyle(ButtonStyle.Secondary),
              new ButtonBuilder()
                .setCustomId(CID.forecastFollow(q.id))
                .setLabel('Follow')
                .setStyle(ButtonStyle.Secondary),
              new ButtonBuilder()
                .setCustomId(CID.forecastEvidence(q.id))
                .setLabel('Add evidence')
                .setStyle(ButtonStyle.Secondary),
            )
            .toJSON(),
        ]
      : q.status === 'resolved'
        ? [
            new ActionRowBuilder<ButtonBuilder>()
              .addComponents(
                new ButtonBuilder()
                  .setCustomId(CID.forecastPostmortem(q.id))
                  .setLabel('Postmortem')
                  .setStyle(ButtonStyle.Secondary),
              )
              .toJSON(),
          ]
        : [];
  return { embeds: [e.toJSON()], components };
}

export function leaderboardView(rows: LeaderRow[], total: { questions: number; forecasters: number }): View {
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setTitle('◈ EPOCH FORECASTS · LEADERBOARD')
    .setDescription(
      rows.length
        ? rows
            .map(
              (r, i) =>
                `**${i + 1}.** <@${r.user_id}> — Brier **${r.mean.toFixed(3)}** · skill ${r.skill >= 0 ? '+' : ''}${r.skill.toFixed(3)} · ${r.resolved} resolved`,
            )
            .join('\n')
        : `No one is ranked yet: members need at least ${MIN_RESOLVED_FOR_RANK} resolved questions.`,
    )
    .addFields({
      name: 'How scoring works',
      value: `Each forecast is scored with the **Brier score** (0 = perfect, ${UNINFORMED_BRIER} = always saying 50%), averaged over the time the question was open — before your first prediction you count as 50%, so early, well-calibrated forecasts score best. **Skill** = ${UNINFORMED_BRIER} − your average (positive beats a coin flip).`,
    })
    .setFooter({
      text: `${EPOCH_FOOTER} · ${total.questions} resolved questions · ${total.forecasters} forecasters`,
    });
  return { embeds: [e.toJSON()], components: [] };
}

// ── Observatory ─────────────────────────────────────────────────────────────

export interface TrackerSummary {
  tracker: TrackerRow;
  milestones: number;
  mix: Record<MilestoneRow['kind'], number>;
  openForecasts: number;
}

const MIX_ICON: Record<MilestoneRow['kind'], string> = {
  milestone: '◆',
  supporting: '+',
  contradicting: '±',
  setback: '−',
};
const mixText = (m: TrackerSummary['mix']) =>
  (['milestone', 'supporting', 'contradicting', 'setback'] as const)
    .filter((k) => m[k])
    .map((k) => `${MIX_ICON[k]}${m[k]} ${k}`)
    .join(' · ') || 'no evidence recorded yet';

export function trackerSelect(trackers: TrackerRow[], selected?: string): Rows {
  return [
    new ActionRowBuilder<StringSelectMenuBuilder>()
      .addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(CID.observatoryView)
          .setPlaceholder('Open a technology…')
          .addOptions(
            trackers.slice(0, 25).map((t) => ({
              label: truncate(t.name, 100),
              value: t.slug,
              default: t.slug === selected,
            })),
          ),
      )
      .toJSON(),
  ];
}

export function observatoryOverview(
  items: TrackerSummary[],
  totals: { items: number; forecasts: number },
): View {
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setTitle('◈ EPOCH OBSERVATORY')
    .setDescription(
      [
        'Humanity’s technological progress, tracked from sourced research by the EPOCH Intelligence Network. Status comes only from recorded, cited developments — never invented completion percentages.',
        `**${totals.items.toLocaleString('en-US')}** research items indexed · **${totals.forecasts}** open forecasts`,
      ].join('\n\n'),
    )
    .setFooter({ text: `${EPOCH_FOOTER} · ◆ milestone  + supporting  ± contradicting  − setback` });
  for (const s of items.slice(0, 25)) {
    const t = s.tracker;
    e.addFields({
      name: truncate(t.name, 256),
      value: truncate(
        `${s.milestones ? `${mixText(s.mix)}${t.last_update ? ` · latest ${relTime(t.last_update)}` : ''}` : '*Awaiting first documented development*'}${s.openForecasts ? ` · 🔮 ${s.openForecasts} forecast${s.openForecasts === 1 ? '' : 's'}` : ''}`,
        1024,
      ),
      inline: false,
    });
  }
  return { embeds: [e.toJSON()], components: trackerSelect(items.map((i) => i.tracker)) };
}

export function technologyView(
  t: TrackerRow,
  milestones: MilestoneRow[],
  mix: TrackerSummary['mix'],
  limitations: string[],
  forecasts: Array<{ q: Question; agg: Aggregate }>,
  all: TrackerRow[],
  tz: string,
): View {
  const date = (ms: number) =>
    new Date(ms).toLocaleDateString('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setAuthor({ name: 'EPOCH OBSERVATORY' })
    .setTitle(truncate(t.name.toUpperCase(), 256))
    .setDescription(esc(t.status, 1200))
    .addFields(
      { name: 'Evidence', value: mixText(mix), inline: true },
      { name: 'Last verified', value: t.last_verified ? relTime(t.last_verified) : 'never', inline: true },
      { name: 'Record', value: `version ${t.version}`, inline: true },
      {
        name: 'Recent developments',
        value: truncate(
          milestones
            .slice(0, 6)
            .map(
              (m) =>
                `${MIX_ICON[m.kind]} ${date(m.occurred_at)} — ${m.url ? `[${esc(m.headline, 110)}](${m.url})` : esc(m.headline, 110)} · ${label(m.evidence)}`,
            )
            .join('\n') || 'None yet — EPOCH records developments as it publishes qualifying research.',
          1024,
        ),
      },
    )
    .setFooter({ text: `${EPOCH_FOOTER} · no completion percentages for open-ended goals` });
  if (limitations.length)
    e.addFields({
      name: 'How progress can (not) be measured',
      value: truncate(limitations.map((l) => `• ${l}`).join('\n'), 1024),
    });
  e.addFields({
    name: 'Community forecasts',
    value: truncate(
      forecasts.length
        ? forecasts
            .slice(0, 5)
            .map(
              ({ q, agg }) =>
                `🔮 **#${q.id}** ${esc(q.title, 120)} — ${agg.median === null ? 'no predictions yet' : `**${pct(agg.median)}** (${agg.forecasters})`} · closes ${relTime(q.close_at)}`,
            )
            .join('\n')
        : 'No open forecasts on this technology yet. Staff can add one with `/predict create`.',
      1024,
    ),
  });
  return { embeds: [e.toJSON()], components: trackerSelect(all, t.slug) };
}

export function timelineView(
  t: TrackerRow,
  milestones: MilestoneRow[],
  versions: Array<{ version: number; change: string; created_at: number }>,
  tz: string,
): View {
  const date = (ms: number) =>
    new Date(ms).toLocaleDateString('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  const chronological = [...milestones].sort((a, b) => a.occurred_at - b.occurred_at);
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setAuthor({ name: 'EPOCH OBSERVATORY · TIMELINE' })
    .setTitle(truncate(t.name.toUpperCase(), 256))
    .setDescription(
      truncate(
        chronological
          .slice(-15)
          .map(
            (m) =>
              `\`${date(m.occurred_at)}\` ${MIX_ICON[m.kind]} ${m.url ? `[${esc(m.headline, 120)}](${m.url})` : esc(m.headline, 120)} · ${label(m.evidence)}`,
          )
          .join('\n') || 'No documented developments yet.',
        4000,
      ),
    )
    .setFooter({ text: `${EPOCH_FOOTER} · ◆ milestone  + supporting  ± contradicting  − setback` });
  const corrections = versions.filter((v) => v.change.startsWith('correction'));
  if (corrections.length)
    e.addFields({
      name: 'Corrections',
      value: truncate(
        corrections.map((v) => `v${v.version} ${date(v.created_at)} — ${esc(v.change, 160)}`).join('\n'),
        1024,
      ),
    });
  return { embeds: [e.toJSON()], components: [] };
}
