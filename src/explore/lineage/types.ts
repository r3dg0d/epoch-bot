export const COLLECTIONS = {
  energy: { title: 'Energy & materials', blurb: 'Turning light, heat and chemistry into useful power.' },
  computing: { title: 'Computing', blurb: 'From switches to processors, storage, screens and secrets.' },
  comms: { title: 'Communication', blurb: 'How signals learned to travel farther, faster and cheaper.' },
  instruments: { title: 'Instruments', blurb: 'Tools that let us measure what our senses cannot.' },
  transport: {
    title: 'Transport & navigation',
    blurb: 'Moving people and goods, and knowing where they are.',
  },
  infrastructure: { title: 'Everyday infrastructure', blurb: 'The systems you only notice when they stop.' },
} as const;

export type CollectionKey = keyof typeof COLLECTIONS;

/**
 * dependency — documented: the later work used the earlier result directly.
 * influence — conceptual: the idea shaped the later work without a direct technical dependency.
 * parallel — developed independently around the same time, or a competing approach.
 */
export type EdgeKind = 'dependency' | 'influence' | 'parallel';

export interface Edge {
  /** A milestone key in the same tree, or `tree_milestone` for another tree. */
  to: string;
  kind: EdgeKind;
  /** A few words shown on the button, e.g. "Needed: the junction". */
  label: string;
}

export interface Milestone {
  date: string;
  title: string;
  /** What happened. */
  account: string;
  /** What it inherited from earlier work. */
  inherited: string;
  /** What it made possible. */
  enabled: string;
  links: readonly [string, ...string[]];
  edges: readonly Edge[];
  /** Side paths: parallel developments and false starts. Trunk milestones leave this unset. */
  branch?: 'parallel' | 'false start' | 'side branch';
}

export interface Tree {
  key: string;
  name: string;
  collection: CollectionKey;
  /** The specific question the tree answers. */
  question: string;
  summary: string;
  /** Main-line milestone keys in order. */
  trunk: readonly string[];
  nodes: Readonly<Record<string, Milestone>>;
}
