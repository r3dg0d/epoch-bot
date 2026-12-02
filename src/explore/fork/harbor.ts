import { source } from '../page.js';
import type { ForkRun, Scenario } from './engine.js';

/**
 * Harbor City: a small district grid with strong rooftop solar and limited feeders.
 * Units are MWh per six-hour block. All inputs are invented for the exercise.
 */
const IMPORT_LIMIT = 18;
const HEAT_EVENING_LIMIT = 20;
const BATTERY_MWH = 10;
const ROUND_TRIP = 0.85;
const HEAT_SHIFT_SHARE = 0.5;
const [NIGHT, , AFTERNOON, EVENING] = [0, 1, 2, 3] as const;

export const harborDays = [
  { label: 'Clear day', load: [12, 18, 20, 27], solar: [0, 12, 30, 2], eveningLimit: Infinity, shift: 1 },
  {
    label: 'Heat wave',
    load: [14, 20, 24, 31],
    solar: [0, 12, 31, 2],
    eveningLimit: HEAT_EVENING_LIMIT,
    shift: HEAT_SHIFT_SHARE,
  },
  { label: 'Smoky day', load: [12, 18, 21, 27], solar: [0, 4, 9, 1], eveningLimit: Infinity, shift: 1 },
] as const;

export interface HarborDay {
  label: string;
  unmet: number;
  batteryOutput: number;
  emergency: number;
  unusedSolar: number;
}

const round = (x: number) => Math.round(x * 100) / 100;

export function harborOutcomes(first?: string, second?: string): HarborDay[] {
  const cap = IMPORT_LIMIT + (first === 'wires' ? 5 : 0) + (second === 'feeder' ? 4 : 0);
  const flexible = (first === 'shift' ? 5 : 0) + (second === 'automation' ? 3 : 0);
  const reserve = second === 'reserve' ? 9 - ({ battery: 5, shift: 3, wires: 6 }[first ?? ''] ?? 9) : 0;
  return harborDays.map((day) => {
    const load: number[] = [...day.load];
    const moved = flexible * day.shift;
    load[AFTERNOON]! += moved;
    load[EVENING]! -= moved;
    const net = load.map((demand, block) => demand - day.solar[block]!);
    const surplus = Math.max(0, -net[AFTERNOON]!);
    const overnightSpare = second === 'gridcharge' ? Math.max(0, cap - net[NIGHT]!) : 0;
    const stored = first === 'battery' ? Math.min(BATTERY_MWH, surplus + overnightSpare) : 0;
    const eveningImports = Math.min(cap, day.eveningLimit);
    const eveningGap = Math.max(0, net[EVENING]! - eveningImports);
    const batteryOutput = Math.min(eveningGap, stored * ROUND_TRIP);
    const emergency = Math.min(eveningGap - batteryOutput, reserve);
    let unmet = eveningGap - batteryOutput - emergency;
    net.forEach((need, block) => {
      if (block !== EVENING) unmet += Math.max(0, need - cap);
    });
    return {
      label: day.label,
      unmet: round(unmet),
      batteryOutput: round(batteryOutput),
      emergency: round(emergency),
      unusedSolar: round(Math.max(0, surplus - Math.min(surplus, stored))),
    };
  });
}

const run = (plan: readonly string[]): ForkRun => {
  const days = harborOutcomes(plan[0], plan[1]);
  return {
    values: days.map((d) => d.unmet),
    lines: days.map((d) =>
      [
        d.batteryOutput ? `${d.batteryOutput} MWh from the battery` : '',
        d.emergency ? `${d.emergency} MWh of diesel` : '',
        `${d.unusedSolar} MWh solar spilled`,
      ].filter(Boolean),
    ),
  };
};

const baseline = harborOutcomes().map((d) => d.unmet);

