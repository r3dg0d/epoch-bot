import type { ArtKey } from '../art.js';
import { palette, type Field, type Page } from '../page.js';

export const FORK_HOME = 'f0';

export interface ForkOption {
  /** Stable lowercase code used in page IDs. */
  code: string;
  label: string;
  cost: number;
  /** What the option plainly offers. */
  promise: string;
  /** The visible cost beyond money. */
  downside: string;
  /** Hide the option when an earlier choice makes it meaningless. */
  requires?: (prior: readonly string[]) => boolean;
}

export interface ForkStep {
  heading: string;
  /** The situation before this decision. For later steps this carries the new development. */
  brief: (prior: readonly string[]) => string;
  options: readonly ForkOption[];
}

export interface ForkCondition {
  key: string;
  label: string;
}

export interface ForkRun {
  /** One primary value per condition, in the same order as `conditions`. */
  values: readonly number[];
  /** Extra lines shown under each condition's result. */
  lines?: readonly (readonly string[])[];
}

export interface ForkReport {
  ending: string;
  gained: string;
  vulnerable: string;
  driver: string;
}

export interface Scenario {
  /** Page-ID prefix, e.g. `f2`. */
  id: string;
  /** Stable key accepted by the slash-command option. */
  slug: string;
  group: string;
  title: string;
  short: string;
  domain: string;
  hook: string;
  intro: string;
  budget: number;
  unit: string;
  steps: readonly ForkStep[];
  conditions: readonly ForkCondition[];
  metric: { name: string; unit: string; better: 'lower' | 'higher'; digits?: number };
  run: (plan: readonly string[]) => ForkRun;
  report: (plan: readonly string[], run: ForkRun) => ForkReport;
  endings: Readonly<Record<string, string>>;
  model: { mechanics: string; inputs: string; leftOut: string; sources: readonly string[] };
  art?: ArtKey;
  /** A real-world forecast the scenario points to: keywords match open questions, idea suggests one. */
  forecast?: { keywords: readonly string[]; idea: string };
}

const VIEWS = ['compare', 'model'] as const;
type View = (typeof VIEWS)[number];

export const optionAt = (s: Scenario, step: number, code: string) =>
  s.steps[step]?.options.find((o) => o.code === code);

export const spent = (s: Scenario, plan: readonly string[]) =>
  plan.reduce((sum, code, step) => sum + (optionAt(s, step, code)?.cost ?? 0), 0);

/** Options a player may pick at the next step, given the budget and earlier choices. */
export function available(s: Scenario, prior: readonly string[]) {
  const step = s.steps[prior.length];
  if (!step) return [];
  const left = s.budget - spent(s, prior);
  return step.options.filter((o) => o.cost <= left && (o.requires?.(prior) ?? true));
}

export function isValidPlan(s: Scenario, plan: readonly string[]) {
  return plan.every((code, step) => available(s, plan.slice(0, step)).some((o) => o.code === code));
}

/** Every complete, affordable plan in the scenario. */
export function allPlans(s: Scenario, prior: readonly string[] = []): string[][] {
  if (prior.length === s.steps.length) return [[...prior]];
  return available(s, prior).flatMap((o) => allPlans(s, [...prior, o.code]));
}

export const planLabel = (s: Scenario, plan: readonly string[]) =>
  plan.map((code, step) => optionAt(s, step, code)?.label ?? code).join(' → ');

export function formatValue(s: Scenario, value: number) {
  const digits = s.metric.digits ?? 1;
  return `${Number(value.toFixed(digits)).toLocaleString('en-US')} ${s.metric.unit}`.trim();
}

const better = (s: Scenario, a: number, b: number) => (s.metric.better === 'lower' ? a < b : a > b);

export function parseForkId(s: Scenario, id: string) {
  if (id !== s.id && !id.startsWith(`${s.id}-`)) return;
  const tokens = id === s.id ? [] : id.slice(s.id.length + 1).split('-');
  const view = VIEWS.find((v) => v === tokens.at(-1));
  if (view) tokens.pop();
  if (tokens.length > s.steps.length || !isValidPlan(s, tokens)) return;
  if (view === 'compare' && tokens.length !== s.steps.length) return;
  return { plan: tokens, view };
}

export const planId = (s: Scenario, plan: readonly string[], view?: View) =>
  [s.id, ...plan, ...(view ? [view] : [])].join('-');

function counterfactuals(s: Scenario, plan: readonly string[]) {
  const out: string[][] = [];
  plan.forEach((code, step) => {
    for (const option of s.steps[step]!.options) {
      if (option.code === code) continue;
      const candidate = [...plan.slice(0, step), option.code];
      if (!isValidPlan(s, candidate)) continue;
      // Keep later choices where they remain affordable; otherwise fall back to the first one that is.
      for (let later = step + 1; later < plan.length; later++) {
        const keep = available(s, candidate).find((o) => o.code === plan[later]);
        const fallback = keep ?? available(s, candidate)[0];
        if (!fallback) break;
        candidate.push(fallback.code);
      }
      if (candidate.length === plan.length) out.push(candidate);
    }
  });
  return out;
}

const resultLine = (s: Scenario, values: readonly number[]) =>
  s.conditions.map((c, i) => `${c.label} **${formatValue(s, values[i]!)}**`).join(' · ');

