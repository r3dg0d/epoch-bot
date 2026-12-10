import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  StringSelectMenuBuilder,
  type RepliableInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { freshActor, ok, reply, replyError } from '../commands/util.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { atLeast } from '../security/authz.js';
import { absTime, field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import { forecastXLeads } from './xChecks.js';
import type { ForecastEvidence } from './community.js';
import { evidenceLine, sourceAddress } from './communityViews.js';

const PAGE_SIZE = 10;

export function resolutionInboxView(ctx: AppContext, guildId: string, page: number) {
  const rows = ctx.forecastCommunity.resolutionInbox(guildId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE);
  const visible = rows.slice(0, PAGE_SIZE);
  const embed = ok(
    ctx,
    'Forecast resolution inbox',
    visible
      .map((q) => {
        const newer = q.newer_evidence;
        return `**#${q.id} · ${truncate(sanitizeInline(q.title), 120)}**\n${q.status === 'closed' ? `Closed ${relTime(q.close_at)} · ${newer} evidence link${newer === 1 ? '' : 's'} since closing` : `Closes ${relTime(q.close_at)}`}${q.x_leads ? ` · ${q.x_leads} X lead${q.x_leads === 1 ? '' : 's'}` : ''}`;
      })
      .join('\n\n') ||
      (page === 1 ? 'No closed forecasts or open forecasts with X leads.' : 'No forecasts on this page.'),
  );
  embed.setFooter({
    text:
      rows.length > PAGE_SIZE
        ? `Page ${page} · /predict inbox page:${page + 1}`
        : `Page ${page} · oldest first`,
  });
  const components = visible.length
    ? [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(CID.forecastInbox)
            .setPlaceholder('Open a question for review')
            .addOptions(
              visible.map((q) => ({
                value: String(q.id),
                label: truncate(`#${q.id} · ${sanitizeInline(q.title).replace(/\s+/g, ' ')}`, 100),
              })),
            ),
        ),
      ]
    : [];
  return { embed, components };
}

export function reviewResolution(ctx: AppContext, i: RepliableInteraction<'cached'>, id: number, page = 1) {
  const q = ctx.forecasts.get(id);
  if (!q || q.guild_id !== i.guildId) return replyError(ctx, i, 'Unknown forecast question.');
  if (q.status !== 'closed' && q.status !== 'open')
    return replyError(ctx, i, 'This forecast is no longer awaiting resolution.');

  const embed = ok(ctx, `Resolve forecast #${q.id}`, sanitizeInline(q.title));
  field(embed, 'Original resolution criteria', sanitizeInline(q.criteria));
  field(
    embed,
    'Designated source',
    q.criteria_source
      ? sourceAddress(q.criteria_source)
      : 'No separate reference was recorded. Check the original criteria.',
  );
  field(embed, q.status === 'closed' ? 'Closed' : 'Closes', absTime(q.close_at), true);

  const addEvidence = (title: string, item: ForecastEvidence) =>
    field(
      embed,
      title,
      `${evidenceLine(item)}\n${sourceAddress(item.url)}\n${truncate(sanitizeInline(item.rationale), 220)}`,
    );
  const recent = ctx.forecastCommunity.evidence(i.guildId, id, 3, 'after-close', (page - 1) * 2);
  const earlier = page === 1 ? ctx.forecastCommunity.evidence(i.guildId, id, 2, 'before-close') : [];
  if (recent.length) for (const item of recent.slice(0, 2)) addEvidence('Evidence since closing', item);
  else if (q.status === 'closed')
    field(embed, 'Evidence since closing', page === 1 ? 'None linked yet.' : 'No evidence on this page.');
  for (const item of earlier) addEvidence('Recent evidence before closing', item);

  if (page === 1) {
    for (const lead of forecastXLeads(ctx.db, i.guildId, q.id)) {
      field(
        embed,
        lead.designated ? 'X post from the designated source' : 'Possible evidence from X',
        `[@${lead.handle} · ${new Date(lead.published_at).toISOString().slice(0, 10)}](<${lead.url}>)\n${truncate(sanitizeInline(lead.excerpt), 200)}`,
      );
    }
  }

  const target = q.thread_id ?? (q.channel_id && q.message_id ? `${q.channel_id}/${q.message_id}` : null);
  if (target)
    field(
      embed,
      'Discussion',
      `[Open forecast discussion](https://discord.com/channels/${i.guildId}/${target})`,
    );
  const next = recent.length > 2 ? ` · More evidence: /predict inbox question:${q.id} page:${page + 1}` : '';
  embed.setFooter({
    text: `Record the ruling with /predict resolve question:${q.id} or use /predict annul.${next}`,
  });
  const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CID.forecastEvidence(q.id))
      .setLabel('Add evidence')
      .setStyle(ButtonStyle.Secondary),
  );
  return reply(i, embed, { components: [controls] });
}

export function showResolutionInbox(ctx: AppContext, i: RepliableInteraction<'cached'>, page: number) {
  const { embed, components } = resolutionInboxView(ctx, i.guildId, page);
  return i.reply({
    embeds: [embed],
    components,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function selectResolutionQuestion(ctx: AppContext, i: StringSelectMenuInteraction<'cached'>) {
  if (!atLeast((await freshActor(ctx, i)).level, 'moderator'))
    return replyError(ctx, i, 'Only moderators can open the resolution inbox.');
  const selected = i.values[0] ?? '';
  if (!/^\d{1,12}$/.test(selected)) return replyError(ctx, i, 'Unknown forecast question.');
  return reviewResolution(ctx, i, Number(selected));
}