export const harbor: Scenario = {
  id: 'f1',
  forecast: {
    keywords: ['battery', 'storage', 'grid', 'blackout', 'solar'],
    idea: 'Will U.S. utility-scale battery capacity grow by more than 30% this year, according to the EIA?',
  },
  slug: 'harbor',
  group: 'energy',
  title: 'Harbor City after sunset',
  short: 'Harbor City',
  domain: 'Electricity',
  hook: 'Rooftop solar floods noon, but dinner time strains the wires. Keep the lights on.',
  intro:
    'Harbor City’s rooftops make more solar power than the district can use at noon. At dinner time the panels fade, demand peaks, and the old feeders can import only **18 MWh per six-hour block**. Without changes, the evening falls short on every test day.',
  budget: 9,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Choose an investment',
      brief: () =>
        'You get one big project now and one follow-up in year 3. In year 5 the city is tested on a clear day, a heat wave and a smoky day.',
      options: [
        {
          code: 'battery',
          label: 'Build a battery',
          cost: 5,
          promise: 'Store up to 10 MWh of afternoon surplus and release 85% of it in the evening.',
          downside:
            'It only fills when the afternoon has sun to spare. Smoke or haze leaves it nearly empty.',
        },
        {
          code: 'shift',
          label: 'Shift demand',
          cost: 3,
          promise:
            'Pay customers to move 5 MWh of flexible use, like EV charging, from evening to afternoon.',
          downside: 'On heat-wave evenings only half of it moves. People will not wait to cool their homes.',
        },
        {
          code: 'wires',
          label: 'Reinforce the grid',
          cost: 6,
          promise: 'Raise the import ceiling by 5 MWh in every block, rain or shine.',
          downside: 'Costs the most and only helps while neighbouring regions have power to send.',
        },
      ],
    },
    {
      heading: 'Year 3 · The heat wave brief',
      brief: (prior) => {
        const news =
          'A heat wave hits the whole region. The regional operator warns that on hot evenings it can send Harbor City **at most 20 MWh** in the evening block, no matter how strong the local wires are.';
        const impact: Record<string, string> = {
          battery:
            'Your battery does not depend on imports, but it is only as full as the afternoon allows. Last summer’s hot afternoons still left about 7 MWh of spare solar.',
          shift:
            'Your demand programme worked on ordinary days. On the hottest evening it moved only half the promised load.',
          wires:
            'Your stronger wires can carry 23 MWh, but on hot evenings only 20 MWh will arrive. Part of the year-1 investment sits idle exactly when it was meant to help.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'automation',
          label: 'Automate flexible loads',
          cost: 2,
          promise: 'Timers and smart chargers move another 3 MWh from evening to afternoon.',
          downside: 'Also halves on heat-wave evenings, and it adds load to the afternoon on smoky days.',
        },
        {
          code: 'feeder',
          label: 'Upgrade a second feeder',
          cost: 4,
          promise: 'Raise the import ceiling another 4 MWh per block.',
          downside: 'The heat-wave evening limit still applies, so it helps least on the worst day.',
        },
        {
          code: 'gridcharge',
          label: 'Charge overnight',
          cost: 1,
          promise:
            'Let the battery top up from spare overnight import capacity, so it starts the evening fuller.',
          downside: 'Overnight power comes from whatever the region is running. It is no longer only solar.',
          requires: (prior) => prior[0] === 'battery',
        },
        {
          code: 'reserve',
          label: 'Keep an emergency fund',
          cost: 0,
          promise: 'Each unspent credit rents 1 MWh of generator output for every stressed evening.',
          downside: 'Nothing permanent gets built, and every rented MWh burns diesel inside the city.',
        },
      ],
    },
  ],
  conditions: harborDays.map((d) => ({ key: d.label, label: d.label })),
  metric: { name: 'Unmet demand', unit: 'MWh', better: 'lower', digits: 2 },
  run,
  report: (plan, result) => {
    const days = harborOutcomes(plan[0], plan[1]);
    const worst = Math.max(...result.values);
    const diesel = days.reduce((sum, d) => sum + d.emergency, 0);
    const ending =
      worst <= 3 && diesel <= 3
        ? 'steady'
        : worst <= 6 && diesel > 3
          ? 'smoke'
          : worst <= 7
            ? 'strained'
            : 'dark';
    const worstDay = days[result.values.indexOf(worst)]!.label.toLowerCase();
    const gained = result.values
      .map((v, i) => `${harborDays[i]!.label}: ${round(baseline[i]! - v)} MWh more served than doing nothing`)
      .join('\n');
    const vulnerable =
      worst === 0
        ? diesel
          ? `Every evening was covered, but ${round(diesel)} MWh came from rented diesel generators inside the city.`
          : 'Nothing in these three tests. A longer run of smoky days would still drain the plan.'
        : `The ${worstDay} still left ${worst} MWh unserved.${diesel ? ` ${round(diesel)} MWh of the help came from diesel.` : ''}`;
    const drivers: Record<string, string> = {
      battery:
        'A battery is only as useful as the energy available to fill it. Afternoon surplus is large on clear days and small under smoke.',
      shift:
        'Moving demand works when the afternoon has spare import room and people can wait. The heat wave tested the second condition.',
      wires:
        'Wires help only while there is outside power to carry. The heat-wave limit capped what the upgrade could deliver.',
    };
    return { ending, gained, vulnerable, driver: drivers[plan[0]!]! };
  },
  endings: {
    steady: 'Steady lights',
    smoke: 'Lights on, air dirtier',
    strained: 'Strained but standing',
    dark: 'Rolling outages',
  },
  model: {
    mechanics:
      'Each test day runs separately in four six-hour blocks: night, morning, afternoon and evening. Solar serves demand first. Imports fill the remaining gap up to the ceiling. A battery fills from afternoon surplus (and overnight spare imports if allowed) and returns 85% in the evening. Rented generators come last.',
    inputs:
      harborDays
        .map(
          (d) =>
            `**${d.label}** · demand ${d.load.join(' / ')} · solar ${d.solar.join(' / ')}${Number.isFinite(d.eveningLimit) ? ` · evening imports ≤ ${d.eveningLimit}` : ''}`,
        )
        .join('\n') + '\nValues are MWh per block, night → evening.',
    leftOut:
      'Prices, voltage and feeder-level bottlenecks, construction delays, battery wear, multi-day storage and the emissions of imported power. A real utility plan would test many more days.',
    sources: [
      source(
        'U.S. DOE · the solar “duck curve”',
        'https://www.energy.gov/cmei/solar/articles/confronting-duck-curve-how-address-over-generation-solar-energy',
      ),
      source(
        'U.S. DOE · distributed energy for grid services',
        'https://www.energy.gov/documents/sourcing-distributed-energy-resources-distribution-grid-services',
      ),
      source('NREL · grid-scale battery storage FAQ', 'https://docs.nrel.gov/docs/fy21osti/74426.pdf'),
    ],
  },
  art: 'harbor-grid',
};
