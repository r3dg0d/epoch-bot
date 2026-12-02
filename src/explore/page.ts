import type { ArtKey } from './art.js';

export interface Action {
  label: string;
  target: string;
  tone?: 'primary';
}

export interface MenuOption {
  label: string;
  description?: string;
  target: string;
}

export interface Field {
  name: string;
  value: string;
  inline?: boolean;
}

export interface Page {
  series: string;
  color: number;
  title: string;
  description: string;
  fields?: readonly Field[];
  actions: readonly Action[];
  /** A single "jump to" select menu rendered under the buttons. */
  menu?: { placeholder: string; options: readonly MenuOption[] };
  art?: ArtKey;
  footer?: string;
}

export const palette = { fork: 0x46cbd4, evidence: 0xbd9cf3, lineage: 0x62d3a2, museum: 0xe6b86b };
export const source = (label: string, url: string) => `[${label}](${url})`;

/** Split a list of lines into embed fields that each stay under Discord's 1,024-character value limit. */
export function listFields(name: string, lines: readonly string[], limit = 1000): Field[] {
  const fields: Field[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (current.length && [...current, line].join('\n').length > limit) {
      fields.push({ name: fields.length ? `${name} (cont.)` : name, value: current.join('\n') });
      current = [];
    }
    current.push(line);
  }
  if (current.length)
    fields.push({ name: fields.length ? `${name} (cont.)` : name, value: current.join('\n') });
  return fields;
}

/** Previous / next helpers for walking a list of entries in order. */
export function neighbours<T>(items: readonly T[], index: number) {
  return {
    prev: items[(index - 1 + items.length) % items.length]!,
    next: items[(index + 1) % items.length]!,
  };
}
