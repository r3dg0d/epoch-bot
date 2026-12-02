export const SKILLS = {
  rel: {
    title: 'Relative vs absolute',
    blurb: 'A big percentage can describe a small amount, and a small one a big amount.',
    tip: 'Ask: a percentage of what? Then find the actual starting and ending numbers.',
  },
  cause: {
    title: 'Correlation vs cause',
    blurb: 'Two things moving together is the start of an argument, not the end.',
    tip: 'Ask what else could move both, and whether the study assigned anything.',
  },
  bench: {
    title: 'Benchmarks vs reality',
    blurb: 'A lab test or leaderboard measures one setting. Daily life is another.',
    tip: 'Ask how the test conditions differ from the way people actually use it.',
  },
  proxy: {
    title: 'Proxies vs outcomes',
    blurb: 'A stand-in measurement can improve while the thing you care about does not.',
    tip: 'Name the outcome you care about, then check what was actually counted.',
  },
  sample: {
    title: 'Small or skewed samples',
    blurb: 'Few cases or the wrong cases can make noise look like a pattern.',
    tip: 'Ask how many cases there were and how they were chosen.',
  },
  base: {
    title: 'Baselines & timeframes',
    blurb: 'The starting point and the window can flip a trend.',
    tip: 'Ask why the comparison starts where it does, and what a longer window shows.',
  },
  error: {
    title: 'Uncertainty & precision',
    blurb: 'Every measurement has a range. A single sharp number can hide it.',
    tip: 'Look for the error bar, the range or the confidence level behind the number.',
  },
  instr: {
    title: 'What was measured',
    blurb: 'An instrument records one physical quantity. Everything else is inference.',
    tip: 'Ask what the sensor physically recorded before reading the interpretation.',
  },
} as const;

export type SkillKey = keyof typeof SKILLS;

export interface Answer {
  text: string;
  /** What the answer gets right, or why it is tempting. */
  right: string;
  /** Where its inference goes too far. For the best answer: where to stop. */
  far: string;
}

export interface EvidenceCase {
  key: string;
  skill: SkillKey;
  field: string;
  level: 1 | 2 | 3;
  title: string;
  /** An authentic published headline, quoted exactly, with its link. */
  headline: { text: string; outlet: string; url: string };
  /** A claim EPOCH wrote for the exercise. */
  claim: string;
  clues: readonly [string, string, string];
  hint: string;
  answers: readonly [Answer, Answer, Answer];
  correct: 0 | 1 | 2;
  /** The measurement, figure or design choice that settles the case. */
  decisive: string;
  corrected: string;
  sources: readonly [string, ...string[]];
}
