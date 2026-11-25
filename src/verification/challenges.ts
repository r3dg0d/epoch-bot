import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export type ChallengeKind = 'visual' | 'text';

export interface GeneratedChallenge {
  kind: ChallengeKind;
  prompt: string;
  /** Button options for visual challenges (emoji + accessible label). */
  options?: Array<{ emoji: string; label: string }>;
  /** The correct answer — hashed before storage, never persisted or logged in plain text. */
  answer: string;
}

const SYMBOLS: Array<{ emoji: string; label: string }> = [
  { emoji: '🚀', label: 'rocket' },
  { emoji: '🧬', label: 'DNA helix' },
  { emoji: '🛰\ufe0f', label: 'satellite' },
  { emoji: '🔭', label: 'telescope' },
  { emoji: '🤖', label: 'robot' },
  { emoji: '🧠', label: 'brain' },
  { emoji: '🌌', label: 'galaxy' },
  { emoji: '⚛\ufe0f', label: 'atom' },
  { emoji: '🔬', label: 'microscope' },
  { emoji: '🪐', label: 'ringed planet' },
  { emoji: '💡', label: 'light bulb' },
  { emoji: '🧪', label: 'test tube' },
];

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
const PHRASES = [
  'build the future together',
  'evidence before excitement',
  'curiosity drives discovery',
  'the next epoch begins',
  'question every assumption',
  'science advances through doubt',
];
const ORDINALS = ['first', 'second', 'third', 'fourth'];

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Visual: choose the named symbol among five shuffled buttons (each button also carries a text label
 * for screen readers). Text (accessible alternative, no imagery): a short arithmetic or word question
 * answered in a modal. All randomness comes from the CSPRNG.
 */
export function generateChallenge(kind: ChallengeKind): GeneratedChallenge {
  if (kind === 'visual') {
    const options = shuffle(SYMBOLS).slice(0, 5);
    const correct = randomInt(options.length);
    return {
      kind,
      prompt: `Press the button showing the **${options[correct]!.label}**.`,
      options,
      answer: String(correct),
    };
  }
  if (randomInt(2) === 0) {
    const a = randomInt(2, 10);
    const b = randomInt(1, 10);
    const add = randomInt(2) === 0 || b > a;
    const result = add ? a + b : a - b;
    return {
      kind,
      prompt: `What is ${NUMBER_WORDS[a]} ${add ? 'plus' : 'minus'} ${NUMBER_WORDS[b]}? Answer with digits.`,
      answer: String(result),
    };
  }
  const phrase = PHRASES[randomInt(PHRASES.length)]!;
  const words = phrase.split(' ');
  const idx = randomInt(Math.min(words.length, ORDINALS.length));
  return { kind, prompt: `Type the ${ORDINALS[idx]} word of this phrase: “${phrase}”.`, answer: words[idx]! };
}

export function normalizeAnswer(a: string): string {
  return a
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}-]/gu, '');
}

export function hashAnswer(answer: string, salt: string): string {
  return createHmac('sha256', salt).update(normalizeAnswer(answer)).digest('hex');
}

export function newSalt(): string {
  return randomBytes(16).toString('hex');
}

export function newChallengeId(): string {
  return randomBytes(12).toString('base64url');
}

export function answerMatches(given: string, storedHash: string, salt: string): boolean {
  const a = Buffer.from(hashAnswer(given, salt), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
