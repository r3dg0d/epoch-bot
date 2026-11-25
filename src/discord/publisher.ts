import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type MessageCreateOptions,
  type SendableChannels,
} from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import { CID } from '../components/ids.js';
import { parseJson } from '../database/db.js';
import {
  EVIDENCE_LABELS,
  MEDICAL_STAGE_LABELS,
  type Evidence,
  type MedicalStage,
} from '../research/evidence.js';
import type { PublishContext, Publisher } from '../research/publisher.js';
import type { Report } from '../research/briefings.js';
import type { ItemRow } from '../research/repository.js';
import { DEFAULT_TOPICS, FAMILY_COLORS, FAMILY_LABELS } from '../research/topics.js';
import { absTime, brandEmbed, field, LIMITS, sanitizeInline, truncate } from '../services/embeds.js';

const familyOf = new Map(DEFAULT_TOPICS.map((t) => [t.slug, t.family]));
const topicName = new Map(DEFAULT_TOPICS.map((t) => [t.slug, t.name]));
const footerTag = (id: number) => `EIN-${id}`;

export function itemEmbed(cfg: AppConfig, ctx: PublishContext): EmbedBuilder {
  const { item, analysis, topics } = ctx;
  const family = familyOf.get(topics[0] ?? '') ?? 'emerging';
  const detail = parseJson<{ medicalStage?: MedicalStage | null; caps?: string[] }>(item.score_detail, {});
  const evidence = (item.evidence as Evidence) ?? 'unverified';
  const e = new EmbedBuilder()
    .setColor(ctx.breakthrough ? cfg.branding.colors.warning : FAMILY_COLORS[family])
    .setAuthor({
      name: truncate(
        `${ctx.breakthrough ? '◆ MAJOR DEVELOPMENT · ' : '◈ '}${FAMILY_LABELS[family].toUpperCase()} · ${topics
          .map((t) => topicName.get(t) ?? t)
          .slice(0, 3)
          .join(' / ')}`,
        LIMITS.author,
      ),
    })
    .setTitle(truncate(sanitizeInline(item.title), LIMITS.title))
    .setURL(item.url)
    .setDescription(truncate(sanitizeInline(analysis.summary), 1500));
  field(e, 'Why it matters', analysis.whyItMatters ? sanitizeInline(analysis.whyItMatters) : null);
  field(
    e,
    'Key findings',
    analysis.keyFindings.length ? analysis.keyFindings.map((f) => `• ${sanitizeInline(f)}`).join('\n') : null,
  );
  const limits = [...analysis.limitations];
  if (detail.medicalStage && ['animal', 'cell-culture'].includes(detail.medicalStage))
    limits.unshift(
      'Not demonstrated in humans. Biomarker or model-organism results do not establish human lifespan extension.',
    );
  if (evidence === 'preprint') limits.push('Preprint — not yet peer-reviewed.');
  field(
    e,
    'Limitations',
    limits.length
      ? limits
          .slice(0, 4)
          .map((f) => `• ${sanitizeInline(f)}`)
          .join('\n')
      : null,
  );
  field(e, 'Evidence', EVIDENCE_LABELS[evidence], true);
  field(
    e,
    'Development stage',
    detail.medicalStage ? MEDICAL_STAGE_LABELS[detail.medicalStage] : analysis.developmentStage,
    true,
  );
  field(
    e,
    'Significance',
    `${item.score ?? '—'}/100 · ${ctx.scoreLabel}\n-# Editorial assessment, not a scientific measurement`,
    true,
  );
  field(e, 'Published', item.published_at ? absTime(item.published_at) : 'Unknown', true);
  const authors = parseJson<string[]>(item.authors, []);
  const inst = analysis.institutions;
  field(
    e,
    'Source',
    [
      `[${sanitizeInline(item.source_name)}](${item.url})`,
      item.doi ? `DOI: [${item.doi}](https://doi.org/${item.doi})` : null,
      authors.length ? `${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ' et al.' : ''}` : null,
      inst.length ? inst.slice(0, 2).join('; ') : null,
    ]
      .filter(Boolean)
      .join('\n'),
    true,
  );
  e.setFooter({
    text: `EPOCH Intelligence Network · ${footerTag(item.id)} · ${analysis.method === 'si' ? 'SI-assisted summary' : 'Summary from source abstract'} · Not medical advice`,
  });
  return e;
}

