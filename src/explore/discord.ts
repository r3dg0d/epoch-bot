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
import { forecastField } from './forecastLink.js';
import type { Field, Page } from './page.js';
import { awardBadges, grantBadgeRole, type Badge } from './badges.js';
import { continueTarget, loadProgress, progressSummary, recordProgress, type Progress } from './progress.js';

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
/** Turn "Surprise me" and "Continue where you left off" into a concrete page at click time. */
export function resolveTarget(target: string, random = Math.random, progress?: Progress): string {
  const surprise = CATALOGS.find((c) => c.surprise === target);
  if (surprise) return surprise.entries[Math.floor(random() * surprise.entries.length)]!.page;
  const resume = CATALOGS.find((c) => c.resume === target);
  if (resume) return continueTarget(resume, progress ?? loadProgressEmpty());
  return target;
}

const loadProgressEmpty = (): Progress => ({ done: new Set(), recent: [], solved: 0 });

const NOUNS = new Map<Catalog, string>([
  [forkCatalog, 'scenarios'],
  [evidenceCatalog, 'cases'],
  [lineageCatalog, 'trees'],
  [museumCatalog, 'exhibits'],
]);

/** Per-member decoration: ✓ marks on finished entries and a progress line on catalog homes. */
export interface Personal {
  done?: ReadonlySet<string>;
  note?: string;
  /** Extra per-member fields appended to the page, such as a related live forecast. */
  fields?: Field[];
}

export function personalFor(progress: Progress, id: string): Personal {
  const home = CATALOGS.find((c) => c.home === id);
  const note = home ? progressSummary(home, progress, NOUNS.get(home)!) : undefined;
  return { done: progress.done, ...(note ? { note } : {}) };
}

const BUTTON = 'ep:explore:go';
const MENU = 'ep:explore:pick';

export function pagePayload(
  owner: string,
  id: string,
  page: Page,
  uploadLimit = Number.POSITIVE_INFINITY,
  personal: Personal = {},
) {
  const embed = new EmbedBuilder()
    .setColor(page.color)
    .setAuthor({ name: page.series })
    .setTitle(page.title)
    .setDescription(page.description)
    .setFields(...(page.fields ?? []), ...(personal.fields ?? []));
  const image = page.art ? getArt(page.art) : null;
  const files = [];
  const footer = [page.footer];
  if (image && Buffer.isBuffer(image.attachment) && image.attachment.length <= uploadLimit) {
    embed.setImage(`attachment://${image.name}`);
    files.push(image);
    footer.push(ART[page.art!].caption);
  }
  if (personal.note) footer.push(personal.note);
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
              label: personal.done?.has(o.target) ? `✓ ${o.label}`.slice(0, 100) : o.label,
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
  let progress: Progress | undefined;
  try {
    progress = loadProgress(ctx.db, i.guildId, owner);
  } catch {
    progress = undefined;
  }
  const destination = resolveTarget(target, Math.random, progress);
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
    // Progress is a convenience: a failed write must never block navigation.
    let fresh: Badge[] = [];
    try {
      if (recordProgress(ctx.db, i.guildId, owner, destination)) {
        progress = loadProgress(ctx.db, i.guildId, owner);
        fresh = awardBadges(ctx.db, i.guildId, owner, progress);
      }
    } catch (err) {
      ctx.log?.warn({ err: (err as Error).message }, 'explore progress not saved');
    }
    const personal: Personal = progress ? personalFor(progress, destination) : {};
    if (fresh.length) {
      personal.fields = [
        ...(personal.fields ?? []),
        {
          name: fresh.length === 1 ? 'Badge earned' : 'Badges earned',
          value: `${fresh.map((b) => `🏅 **${b.title}**`).join('\n')}\nSee all your badges with \`/profile\`.`,
        },
      ];
      for (const b of fresh) void grantBadgeRole(ctx, i.guild, owner, b);
    }
    try {
      const link = forecastField(ctx.db, i.guildId, destination);
      if (link) personal.fields = [link, ...(personal.fields ?? [])];
    } catch {
      // The forecast hint is optional decoration.
    }
    const payload = {
      ...pagePayload(owner, destination, page, i.attachmentSizeLimit, personal),
      attachments: [],
    };
    if (!payload.files.length) return await i.update(payload);
    await i.deferUpdate();
    return await i.editReply(payload);
  } finally {
    editing.delete(card);
  }
}

/** Two-minute starters for newcomers: warm-up cases and scenario openings. */
export const WARM_UPS: readonly string[] = [
  ...evidenceCatalog.entries.filter((e) => e.blurb.includes('Warm-up')).map((e) => e.page),
  ...forkCatalog.entries.map((e) => e.page),
];

const ENTRY_PAGES = new Set(
  CATALOGS.flatMap((c) => [...c.entries.map((e) => e.page), ...c.groups.map((g) => g.page)]),
);

/**
 * Public buttons ("Try one thing", case of the week) open a private card owned by whoever clicked.
 * `page` is only honoured when it is a catalog entry; anything else is treated as stale.
 */
async function openPrivately(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  page: string | undefined,
  random = Math.random,
) {
  if (!ctx.limiter.hit(`explore-open:${i.guildId}:${i.user.id}`, 6, 60_000).ok)
    return replyError(ctx, i, 'Give it a moment before opening another.');
  if (page !== undefined && !ENTRY_PAGES.has(page))
    return replyError(ctx, i, 'This button is out of date. Try the slash command instead.');
  const id = page ?? WARM_UPS[Math.floor(random() * WARM_UPS.length)]!;
  const found = getPage(id)!;
  const payload = {
    ...pagePayload(i.user.id, id, found, i.attachmentSizeLimit),
    content: 'Only you can see this card.',
  };
  if (!payload.files.length) return i.reply({ ...payload, flags: MessageFlags.Ephemeral });
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  return i.editReply(payload);
}

export async function handleExploreButton(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  if (p.action === 'try') return openPrivately(ctx, i, undefined);
  if (p.action === 'open') return openPrivately(ctx, i, p.args[0] ?? '');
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