export function bestByCondition(s: Scenario) {
  const plans = allPlans(s).map((plan) => ({ plan, values: s.run(plan).values }));
  return s.conditions.map((condition, index) => {
    let best = plans[0]!;
    for (const candidate of plans) {
      const a = candidate.values[index]!;
      const b = best.values[index]!;
      // Ties go to the cheaper plan.
      if (better(s, a, b) || (a === b && spent(s, candidate.plan) < spent(s, best.plan))) best = candidate;
    }
    return { condition, plan: best.plan, value: best.values[index]! };
  });
}

export function scenarioPage(s: Scenario, id: string): Page | undefined {
  const parsed = parseForkId(s, id);
  if (!parsed) return;
  const { plan, view } = parsed;
  const base = { series: `Future Fork · ${s.short}`, color: palette.fork };
  const start = s.id;
  const used = spent(s, plan);
  const left = s.budget - used;
  const complete = plan.length === s.steps.length;
  const here = planId(s, plan);

  if (view === 'model')
    return {
      ...base,
      title: 'How the model works',
      description: `**${s.title}** is fictional. Its numbers are invented to make one trade-off visible, and the model is deterministic: the same plan always gives the same result.`,
      fields: [
        { name: 'Mechanics', value: s.model.mechanics },
        { name: 'Invented inputs', value: s.model.inputs },
        { name: 'What it leaves out', value: s.model.leftOut },
        { name: 'Real-world background', value: s.model.sources.join('\n') },
      ],
      actions: [
        { label: complete ? 'Back to your result' : 'Back to the decision', target: here, tone: 'primary' },
        ...(plan.length ? [{ label: 'Replay from the start', target: start }] : []),
      ],
    };

  if (view === 'compare') {
    const mine = s.run(plan).values;
    const fields: Field[] = [
      { name: `Your plan · ${planLabel(s, plan)}`, value: resultLine(s, mine) },
      ...counterfactuals(s, plan).map((alt) => ({
        name: `If instead · ${planLabel(s, alt)}`,
        value: `${resultLine(s, s.run(alt).values)}\n${spent(s, alt)}/${s.budget} ${s.unit}`,
      })),
      {
        name: 'Best plan under each condition',
        value: bestByCondition(s)
          .map(
            ({ condition, plan: best, value }) =>
              `**${condition.label}** · ${planLabel(s, best)} (${formatValue(s, value)})`,
          )
          .join('\n'),
      },
    ];
    return {
      ...base,
      title: 'Same conditions, different plan',
      description: `Each row changes one of your decisions and replays the same test conditions. ${s.metric.better === 'lower' ? 'Lower' : 'Higher'} ${s.metric.name.toLowerCase()} is better.`,
      fields,
      actions: [
        { label: 'Back to your result', target: here, tone: 'primary' },
        { label: 'Replay from the start', target: start },
      ],
    };
  }

  if (complete) {
    const run = s.run(plan);
    const report = s.report(plan, run);
    return {
      ...base,
      title: s.endings[report.ending] ?? report.ending,
      description: `**${planLabel(s, plan)}**\nSpent ${used}/${s.budget} ${s.unit}. The table shows ${s.metric.name.toLowerCase()} under each test condition.`,
      fields: [
        ...s.conditions.map((condition, index) => ({
          name: condition.label,
          value: [`**${formatValue(s, run.values[index]!)}**`, ...(run.lines?.[index] ?? [])].join('\n'),
          inline: true,
        })),
        { name: 'What you gained', value: report.gained },
        { name: 'Still vulnerable', value: report.vulnerable },
        { name: 'The assumption that decided it', value: report.driver },
      ],
      actions: [
        { label: 'Compare other plans', target: planId(s, plan, 'compare'), tone: 'primary' },
        { label: 'How the model works', target: planId(s, plan, 'model') },
        { label: 'Change last decision', target: planId(s, plan.slice(0, -1)) },
        { label: 'Replay', target: start },
        { label: 'All scenarios', target: FORK_HOME },
      ],
    };
  }

  const step = s.steps[plan.length]!;
  const options = available(s, plan);
  return {
    ...base,
    title: plan.length ? step.heading : s.title,
    description: plan.length
      ? `${step.brief(plan)}\n\n**So far:** ${planLabel(s, plan)} · ${left} ${s.unit} left`
      : `${s.intro}\n\n${step.brief(plan)}`,
    fields: [
      ...(plan.length ? [] : [{ name: step.heading, value: `You have **${s.budget} ${s.unit}** to spend.` }]),
      ...step.options
        .filter((o) => o.requires?.(plan) ?? true)
        .map((o) => ({
          name: `${o.label} · ${o.cost ? `${o.cost} ${s.unit}` : 'free'}${o.cost > left ? ' · over budget' : ''}`,
          value: `${o.promise}\n**Downside:** ${o.downside}`,
        })),
    ],
    ...(plan.length || !s.art ? {} : { art: s.art }),
    actions: [
      ...options.map((o) => ({
        label: o.label,
        target: planId(s, [...plan, o.code]),
        tone: 'primary' as const,
      })),
      ...(plan.length
        ? [{ label: 'Undo last choice', target: planId(s, plan.slice(0, -1)) }]
        : [{ label: 'How the model works', target: planId(s, [], 'model') }]),
      { label: 'All scenarios', target: FORK_HOME },
    ],
  };
}