export function itemButtons(item: ItemRow): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(item.url).setLabel('Read Original Source'),
      new ButtonBuilder()
        .setCustomId(CID.einRelated(item.id))
        .setStyle(ButtonStyle.Secondary)
        .setLabel('View Related Research'),
      new ButtonBuilder()
        .setCustomId(CID.einAnalyze(item.id))
        .setStyle(ButtonStyle.Secondary)
        .setLabel('Request Detailed Analysis'),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.einDiscuss(item.id))
        .setStyle(ButtonStyle.Primary)
        .setLabel('Discuss Discovery'),
      new ButtonBuilder()
        .setCustomId(CID.einSave(item.id))
        .setStyle(ButtonStyle.Secondary)
        .setLabel('Save to Research Library'),
      new ButtonBuilder()
        .setCustomId(CID.einReport(item.id))
        .setStyle(ButtonStyle.Danger)
        .setLabel('Report Inaccuracy'),
    ),
  ];
}

export function reportEmbeds(cfg: AppConfig, r: Report): EmbedBuilder[] {
  const period = `${new Date(r.periodStart).toISOString().slice(0, 10)} → ${new Date(r.periodEnd).toISOString().slice(0, 10)}`;
  const head = brandEmbed(cfg, { title: r.title, color: cfg.branding.colors.violet });
  if (r.empty) {
    head.setDescription(
      `**${period}**\n\nNo developments met the publication threshold in this period. ${r.stats.considered} item(s) were reviewed. EPOCH does not fill briefings with low-quality material.`,
    );
    return [head];
  }
  head.setDescription(
    truncate(
      `**${period}** · ${r.stats.published} development(s) from ${r.stats.considered} reviewed${r.stats.corrections ? ` · ${r.stats.corrections} correction(s)` : ''}\n\n` +
        '**Most significant developments** *(measured — from the archive)*\n' +
        r.highlights
          .map(
            (h) => `• [${sanitizeInline(h.title).slice(0, 110)}](${h.url}) — ${h.score}/100 · ${h.evidence}`,
          )
          .join('\n'),
      LIMITS.description,
    ),
  );
  const embeds = [head];
  const body = brandEmbed(cfg, { color: cfg.branding.colors.cyan });
  for (const s of r.sections.slice(0, 8))
    field(
      body,
      s.label,
      s.entries.map((x) => `• [${sanitizeInline(x.title).slice(0, 90)}](${x.url}) · ${x.score}`).join('\n'),
    );
  field(
    body,
    'Research worth reading',
    r.readingList
      .map((x) => `• [${sanitizeInline(x.title).slice(0, 90)}](${x.url}) · ${x.evidence}`)
      .join('\n'),
  );
  field(
    body,
    'Upcoming milestones',
    r.upcoming
      .map((u) => `• ${absTime(u.date)} — [${sanitizeInline(u.title).slice(0, 80)}](${u.url})`)
      .join('\n'),
  );
  field(
    body,
    'Limitations, setbacks & corrections',
    r.limitations.map((x) => `• [${sanitizeInline(x.title).slice(0, 90)}](${x.url})`).join('\n'),
  );
  if (body.data.fields?.length) embeds.push(body);
  if (r.overview) {
    const syn = brandEmbed(cfg, {
      title: 'Synthesis & emerging trends',
      description: truncate(sanitizeInline(r.overview), 2000),
      color: cfg.branding.colors.silver,
      footer:
        'SI-written synthesis of the items above. Statements prefixed “Forecast:” are projections, not measurements.',
    });
    field(syn, 'Trends', r.trends.map((t) => `• ${sanitizeInline(t)}`).join('\n'));
    embeds.push(syn);
  }
  return embeds;
}

/** Discord implementation of the EIN publisher. Mentions are disabled except explicitly approved role pings. */
export class DiscordPublisher implements Publisher {
  constructor(
    private readonly client: Client,
    private readonly cfg: AppConfig,
  ) {}

  private async channel(guildId: string, channelId: string): Promise<SendableChannels> {
    const guild = await this.client.guilds.fetch(guildId);
    const ch = await guild.channels.fetch(channelId);
    if (!ch || !ch.isSendable()) throw Object.assign(new Error('channel unavailable'), { status: 404 });
    return ch;
  }

  async findExisting(guildId: string, channelId: string, itemId: number): Promise<string | null> {
    const ch = await this.channel(guildId, channelId);
    if (!('messages' in ch)) return null;
    const recent = await ch.messages.fetch({ limit: 30 });
    const me = this.client.user?.id;
    const hit = recent.find(
      (m) => m.author.id === me && m.embeds.some((e) => e.footer?.text.includes(footerTag(itemId))),
    );
    return hit?.id ?? null;
  }

