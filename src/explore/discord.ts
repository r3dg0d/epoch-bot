import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { replyError } from '../commands/util.js';
import type { ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { findAssetsDir } from '../emojis/generator.js';
import { ART, type ArtKey } from './art.js';
import type { Catalog } from './catalog.js';
import { evidenceCatalog, evidencePage } from './evidence.js';
import { forkCatalog, forkPage } from './futureFork.js';
import { lineageCatalog, lineagePage } from './lineage.js';
import { museumCatalog, museumPage } from './museum.js';
import type { Page } from './page.js';

export const CATALOGS: readonly Catalog[] = [forkCatalog, evidenceCatalog, lineageCatalog, museumCatalog];

const assets = new Map<ArtKey, Buffer>();

export const artPath = (key: ArtKey) => join(findAssetsDir(), '..', 'explore', `${key}.webp`);

function getArt(key: ArtKey) {
  let bytes = assets.get(key);
  if (!bytes) {
    const path = artPath(key);
    if (!existsSync(path)) return null;
    bytes = readFileSync(path);
    assets.set(key, bytes);
  }
  return new AttachmentBuilder(bytes, { name: `${key}.webp`, description: ART[key].alt });
}

export const getPage = (id: string): Page | undefined =>
  forkPage(id) ?? evidencePage(id) ?? lineagePage(id) ?? museumPage(id);

/** Turn a "Surprise me" alias into a concrete page at click time. Other targets pass through. */
export function resolveTarget(target: string, random = Math.random): string {
  const catalog = CATALOGS.find((c) => c.surprise === target);
  if (!catalog) return target;
  return catalog.entries[Math.floor(random() * catalog.entries.length)]!.page;
}

const BUTTON = 'ep:explore:go';
const MENU = 'ep:explore:pick';

export function pagePayload(owner: string, id: string, page: Page, uploadLimit = Number.POSITIVE_INFINITY) {
  const embed = new EmbedBuilder()
    .setColor(page.color)
    .setAuthor({ name: page.series })
    .setTitle(page.title)
    .setDescription(page.description)
    .setFields(...(page.fields ?? []));
  const image = page.art ? getArt(page.art) : null;
  const files = [];
  const footer = [page.footer];
  if (image && Buffer.isBuffer(image.attachment) && image.attachment.length <= uploadLimit) {
    embed.setImage(`attachment://${image.name}`);
    files.push(image);
    footer.push(ART[page.art!].caption);
  }
  const text = footer.filter(Boolean).join('\n');
  if (text) embed.setFooter({ text });
  const buttons = page.actions.map(({ label, target, tone }) =>
    new ButtonBuilder()
      .setLabel(label)
      .setStyle(tone === 'primary' ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setCustomId(`${BUTTON}:${owner}:${id}:${target}`),
  );
  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  for (let start = 0; start < buttons.length; start += 5)
    components.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        ...buttons.slice(start, start + 5),
      ),
    );
  if (page.menu)
    components.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${MENU}:${owner}:${id}`)
          .setPlaceholder(page.menu.placeholder)
          .addOptions(
            page.menu.options.map((o) => ({
              label: o.label,
              value: o.target,
              ...(o.description ? { description: o.description } : {}),
            })),
          ),
      ),
    );
  return {
    embeds: [embed],
    files,
    components,
    allowedMentions: { parse: [] as [] },
  };
}

// A card is stateless. Only one edit per card can be in flight; clearing this on restart is safe.
const editing = new Set<string>();

type Navigable = ButtonInteraction<'cached'> | StringSelectMenuInteraction<'cached'>;

async function navigate(
  ctx: AppContext,
  i: Navigable,
  owner: string | undefined,
  position: string | undefined,
  target: string | undefined,
  offered: (page: Page, target: string) => boolean,
) {
  if (owner !== i.user.id) return replyError(ctx, i, 'Start your own session with the slash command.');
  const current = position ? getPage(position) : undefined;
  if (
    !current ||
    !target ||
    !i.message.flags.has(MessageFlags.Ephemeral) ||
    !i.message.components.some(
      (row) =>
        row.type === ComponentType.ActionRow &&
        row.components.some((component) => component.customId === i.customId),
    ) ||
    !offered(current, target)
  )
    return replyError(
      ctx,
      i,
      'This control is out of date. Use the current card or reopen the slash command.',
    );
  const destination = resolveTarget(target);
  const page = getPage(destination);
  if (!page) return replyError(ctx, i, 'This page has moved. Reopen the slash command.');
  const card = i.message.id;
  if (editing.has(card))
    return replyError(ctx, i, 'That card is changing. Use the buttons on the next page.');
  if (!ctx.limiter.hit(`explore:${i.guildId}:${i.user.id}`, 24, 15_000).ok)
    return replyError(ctx, i, 'Give the page a moment before continuing.');
  editing.add(card);
  try {
    // `attachments: []` removes the previous card's image when the next page has none or a different one.
    const payload = { ...pagePayload(owner, destination, page, i.attachmentSizeLimit), attachments: [] };
    if (!payload.files.length) return await i.update(payload);
    await i.deferUpdate();
    return await i.editReply(payload);
  } finally {
    editing.delete(card);
  }
}

export async function handleExploreButton(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  const [owner, position, target] = p.args;
  if (p.action !== 'go') return replyError(ctx, i, 'This control is out of date. Reopen the slash command.');
  return navigate(ctx, i, owner, position, target, (page, t) => page.actions.some((a) => a.target === t));
}

export async function handleExploreSelect(
  ctx: AppContext,
  i: StringSelectMenuInteraction<'cached'>,
  p: ParsedId,
) {
  const [owner, position] = p.args;
  if (p.action !== 'pick') return replyError(ctx, i, 'This menu is out of date. Reopen the slash command.');
  return navigate(ctx, i, owner, position, i.values[0], (page, t) =>
    Boolean(page.menu?.options.some((o) => o.target === t)),
  );
}
