/**
 * Message composition engine for server initialization.
 *
 * Templates (templates.ts) render against a RenderContext that carries the live server structure and a
 * recording emoji resolver. Custom emoji markup is only placed where Discord renders it — embed
 * descriptions and field values — while emblems appear as thumbnail/footer images, and components use
 * structured emoji objects. Every payload is validated against Discord's limits before it is sent.
 */
import type { ButtonStyle } from 'discord.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type APIActionRowComponent,
  type APIComponentInMessageActionRow,
  type APIEmbed,
  type APIMessageComponentEmoji,
} from 'discord.js';
import { createHash } from 'node:crypto';
import type { AppConfig } from '../configuration/schema.js';
import { CONCEPTS, type Concept, type SemanticEmoji } from '../emojis/semantic.js';

export const MOTTO = 'Beyond the limits of today.';
export const BUILD_MOTTO = 'The future is not something we wait for. It is something we build.';
export const EIN_MOTTO = 'Observe. Analyze. Inform. Advance.';
export const FOOTER = `THE NEXT EPOCH — ${MOTTO}`;

/** Restrained embed accents (Discord only lets bots set the accent bar colour). */
export const ACCENT = {
  identity: 0xc9a45c, // gold
  commons: 0xf0eee6, // ivory
  si: 0x6cb6da,
  transhumanism: 0x79c495,
  transcendence: 0xa38ce0,
  philosophy: 0xe2c98e,
  science: 0xa9ddec,
  ein: 0xcdd1d6, // platinum
  build: 0xe3844c,
  staff: 0x9ba2ab, // silver
} as const;
export type Family = keyof typeof ACCENT;

export interface GuideChannel {
  key: string | null;
  id: string;
  name: string;
  voice: boolean;
}
export interface GuideCategory {
  key: string | null;
  name: string;
  channels: GuideChannel[];
}

export interface RenderContext {
  guildId: string;
  cfg: AppConfig;
  emoji: RecordingEmoji;
  /** Channel ID for a provisioning key (live), if the channel exists. */
  channelId(key: string): string | undefined;
  roleId(key: string): string | undefined;
  intelligenceEnabled: boolean;
  /** EIN topic names routed to a channel key (enabled topics only). */
  topicsFor(channelKey: string): string[];
  /** Custom rules set with /config rules, or null for the default constitution. */
  customRules: string[] | null;
  /** Live categories and channels (for the server guide), staff categories excluded. */
  structure: GuideCategory[];
  /** Implemented slash commands, e.g. "verify", "research search" (guards against advertising missing ones). */
  commands: ReadonlySet<string>;
}

/** Wraps the semantic resolver and records every concept and emoji a message uses. */
export class RecordingEmoji {
  readonly used = new Map<Concept, string | null>();

  constructor(
    private readonly sem: SemanticEmoji,
    private readonly guildId: string,
  ) {}

  private note(c: Concept) {
    const e = this.sem.find(c, this.guildId);
    this.used.set(c, e ? `${e.name}:${e.id}` : null);
    return e;
  }

  /** Markup (or a restrained fallback / ''). Use only in descriptions and field values. */
  t(c: Concept, fallback?: string): string {
    this.note(c);
    return this.sem.resolve(c, this.guildId, fallback);
  }

  /** `t` with a trailing space when non-empty. */
  p(c: Concept, fallback?: string): string {
    const v = this.t(c, fallback);
    return v ? `${v} ` : '';
  }

  component(c: Concept): APIMessageComponentEmoji | undefined {
    this.note(c);
    return this.sem.component(c, this.guildId);
  }

  image(c: Concept, size = 128): string | undefined {
    this.note(c);
    return this.sem.image(c, this.guildId, size);
  }

  emojiIds(): string[] {
    return [...new Set([...this.used.values()].filter((v): v is string => !!v))].sort();
  }

  missing(): Concept[] {
    return [...this.used].filter(([, v]) => v === null).map(([c]) => c);
  }
}

export interface RenderedMessage {
  embeds: APIEmbed[];
  components: APIActionRowComponent<APIComponentInMessageActionRow>[];
  /** Guild sticker IDs attached on first send only (never part of the content hash). */
  stickers?: string[];
}

// ── Builders ──────────────────────────────────────────────────────────────────

/** Base embed with the house footer (emblem as footer icon when installed). */
export function baseEmbed(ctx: RenderContext, family: Family, title: string): EmbedBuilder {
  const icon = ctx.emoji.image('epoch', 64);
  return new EmbedBuilder()
    .setColor(ACCENT[family])
    .setTitle(title)
    .setFooter({ text: FOOTER, ...(icon ? { iconURL: icon } : {}) });
}

export const bullets = (items: string[]) => items.map((x) => `• ${x}`).join('\n');

export interface IntroSpec {
  family: Family;
  title: string;
  concept: Concept;
  /** Opening paragraphs; the first is prefixed with the concept emoji. */
  lead: string[];
  topicsHeading?: string;
  topics?: string[];
  question?: string;
  /** Extra closing paragraph (guidance, evidence standards…). */
  note?: string;
  /** Channel key, used to describe EIN routing when the network is enabled. */
  channelKey?: string;
}

