import type { Catalog } from './catalog.js';
import { FORK_HOME, parseForkId, scenarioPage, type Scenario } from './fork/engine.js';
import { harbor } from './fork/harbor.js';
import { SCENARIOS } from './fork/scenarios.js';
import { palette, type Page } from './page.js';

export { FORK_HOME } from './fork/engine.js';
export { harborOutcomes } from './fork/harbor.js';

const GROUPS = [
  { key: 'energy', title: 'Energy & climate', blurb: 'Power, heat, water and the materials behind them.' },
  {
    key: 'networks',
    title: 'Cities & networks',
    blurb: 'Trains, cables, food and the equipment a city runs on.',
  },
  { key: 'horizons', title: 'Long horizons', blurb: 'Coasts, rivers, archives and the night sky.' },
] as const;

export const scenarios: readonly Scenario[] = [harbor, ...SCENARIOS];
const byId = new Map(scenarios.map((s) => [s.id, s]));
const groupPage = (key: string) => `${FORK_HOME}g-${key}`;

export const forkCatalog: Catalog = {
  name: 'Future Fork',
  home: FORK_HOME,
  surprise: `${FORK_HOME}-rnd`,
  resume: `${FORK_HOME}-cont`,
  startHere: harbor.id,
  groups: GROUPS.map((g) => ({ ...g, page: groupPage(g.key) })),
  entries: scenarios.map((s) => ({
    key: s.slug,
    title: s.title,
    group: s.group,
    blurb: s.hook,
    page: s.id,
    tags: s.domain,
  })),
};

const base = { series: 'Future Fork', color: palette.fork };
const line = (s: Scenario) => `**${s.title}** · ${s.domain}\n${s.hook}`;

export function forkPage(id: string): Page | undefined {
  if (id === FORK_HOME)
    return {
      ...base,
      title: 'Choose a future to steer',
      description:
        'Each scenario is a short strategy game in a fictional place. Make two or three decisions on a fixed budget, react to news that arrives halfway, then test your plan and replay the road not taken.\n\nNew here? **Start with Harbor City**. It takes about two minutes.',
      fields: GROUPS.map((g) => ({
        name: g.title,
        value: scenarios
          .filter((s) => s.group === g.key)
          .map((s) => `**${s.title}** · ${s.domain}`)
          .join('\n'),
      })),
      actions: [
        { label: 'Start here: Harbor City', target: harbor.id, tone: 'primary' },
        { label: 'Surprise me', target: forkCatalog.surprise },
        { label: 'Continue where you left off', target: forkCatalog.resume },
        ...GROUPS.map((g) => ({ label: g.title, target: groupPage(g.key) })),
      ],
      menu: {
        placeholder: 'Jump to a scenario',
        options: scenarios.map((s) => ({ label: s.title, description: s.hook, target: s.id })),
      },
    };
  const group = GROUPS.find((g) => groupPage(g.key) === id);
  if (group) {
    const list = scenarios.filter((s) => s.group === group.key);
    return {
      ...base,
      title: group.title,
      description: `${group.blurb}\n\n${list.map(line).join('\n\n')}`,
      actions: [
        ...list.map((s) => ({ label: s.short, target: s.id, tone: 'primary' as const })),
        { label: 'All scenarios', target: FORK_HOME },
      ],
    };
  }
  const scenario = byId.get(/^f\d+/.exec(id)?.[0] ?? '');
  return scenario ? scenarioPage(scenario, id) : undefined;
}

/** The scenario and ending a completed plan reached, for progress tracking. */
export function forkEnding(id: string): { scenario: Scenario; ending: string } | undefined {
  const scenario = byId.get(/^f\d+/.exec(id)?.[0] ?? '');
  if (!scenario) return;
  const parsed = parseForkId(scenario, id);
  if (!parsed || parsed.view || parsed.plan.length !== scenario.steps.length) return;
  return { scenario, ending: scenario.report(parsed.plan, scenario.run(parsed.plan)).ending };
}
