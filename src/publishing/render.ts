/** Staff review card for a publication draft (private staff channel). Never mentions anyone. */
import { ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { CID } from '../components/ids.js';
import { BRAND, EPOCH_FOOTER } from '../community/socialRender.js';
import type { Payload } from '../community/render.js';
import { sanitizeInline, truncate } from '../services/embeds.js';
import type { PlatformAdapter } from './adapters.js';
import type { Delivery, Draft, Platform } from './store.js';

const KIND: Record<Draft['sourceKind'], string> = {
  announcement: 'Community announcement',
  milestone: 'Member milestone',
  breakthrough: 'Intelligence Network breakthrough',
  research: 'Research summary',
  event: 'Community event',
  report: 'Community report',
  manual: 'Staff draft',
};

const DELIVERY: Record<Delivery['status'], string> = {
  queued: 'waiting for approval',
  sending: 'sending…',
  delivered: '✓ published',
  failed: '✗ failed',
  unknown: 'Reddit outcome unknown · reconcile before retrying',
  'awaiting-bridge': '… awaiting EPOCH Bridge',
  unsupported: '— not sent',
};

export function reviewCard(
  d: Draft,
  deliveries: Delivery[],
  adapters: Record<Platform, PlatformAdapter>,
): Payload {
  const approved = d.status !== 'discarded' && d.approvedVersion === d.version;
  const e = new EmbedBuilder()
    .setColor(d.status === 'published' ? BRAND.champagne : d.status === 'failed' ? 0xb4493c : BRAND.highlight)
    .setTitle(
      truncate(`PUBLICATION DRAFT #${d.id} · v${d.version} · ${KIND[d.sourceKind].toUpperCase()}`, 256),
    )
    .setDescription(
      [
        approved
          ? `Approved v${d.version} by <@${d.approvedBy}> <t:${Math.floor((d.approvedAt ?? 0) / 1000)}:R>.`
          : d.status === 'discarded'
            ? 'Discarded.'
            : 'Nothing is published until an administrator approves **this exact version**. Editing the draft clears any approval.',
        d.links.length
          ? `Sources: ${d.links.map((l) => `[${sanitizeInline(l.label)}](${l.url})`).join(' · ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .setFooter({ text: EPOCH_FOOTER })
    .setTimestamp(d.updatedAt);
  for (const dl of deliveries) {
    const a = adapters[dl.platform];
    const preview = sanitizeInline(a.previewDraft(d));
    e.addFields({
      name: truncate(`${a.label} — ${DELIVERY[dl.status]}`, 256),
      value: truncate(
        [
          dl.externalUrl ? dl.externalUrl : null,
          dl.error ? `*${sanitizeInline(dl.error)}*` : null,
          dl.status === 'delivered' ? null : `>>> ${preview}`,
        ]
          .filter(Boolean)
          .join('\n') || '—',
        1024,
      ),
    });
  }
  const open = d.status !== 'discarded' && d.status !== 'published';
  const buttons: ButtonBuilder[] = [];
  if (open && !approved)
    buttons.push(
      new ButtonBuilder()
        .setCustomId(CID.publication('approve', d.id, d.version))
        .setLabel(`Approve v${d.version} & publish`)
        .setStyle(ButtonStyle.Success),
    );
  if (open && approved && deliveries.some((x) => x.status === 'failed'))
    buttons.push(
      new ButtonBuilder()
        .setCustomId(CID.publication('retry', d.id))
        .setLabel('Retry failed')
        .setStyle(ButtonStyle.Primary),
    );
  if (
    deliveries.some(
      (x) => x.platform === 'reddit' && (x.status === 'awaiting-bridge' || x.status === 'unknown'),
    )
  )
    buttons.push(
      new ButtonBuilder()
        .setCustomId(CID.publication('handoff', d.id))
        .setLabel('Reddit hand-off code')
        .setStyle(ButtonStyle.Secondary),
    );
  if (open)
    buttons.push(
      new ButtonBuilder()
        .setCustomId(CID.publication('discard', d.id))
        .setLabel('Discard')
        .setStyle(ButtonStyle.Secondary),
    );
  return {
    embeds: [e.toJSON()],
    components: buttons.length ? [{ type: 1, components: buttons.map((b) => b.toJSON()) }] : [],
    allowedMentions: { parse: [] },
  };
}