/** The standard channel introduction: emoji-led lead, topics, opening question, EIN notice. */
export function intro(ctx: RenderContext, s: IntroSpec): RenderedMessage {
  const e = baseEmbed(ctx, s.family, s.title);
  const thumb = ctx.emoji.image(s.concept);
  if (thumb) e.setThumbnail(thumb);
  const parts: string[] = [];
  const [first, ...rest] = s.lead;
  parts.push(`${ctx.emoji.p(s.concept)}${first ?? ''}`, ...rest);
  if (s.topics?.length) parts.push(`**${s.topicsHeading ?? 'Discussion topics'}**\n${bullets(s.topics)}`);
  if (s.question) parts.push(`**Opening question**\n> ${s.question}`);
  if (s.note) parts.push(s.note);
  const routed = s.channelKey ? ctx.topicsFor(s.channelKey) : [];
  if (ctx.intelligenceEnabled && routed.length)
    parts.push(
      `${ctx.emoji.p('ein')}*The EPOCH Intelligence Network publishes evidence-graded developments here on ${humanList(routed.slice(0, 4).map((t) => (/^[A-Z]{2,}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1))))}.*`,
    );
  e.setDescription(parts.join('\n\n'));
  return { embeds: [e.toJSON()], components: [] };
}

export function humanList(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

export function button(
  customId: string,
  label: string,
  style: ButtonStyle,
  emoji?: APIMessageComponentEmoji,
): ButtonBuilder {
  const b = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) b.setEmoji(emoji);
  return b;
}

export function buttonRow(...buttons: ButtonBuilder[]) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons).toJSON();
}

export function selectRow(
  customId: string,
  placeholder: string,
  options: Array<{ label: string; value: string; description?: string; emoji?: APIMessageComponentEmoji }>,
) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(placeholder)
    .setMinValues(0)
    .setMaxValues(options.length)
    .addOptions(
      options.map((o) => {
        const opt = new StringSelectMenuOptionBuilder().setLabel(o.label).setValue(o.value);
        if (o.description) opt.setDescription(o.description);
        if (o.emoji) opt.setEmoji(o.emoji);
        return opt;
      }),
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu).toJSON();
}

// ── Validation ────────────────────────────────────────────────────────────────

const L = {
  title: 256,
  description: 4096,
  fields: 25,
  fieldName: 256,
  fieldValue: 1024,
  footer: 2048,
  total: 6000,
  embeds: 10,
  rows: 5,
};

/** Validate a rendered message against Discord limits and EPOCH's own content rules. */
export function validateMessage(m: RenderedMessage): string[] {
  const errs: string[] = [];
  if (!m.embeds.length) errs.push('no embeds');
  if (m.embeds.length > L.embeds) errs.push(`${m.embeds.length} embeds (max ${L.embeds})`);
  let total = 0;
  for (const [i, e] of m.embeds.entries()) {
    const t = e.title ?? '';
    if (t.length > L.title) errs.push(`embed ${i}: title too long`);
    if ((e.description ?? '').length > L.description) errs.push(`embed ${i}: description too long`);
    if ((e.fields ?? []).length > L.fields) errs.push(`embed ${i}: too many fields`);
    for (const f of e.fields ?? []) {
      if (f.name.length > L.fieldName || !f.name.trim()) errs.push(`embed ${i}: bad field name`);
      if (f.value.length > L.fieldValue || !f.value.trim())
        errs.push(`embed ${i}: bad field value "${f.name}"`);
      if (/<a?:\w+:\d+>/.test(f.name)) errs.push(`embed ${i}: custom emoji in field name (may not render)`);
    }
    // Custom emoji markup does not reliably render in titles, authors or footers.
    if (/<a?:\w+:\d+>/.test(t + (e.footer?.text ?? '') + (e.author?.name ?? '')))
      errs.push(`embed ${i}: custom emoji markup where Discord does not render it`);
    if (/@(everyone|here)/.test(JSON.stringify(e))) errs.push(`embed ${i}: mass mention`);
    total +=
      t.length +
      (e.description ?? '').length +
      (e.footer?.text ?? '').length +
      (e.author?.name ?? '').length +
      (e.fields ?? []).reduce((a, f) => a + f.name.length + f.value.length, 0);
  }
  if (total > L.total) errs.push(`embeds total ${total} chars (max ${L.total})`);
  if (m.components.length > L.rows) errs.push(`${m.components.length} component rows (max ${L.rows})`);
  for (const row of m.components)
    for (const c of row.components) {
      const label = 'label' in c ? (c.label ?? '') : '';
      if (label.length > 80) errs.push('button label too long');
      if ('custom_id' in c && c.custom_id.length > 100) errs.push('custom_id too long');
      if ('options' in c && c.options.length > 25) errs.push('select menu has more than 25 options');
      const emojis = [
        ...('emoji' in c && c.emoji ? [c.emoji] : []),
        ...('options' in c ? c.options.flatMap((o) => (o.emoji ? [o.emoji] : [])) : []),
      ];
      for (const em of emojis)
        if (!em.id && em.name && !/^\p{Extended_Pictographic}/u.test(em.name))
          errs.push(`component emoji "${em.name}" is not an emoji Discord accepts`);
    }
  return errs;
}

/** Stable content hash of a rendered payload (drives "update only when changed"). */
export function contentHash(m: RenderedMessage): string {
  return createHash('sha256').update(JSON.stringify(m)).digest('hex');
}

export const allConceptNames = Object.keys(CONCEPTS) as Concept[];
