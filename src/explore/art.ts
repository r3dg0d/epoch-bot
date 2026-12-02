/**
 * Illustrations packaged in assets/explore. Every image is an original EPOCH illustration; none reproduces a
 * period artifact. `alt` becomes the attachment description and `caption` is shown under the card so the
 * provenance stays visible even when the image is not.
 */
export interface Art {
  alt: string;
  caption: string;
}

const illustration = (subject: string) => `EPOCH illustration · ${subject} · not a period artifact`;

export const ART = {
  'harbor-grid': {
    alt: 'Solar panels on apartment roofs overlook Harbor City’s lit train line and bay at dusk.',
    caption: 'EPOCH illustration · fictional Harbor City',
  },
  futurama: {
    alt: 'An imagined 1939 fair diorama shows small cars moving past stepped towers on stacked highways.',
    caption: illustration('inspired by the 1939 Futurama model'),
  },
  reservoir: {
    alt: 'A half-empty reservoir in dry hills, with pale rings on the banks marking where the water used to reach.',
    caption: illustration('fictional Riverbend reservoir'),
  },
  heatisland: {
    alt: 'A city street split in two: one side shaded by trees and grass, the other bare pavement with rising heat haze.',
    caption: illustration('fictional city of Calder'),
  },
  waterfront: {
    alt: 'A city behind a low seawall, a strip of marsh grass, and houses on stilts beside rising grey water.',
    caption: illustration('fictional Saltmouth waterfront'),
  },
  nightsky: {
    alt: 'An observatory dome on a dark ridge under a starry sky crossed by several straight satellite streaks.',
    caption: illustration('fictional Cerro Alto observatory'),
  },
  movingwalk: {
    alt: 'Visitors stand on a raised wooden platform that carries them past fair pavilions; arrows show it moving.',
    caption: illustration('imagining the 1900 Paris moving sidewalk'),
  },
  kitchen: {
    alt: 'A pastel kitchen counter with built-in appliances and a wall panel of coloured push buttons.',
    caption: illustration('imagining a 1950s kitchen of tomorrow'),
  },
  memex: {
    alt: 'A wooden desk with two side-by-side reading screens; a red line links a passage on one to a passage on the other.',
    caption: illustration('imagining Vannevar Bush’s memex'),
  },
  wheel: {
    alt: 'A spoked wheel-shaped space station orbiting above the curve of a blue Earth against black space.',
    caption: illustration('imagining the 1952 Collier’s wheel station'),
  },
  pods: {
    alt: 'Two small orange driverless pods travel along a slender elevated guideway above a pale city.',
    caption: illustration('imagining personal rapid transit'),
  },
  dome: {
    alt: 'A transparent geodesic dome arches over a city skyline, with birds flying above it.',
    caption: illustration('imagining a domed city'),
  },
} as const satisfies Record<string, Art>;

export type ArtKey = keyof typeof ART;
export const isArtKey = (key: string): key is ArtKey => Object.hasOwn(ART, key);
