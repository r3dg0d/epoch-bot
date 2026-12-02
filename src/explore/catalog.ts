/** The shared shape every explore catalog exposes to slash commands, autocomplete and validation. */
export interface CatalogEntry {
  /** Stable key accepted by the slash-command option. */
  key: string;
  title: string;
  group: string;
  /** One line of context shown in menus and autocomplete (≤ 100 characters). */
  blurb: string;
  /** Page ID that opens the entry. */
  page: string;
  /** Extra words that should match in autocomplete. */
  tags?: string;
}

export interface CatalogGroup {
  key: string;
  title: string;
  blurb: string;
  page: string;
}

export interface Catalog {
  name: string;
  home: string;
  /** Page alias resolved to a random entry at click time. */
  surprise: string;
  /** Page alias resolved to the member's next unfinished entry at click time. */
  resume: string;
  startHere: string;
  groups: readonly CatalogGroup[];
  entries: readonly CatalogEntry[];
}

export const SURPRISE = 'surprise';

/** Resolve a slash-command value (entry key, group key, surprise, or free text) to a page ID. */
export function resolveSelection(catalog: Catalog, raw?: string | null): { page: string; missed?: string } {
  const value = raw?.trim().toLowerCase();
  if (!value) return { page: catalog.home };
  if (value === SURPRISE) return { page: catalog.surprise };
  const entry =
    catalog.entries.find((e) => e.key === value) ??
    catalog.entries.find((e) => e.title.toLowerCase() === value);
  if (entry) return { page: entry.page };
  const group = catalog.groups.find((g) => g.key === value || `group:${g.key}` === value);
  if (group) return { page: group.page };
  const matches = search(catalog, value);
  if (matches.length === 1 && matches[0]!.kind === 'entry') return { page: matches[0]!.page };
  return { page: catalog.home, missed: raw!.trim() };
}

interface Match {
  kind: 'entry' | 'group' | 'surprise';
  name: string;
  value: string;
  page: string;
}

function search(catalog: Catalog, query: string): Match[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groupTitle = new Map(catalog.groups.map((g) => [g.key, g.title]));
  const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  return [
    ...catalog.groups
      .filter((g) => hit(`${g.title} ${g.blurb}`))
      .map((g) => ({
        kind: 'group' as const,
        name: `Browse · ${g.title}`,
        value: `group:${g.key}`,
        page: g.page,
      })),
    ...catalog.entries
      .filter((e) => hit(`${e.title} ${e.blurb} ${groupTitle.get(e.group) ?? ''} ${e.tags ?? ''} ${e.key}`))
      .map((e) => ({
        kind: 'entry' as const,
        name: `${e.title} · ${groupTitle.get(e.group) ?? ''}`,
        value: e.key,
        page: e.page,
      })),
  ];
}

/** Autocomplete choices: Surprise me and the collections first, then matching entries. Max 25. */
export function autocompleteChoices(catalog: Catalog, query: string) {
  const q = query.trim();
  const surprise = {
    kind: 'surprise' as const,
    name: 'Surprise me',
    value: SURPRISE,
    page: catalog.surprise,
  };
  const found = q
    ? search(catalog, q)
    : [
        surprise,
        ...search(catalog, '').filter((m) => m.kind === 'group'),
        ...search(catalog, '').filter((m) => m.kind === 'entry'),
      ];
  return found.slice(0, 25).map(({ name, value }) => ({ name: name.slice(0, 100), value }));
}
