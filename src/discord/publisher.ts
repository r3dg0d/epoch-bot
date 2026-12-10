import {
  ActionRowBuilder,
  AttachmentBuilder,
  type APIEmbed,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type MessageCreateOptions,
  type SendableChannels,
} from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import { CID } from '../components/ids.js';
import { xStatusId } from '../integrations/xearch.js';
import { parseJson } from '../database/db.js';
import {
  EVIDENCE_LABELS,
  MEDICAL_STAGE_LABELS,
  type Evidence,
  type MedicalStage,
} from '../research/evidence.js';
import type { PublishContext, Publisher } from '../research/publisher.js';
import type { Report, ReportKind } from '../research/briefings.js';
import { renderEdition } from './editionRender.js';
import type { ItemRow } from '../research/repository.js';
import { DEFAULT_TOPICS, FAMILY_COLORS, FAMILY_LABELS } from '../research/topics.js';
import { absTime, brandEmbed, field, LIMITS, sanitizeInline, truncate } from '../services/embeds.js';
import { label } from '../research/editorial.js';
import { emojiResolver, EVIDENCE_EMOJI } from '../emojis/registry.js';

const familyOf = new Map(DEFAULT_TOPICS.map((t) => [t.slug, t.family]));
const topicName = new Map(DEFAULT_TOPICS.map((t) => [t.slug, t.name]));
const footerTag = (id: number) => `EIN-${id}`;

/** Restrained palette: slate for major reports, a muted amber for verified FLASH, gray for corrections. */
export const EIN_COLORS = { major: 0x3b5b8c, flash: 0xd9a441, correction: 0x8a8f98 } as const;

/** EPOCH FLASH: exceptional, evidence-gated alert in the house format. */
export function flashEmbed(cfg: AppConfig, ctx: PublishContext, guildId?: string): EmbedBuilder {
  const { item, analysis, topics } = ctx;
  const ed = ctx.editorial;
  const e = new EmbedBuilder()
    .setColor(EIN_COLORS.flash)
    .setAuthor({
      name: truncate(
        `EPOCH FLASH · ${topics
          .map((t) => topicName.get(t) ?? t)
          .slice(0, 2)
          .join(' / ')}`,
        LIMITS.author,
      ),
    })
    .setTitle(truncate(sanitizeInline(item.title), LIMITS.title))
    .setURL(item.url)
    .setTimestamp(new Date());
  e.setDescription(
    `${emojiResolver.e('ein_breakthrough', guildId)}**What happened**\n${truncate(sanitizeInline(analysis.summary), 900)}`,
  );
  field(e, 'Why it matters', analysis.whyItMatters ? sanitizeInline(analysis.whyItMatters) : null);
  if (ed)
    field(
      e,
      'Evidence',
      `${label(ed.sourceClass)} · ${label(ed.verification)} · ${label(ed.maturity)}\nEditorial priority ${ed.total}/100`,
    );
  const numbers = analysis.keyFindings.filter((f) => /\d/.test(f)).slice(0, 4);
  field(e, 'Key numbers', numbers.length ? numbers.map((f) => `• ${sanitizeInline(f)}`).join('\n') : null);
  field(
    e,
    'What remains uncertain',
    analysis.limitations.length
      ? analysis.limitations
          .slice(0, 4)
          .map((f) => `• ${sanitizeInline(f)}`)
          .join('\n')
      : 'Not yet assessed.',
  );
  field(e, 'Primary sources', primarySources(ctx));
  field(e, 'Discovery', discoveryPost(item));
  e.setFooter({ text: `EPOCH Intelligence Network · EIN-${item.id} · FLASH · Not medical advice` });
  return e;
}

/** Canonical link, persistent identifiers, and independent coverage of the same event. */
function primarySources(ctx: PublishContext): string {
  const { item } = ctx;
  const ids = parseJson<Record<string, string>>(item.identifiers, {});
  const lines = [primaryLink(item)];
  if (ids.doi) lines.push(`DOI [${ids.doi}](https://doi.org/${ids.doi})`);
  if (ids.pmid) lines.push(`PMID [${ids.pmid}](https://pubmed.ncbi.nlm.nih.gov/${ids.pmid}/)`);
  if (ids.nct) lines.push(`Trial [${ids.nct}](https://clinicaltrials.gov/study/${ids.nct})`);
  if (ids.arxiv) lines.push(`arXiv [${ids.arxiv}](https://arxiv.org/abs/${ids.arxiv})`);
  for (const r of ctx.related ?? [])
    lines.push(`Also reported: [${truncate(sanitizeInline(r.source), 60)}](${r.url})`);
  return lines.join('\n');
}

function discoveryPost(item: ItemRow): string | null {
  const post = parseJson<{ extra?: { discoveryPost?: string } }>(item.score_detail, {}).extra?.discoveryPost;
  return typeof post === 'string' && xStatusId(post) ? `[View the original X post](<${post}>)` : null;
}

function primaryLink(item: ItemRow): string {
  const label = discoveryPost(item) ? new URL(item.url).hostname : item.source_name;
  return `[${sanitizeInline(label)}](${item.url})`;
}

