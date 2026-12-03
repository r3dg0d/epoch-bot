import { decodeEntities, stripHtml } from '../research/sources/text.js';

/** Readable text and title from an HTML page: prefers <article>/<main>, drops scripts, nav and boilerplate. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities(
    (
      /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ??
      /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ??
      ''
    ).trim(),
  ).replace(/\s+/g, ' ');
  let body =
    /<article[\s\S]*?<\/article>/i.exec(html)?.[0] ??
    /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ??
    /<body[\s\S]*?<\/body>/i.exec(html)?.[0] ??
    html;
  body = body
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|section|li|h[1-6]|tr|blockquote|pre)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n');
  const text = stripHtml(body)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}
