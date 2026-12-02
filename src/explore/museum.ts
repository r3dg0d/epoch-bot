import { ART } from './art.js';
import type { Catalog } from './catalog.js';
import { EXHIBITS } from './museum/exhibits.js';
import { GALLERIES, type Exhibit, type GalleryKey } from './museum/types.js';
import { neighbours, palette, type Page } from './page.js';

export const MUSEUM_HOME = 'm1';
const START_HERE = 'futurama';

const byKey = new Map(EXHIBITS.map((e) => [e.key, e]));
const galleryKeys = Object.keys(GALLERIES) as GalleryKey[];
const galleryPage = (key: GalleryKey) => `m1g-${key}`;
const exhibitPage = (key: string) => `${MUSEUM_HOME}-${key}`;
const inGallery = (key: GalleryKey) => EXHIBITS.filter((e) => e.gallery === key);
const LETTERS = ['a', 'b'] as const;

export const museumCatalog: Catalog = {
  name: 'The Futures Museum',
  home: MUSEUM_HOME,
  surprise: `${MUSEUM_HOME}-rnd`,
  resume: `${MUSEUM_HOME}-cont`,
  startHere: exhibitPage(START_HERE),
  groups: galleryKeys.map((k) => ({ key: k, ...GALLERIES[k], page: galleryPage(k) })),
  entries: EXHIBITS.map((e) => ({
    key: e.key,
    title: e.title,
    group: e.gallery,
    blurb: `${e.artifact.date} · ${e.artifact.creator}`,
    page: exhibitPage(e.key),
    tags: e.artifact.name,
  })),
};

const base = { series: 'The Futures Museum', color: palette.museum };

function exhibitView(item: Exhibit): Page {
  const id = exhibitPage(item.key);
  return {
    ...base,
    series: `The Futures Museum · ${GALLERIES[item.gallery].title}`,
    title: item.title,
    description: `**${item.artifact.name}**\n${item.artifact.creator} · ${item.artifact.date}\n\n${item.vision}`,
    fields: [
      {
        name: 'Before the reveal',
        value: `${item.question.prompt}\n**A.** ${item.question.options[0]}\n**B.** ${item.question.options[1]}`,
      },
      {
        name: 'Archival record',
        value: item.art
          ? `${item.artifact.record}\nThe image here is a modern illustration, not the artifact.`
          : item.artifact.record,
      },
    ],
    ...(item.art ? { art: item.art } : {}),
    actions: [
      { label: 'A', target: `${id}-a`, tone: 'primary' },
      { label: 'B', target: `${id}-b`, tone: 'primary' },
      { label: 'Skip to the reveal', target: `${id}-reveal` },
      { label: 'Gallery', target: galleryPage(item.gallery) },
    ],
  };
}

function reveal(item: Exhibit, guess?: 0 | 1): Page {
  const list = inGallery(item.gallery);
  const { next } = neighbours(list, list.indexOf(item));
  const q = item.question;
  const verdict =
    guess === undefined
      ? ''
      : `You chose **${LETTERS[guess].toUpperCase()}. ${q.options[guess]}** ${guess === q.answer ? 'That matches the record.' : `The record points to **${LETTERS[q.answer].toUpperCase()}. ${q.options[q.answer]}**`}\n`;
  return {
    ...base,
    series: `The Futures Museum · ${GALLERIES[item.gallery].title}`,
    title: `${item.title} · the reveal`,
    description: `${verdict}${q.explain}`,
    fields: [
      { name: 'What arrived', value: item.arrived },
      { name: 'What arrived in a different form', value: item.different },
      { name: 'The assumption that aged poorly', value: item.assumption },
      { name: 'Records', value: [item.artifact.record, ...item.outcome].join('\n') },
    ],
    ...(item.art ? { footer: ART[item.art].caption } : {}),
    actions: [
      { label: 'Next exhibit', target: exhibitPage(next.key), tone: 'primary' },
      { label: 'Revisit the vision', target: exhibitPage(item.key) },
      { label: 'Surprise me', target: museumCatalog.surprise },
      { label: 'Gallery', target: galleryPage(item.gallery) },
      { label: 'All galleries', target: MUSEUM_HOME },
    ],
  };
}

export function museumPage(id: string): Page | undefined {
  if (id === MUSEUM_HOME)
    return {
      ...base,
      title: 'The futures people once expected',
      description: `Each exhibit opens with a real object: a fair model, a magazine spread, a prototype. Read the vision, answer one question, then reveal what actually happened.\n\n**${EXHIBITS.length} exhibits** in six galleries. New here? Start with GM’s 1939 Futurama.`,
      fields: galleryKeys.map((k) => ({
        name: `${GALLERIES[k].title} · ${inGallery(k).length}`,
        value: GALLERIES[k].blurb,
        inline: true,
      })),
      actions: [
        { label: 'Start here: Futurama', target: exhibitPage(START_HERE), tone: 'primary' },
        { label: 'Surprise me', target: museumCatalog.surprise },
        { label: 'Continue where you left off', target: museumCatalog.resume },
      ],
      menu: {
        placeholder: 'Enter a gallery',
        options: galleryKeys.map((k) => ({
          label: `${GALLERIES[k].title} · ${inGallery(k).length} exhibits`,
          description: GALLERIES[k].blurb,
          target: galleryPage(k),
        })),
      },
    };
  const gallery = galleryKeys.find((k) => galleryPage(k) === id);
  if (gallery) {
    const list = inGallery(gallery);
    return {
      ...base,
      title: GALLERIES[gallery].title,
      description: `${GALLERIES[gallery].blurb}\n\n${list.map((e) => `**${e.title}** · ${e.artifact.date}${e.art ? ' · illustrated' : ''}`).join('\n')}`,
      actions: [
        { label: 'First exhibit', target: exhibitPage(list[0]!.key), tone: 'primary' },
        { label: 'All galleries', target: MUSEUM_HOME },
        { label: 'Surprise me', target: museumCatalog.surprise },
      ],
      menu: {
        placeholder: 'Choose an exhibit',
        options: list.map((e) => ({
          label: e.title,
          description: `${e.artifact.date} · ${e.artifact.creator}`,
          target: exhibitPage(e.key),
        })),
      },
    };
  }
  const match = /^m1-([a-z0-9]+)(?:-(a|b|reveal))?$/.exec(id);
  const item = match ? byKey.get(match[1]!) : undefined;
  if (!match || !item) return;
  if (!match[2]) return exhibitView(item);
  return reveal(item, match[2] === 'reveal' ? undefined : (LETTERS.indexOf(match[2] as 'a') as 0 | 1));
}