export function itemEmbed(cfg: AppConfig, ctx: PublishContext, guildId?: string): EmbedBuilder {
  if (ctx.flash) return flashEmbed(cfg, ctx, guildId);
  const em = (name: string) => emojiResolver.e(name, guildId);
  const { item, analysis, topics } = ctx;
  const family = familyOf.get(topics[0] ?? '') ?? 'emerging';
  const detail = parseJson<{ medicalStage?: MedicalStage | null; caps?: string[] }>(item.score_detail, {});
  const evidence = (item.evidence as Evidence) ?? 'unverified';
  const e = new EmbedBuilder()
    .setColor(ctx.breakthrough ? EIN_COLORS.major : FAMILY_COLORS[family])
    .setAuthor({
      name: truncate(
        `${ctx.followUpOf ? 'UPDATE · ' : ''}${ctx.breakthrough ? '◆ MAJOR DEVELOPMENT · ' : '◈ '}${FAMILY_LABELS[family].toUpperCase()} · ${topics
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
  if (ctx.editorial) {
    const ed = ctx.editorial;
    field(
      e,
      'Evidence',
      `${em(EVIDENCE_EMOJI[evidence]?.name ?? 'evidence_low')}${label(ed.sourceClass)}\n${label(ed.verification)} · ${label(ed.maturity)}`,
      true,
    );
  } else
    field(
      e,
      'Evidence',
      `${em(EVIDENCE_EMOJI[evidence]?.name ?? 'evidence_low')}${EVIDENCE_LABELS[evidence]}`,
      true,
    );
  field(
    e,
    'Development stage',
    detail.medicalStage ? MEDICAL_STAGE_LABELS[detail.medicalStage] : analysis.developmentStage,
    true,
  );
  field(
    e,
    'Significance',
    ctx.editorial
      ? `${ctx.breakthrough ? em('ein_breakthrough') : ''}${ctx.editorial.total}/100 · ${ctx.scoreLabel}\n-# Impact ${ctx.editorial.dimensions.impact} · evidence ${ctx.editorial.dimensions.evidence} · novelty ${ctx.editorial.dimensions.novelty} · relevance ${ctx.editorial.dimensions.relevance} · maturity ${ctx.editorial.dimensions.maturity} (of 10). Editorial assessment, not a scientific measurement`
      : `${ctx.breakthrough ? em('ein_breakthrough') : ''}${item.score ?? '—'}/100 · ${ctx.scoreLabel}\n-# Editorial assessment, not a scientific measurement`,
    true,
  );
  field(e, 'Published', item.published_at ? absTime(item.published_at) : 'Unknown', true);
  const authors = parseJson<string[]>(item.authors, []);
  const inst = analysis.institutions;
  field(
    e,
    'Source',
    [
      primaryLink(item),
      item.doi ? `DOI: [${item.doi}](https://doi.org/${item.doi})` : null,
      authors.length ? `${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ' et al.' : ''}` : null,
      inst.length ? inst.slice(0, 2).join('; ') : null,
    ]
      .filter(Boolean)
      .join('\n'),
    true,
  );
  field(e, 'Discovery', discoveryPost(item));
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

/** Render an edition for previews (header + sections; first 10 embeds). */
export function reportEmbeds(_cfg: AppConfig, r: Report, guildId?: string): APIEmbed[] {
  return renderEdition(r, guildId ?? '')
    .messages.flat()
    .slice(0, 10);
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
      ...(ctx.followUpOf && ctx.followUpOf.channelId === channelId
        ? { reply: { messageReference: ctx.followUpOf.messageId, failIfNotExists: false } }
        : {}),
      embeds: [itemEmbed(this.cfg, ctx, guildId)],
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
      `${emojiResolver.e(kind === 'retraction' ? 'retracted' : 'ein_correction', guildId)}${sanitizeInline(note)}\n-# Updated ${absTime(Date.now())}`,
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
      description: `${emojiResolver.e(kind === 'retraction' ? 'retracted' : 'ein_correction', guildId)}${sanitizeInline(note)}\n\n[Original source](${item.url})`,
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

  /**
   * Post an edition: the header in the channel (with a Markdown export for monthly/annual editions),
   * deeper sections in a thread when the edition is long. Mentions are never parsed.
   */
  async postReport(guildId: string, channelId: string, kind: ReportKind, report: unknown): Promise<string> {
    const ch = await this.channel(guildId, channelId);
    const r = renderEdition(report as Report, guildId);
    const [first, ...rest] = r.messages;
    const files =
      kind === 'monthly' || kind === 'annual'
        ? [
            new AttachmentBuilder(Buffer.from(r.markdown), {
              name: `${(report as Report).title.toLowerCase().replace(/[^a-z]+/g, '-')}-edition-${(report as Report).edition}.md`,
            }),
          ]
        : [];
    const head = await ch.send({ embeds: first ?? [], files, allowedMentions: { parse: [] } });
    if (!rest.length) return head.id;
    let target: SendableChannels = ch;
    if (r.threadName && 'startThread' in head) {
      try {
        target = await head.startThread({ name: r.threadName, autoArchiveDuration: 10080 });
      } catch {
        target = ch; // no thread permission: continue in the channel
      }
    }
    for (const embeds of rest) await target.send({ embeds, allowedMentions: { parse: [] } });
    return head.id;
  }
}
