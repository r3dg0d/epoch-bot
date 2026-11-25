import { EmbedBuilder } from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';

/** Discord embed limits (https://discord.com/developers/docs/resources/message#embed-object-embed-limits). */
export const LIMITS = {
  title: 256,
  description: 4096,
  fieldName: 256,
  fieldValue: 1024,
  fields: 25,
  footer: 2048,
  author: 256,
  total: 6000,
  content: 2000,
};

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}

/** Neutralise mass mentions and markdown link injection in user/external text placed into embeds. */
export function sanitizeInline(text: string): string {
  return (
    text
      .replace(/@(everyone|here)/gi, '@\u200b$1')
      .replace(/<@[!&]?\d+>/g, '[mention]')
      .replace(/\]\(/g, ']\u200b(')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  );
}

export function brandEmbed(
  cfg: AppConfig,
  opts: { title?: string; description?: string; color?: number; footer?: string },
) {
  const e = new EmbedBuilder().setColor(opts.color ?? cfg.branding.colors.cyan);
  if (opts.title) e.setTitle(truncate(opts.title, LIMITS.title));
  if (opts.description) e.setDescription(truncate(opts.description, LIMITS.description));
  e.setFooter({ text: truncate(opts.footer ?? `EPOCH ◈ ${cfg.branding.serverName}`, LIMITS.footer) });
  return e;
}

/** Measure the combined character count Discord enforces across an embed. */
export function embedSize(e: EmbedBuilder): number {
  const d = e.data;
  return (
    (d.title?.length ?? 0) +
    (d.description?.length ?? 0) +
    (d.footer?.text.length ?? 0) +
    (d.author?.name.length ?? 0) +
    (d.fields ?? []).reduce((a, f) => a + f.name.length + f.value.length, 0)
  );
}

/** Add a field, truncating to limits and skipping empties. */
export function field(
  e: EmbedBuilder,
  name: string,
  value: string | undefined | null,
  inline = false,
): EmbedBuilder {
  if (!value || !value.trim()) return e;
  if ((e.data.fields?.length ?? 0) >= LIMITS.fields) return e;
  const remaining = LIMITS.total - embedSize(e) - name.length;
  if (remaining < 20) return e;
  e.addFields({
    name: truncate(name, LIMITS.fieldName),
    value: truncate(value, Math.min(LIMITS.fieldValue, remaining)),
    inline,
  });
  return e;
}

export const relTime = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;
export const absTime = (ms: number) => `<t:${Math.floor(ms / 1000)}:f>`;