  async announce(guildId: string, channelId: string, ctx: PublishContext): Promise<string> {
    const ch = await this.channel(guildId, channelId);
    const payload: MessageCreateOptions = {
      embeds: [itemEmbed(this.cfg, ctx)],
      components: itemButtons(ctx.item),
      allowedMentions: { parse: [], roles: ctx.mentionRoleIds },
      ...(ctx.mentionRoleIds.length ? { content: ctx.mentionRoleIds.map((r) => `<@&${r}>`).join(' ') } : {}),
    };
    return (await ch.send(payload)).id;
  }

  async crossReference(
    guildId: string,
    channelId: string,
    ctx: PublishContext,
    canonical: { channelId: string; messageId: string },
  ): Promise<string> {
    const ch = await this.channel(guildId, channelId);
    const link = `https://discord.com/channels/${guildId}/${canonical.channelId}/${canonical.messageId}`;
    const e = brandEmbed(this.cfg, {
      title: truncate(sanitizeInline(ctx.item.title), LIMITS.title),
      description: `Also relevant here. Full briefing → ${link}`,
      color: FAMILY_COLORS[familyOf.get(ctx.topics[0] ?? '') ?? 'emerging'],
      footer: `EPOCH Intelligence Network · ${footerTag(ctx.item.id)} · cross-reference`,
    });
    return (await ch.send({ embeds: [e], allowedMentions: { parse: [] } })).id;
  }

  async markCorrected(
    guildId: string,
    channelId: string,
    messageId: string,
    item: ItemRow,
    note: string,
    kind: string,
  ): Promise<void> {
    const ch = await this.channel(guildId, channelId);
    if (!('messages' in ch)) return;
    const msg = await ch.messages.fetch(messageId);
    const base = msg.embeds[0]
      ? EmbedBuilder.from(msg.embeds[0])
      : brandEmbed(this.cfg, { title: item.title });
    base.setColor(this.cfg.branding.colors.danger);
    base.setTitle(truncate(`[${kind.toUpperCase()}] ${sanitizeInline(item.title)}`, LIMITS.title));
    const fields = (base.data.fields ?? []).filter((f) => !f.name.startsWith('⚠'));
    base.setFields(fields.slice(0, 23));
    field(
      base,
      `⚠ ${kind[0]!.toUpperCase()}${kind.slice(1)} notice`,
      `${sanitizeInline(note)}\n-# Updated ${absTime(Date.now())}`,
    );
    await msg.edit({ embeds: [base], allowedMentions: { parse: [] } });
  }

  async postCorrection(
    guildId: string,
    channelId: string,
    item: ItemRow,
    note: string,
    kind: string,
    original?: { messageId: string },
  ): Promise<string> {
    const ch = await this.channel(guildId, channelId);
    const e = brandEmbed(this.cfg, {
      title: `${kind.toUpperCase()}: ${truncate(sanitizeInline(item.title), 200)}`,
      description: `${sanitizeInline(note)}\n\n[Original source](${item.url})`,
      color: this.cfg.branding.colors.danger,
      footer: `EPOCH Intelligence Network · ${footerTag(item.id)} · correction`,
    });
    const m = await ch.send({
      embeds: [e],
      allowedMentions: { parse: [] },
      ...(original ? { reply: { messageReference: original.messageId, failIfNotExists: false } } : {}),
    });
    return m.id;
  }

  async postReview(
    guildId: string,
    channelId: string,
    reviewId: number,
    item: ItemRow,
    reason: string,
  ): Promise<void> {
    const ch = await this.channel(guildId, channelId);
    const e = brandEmbed(this.cfg, {
      title: `Review #${reviewId}: ${truncate(sanitizeInline(item.title), 200)}`,
      description: `${reason}\n\n[Source](${item.url}) · Evidence: ${item.evidence ?? 'unknown'} · Score ${item.score ?? '—'}`,
      color: this.cfg.branding.colors.warning,
    });
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.review('approve', reviewId))
        .setStyle(ButtonStyle.Success)
        .setLabel('Approve & publish'),
      new ButtonBuilder()
        .setCustomId(CID.review('reject', reviewId))
        .setStyle(ButtonStyle.Danger)
        .setLabel('Reject'),
    );
    await ch.send({ embeds: [e], components: [row], allowedMentions: { parse: [] } });
  }

  async postReport(
    guildId: string,
    channelId: string,
    _kind: 'daily' | 'weekly' | 'monthly',
    report: unknown,
  ): Promise<string> {
    const ch = await this.channel(guildId, channelId);
    return (
      await ch.send({ embeds: reportEmbeds(this.cfg, report as Report), allowedMentions: { parse: [] } })
    ).id;
  }
}
