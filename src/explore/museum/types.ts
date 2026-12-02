import type { ArtKey } from '../art.js';

export const GALLERIES = {
  cities: { title: 'Cities & streets', blurb: 'Highways, moving sidewalks and towers in the sky.' },
  home: {
    title: 'Home & work',
    blurb: 'Push-button kitchens, paperless offices and the commute that vanished.',
  },
  comms: { title: 'Communication', blurb: 'Seeing, reading and talking at a distance.' },
  space: { title: 'Space & exploration', blurb: 'Wheels in orbit, bases on the Moon and hotels in the sky.' },
  transport: { title: 'Transport', blurb: 'Pods, monorails, atomic cars and tubes across continents.' },
  environment: {
    title: 'Energy & environment',
    blurb: 'Sun-powered houses, undersea homes and domed cities.',
  },
} as const;

export type GalleryKey = keyof typeof GALLERIES;

export interface Exhibit {
  key: string;
  gallery: GalleryKey;
  title: string;
  /** The object on display, who made it, when, and its archival record. */
  artifact: { name: string; creator: string; date: string; record: string };
  /** Historical setting and the vision itself. */
  vision: string;
  /** A concrete question answerable from what the visitor has read. */
  question: { prompt: string; options: readonly [string, string]; answer: 0 | 1; explain: string };
  /** What arrived roughly as imagined. */
  arrived: string;
  /** What arrived, but in a different form. */
  different: string;
  /** The assumption that explains the difference. */
  assumption: string;
  /** Sources for the real-world outcome. */
  outcome: readonly [string, ...string[]];
  art?: ArtKey;
}
