import { source } from '../page.js';
import type { Scenario } from './engine.js';

const r1 = (x: number) => Math.round(x * 10) / 10;
const has = (plan: readonly string[], code: string) => plan.includes(code);
const clamp = (x: number) => Math.max(0, Math.min(0.95, x));

// ─── The Night Train · network coverage for shift workers ─────────────────
const shifts = {
  expand: { label: 'Airport park expands', hospital: 6, port: 4, airport: 10 },
  delayed: { label: 'Expansion delayed', hospital: 6, port: 4, airport: 5 },
  hospital: { label: 'Hospital adds a shift', hospital: 10, port: 4, airport: 7 },
} as const;
type Shift = keyof typeof shifts;

/** Thousands of night-shift workers without a trip home under an hour. */
export function nightUnserved(plan: readonly string[], key: Shift) {
  const w = shifts[key];
  let cover = { hospital: 0, port: 0, airport: 0 };
  if (has(plan, 'trunk')) cover = { hospital: 0.85, port: 0.7, airport: has(plan, 'extend') ? 0.7 : 0.05 };
  if (has(plan, 'loops')) cover = { hospital: 0.55, port: 0.55, airport: 0.55 };
  if (has(plan, 'frequency'))
    cover = {
      hospital: cover.hospital ? clamp(cover.hospital + 0.2) : 0,
      port: cover.port ? clamp(cover.port + 0.2) : 0,
      airport: cover.airport > 0.1 ? clamp(cover.airport + 0.2) : cover.airport,
    };
  if (has(plan, 'shuttle')) cover.airport = clamp(cover.airport + 0.45 * (1 - cover.airport));
  let unserved =
    w.hospital * (1 - cover.hospital) + w.port * (1 - cover.port) + w.airport * (1 - cover.airport);
  const vans = (has(plan, 'vans') ? 6 : 0) + (has(plan, 'morevans') ? 4 : 0);
  unserved = Math.max(0, unserved - vans);
  return r1(unserved);
}

const shiftKeys = Object.keys(shifts) as Shift[];

export const nightTrain: Scenario = {
  id: 'f3',
  forecast: {
    keywords: ['transit', 'ridership', 'rail', 'bus'],
    idea: 'Will U.S. public transit ridership this year exceed 85% of its 2019 level, according to APTA?',
  },
  slug: 'night-train',
  group: 'networks',
  title: 'The Night Train Decision',
  short: 'Night Train',
  domain: 'Transit',
  hook: 'Thousands work while the trains sleep. Design a night network on a fixed budget.',
  intro:
    'After midnight, Port Alder’s trains stop. **15,000 people** finish night shifts at the hospital, the port and the airport logistics park, and many face a two-hour walk or an expensive taxi.',
  budget: 8,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Design the network',
      brief: () => 'You will be tested against three ways the night workforce might change.',
      options: [
        {
          code: 'trunk',
          label: 'Frequent night trunk',
          cost: 4,
          promise: 'A bus every 15 minutes along the main corridor, serving the hospital and port well.',
          downside: 'Nearly ignores the airport park, which sits off the corridor.',
        },
        {
          code: 'loops',
          label: 'Hourly loops',
          cost: 4,
          promise: 'Reach all three job centres, so nobody is left without a route.',
          downside: 'Hourly service means long waits; only about half of workers find it usable.',
        },
        {
          code: 'vans',
          label: 'On-demand vans',
          cost: 3,
          promise: 'Book a shared van from any workplace to any home: up to 6,000 trips a night.',
          downside: 'Capacity is fixed. When demand grows, the vans simply fill up.',
        },
      ],
    },
    {
      heading: 'The airport news',
      brief: (prior) => {
        const news =
          'The airport logistics park announces it may **double its night shift** to 10,000 workers next year. Nothing is signed.';
        const impact: Record<string, string> = {
          trunk:
            'Your trunk line barely reaches the airport park. If it grows, most of its workers are on their own.',
          loops: 'Your loops reach the park, but riders already complain about the hourly wait.',
          vans: 'Your vans are already booked out on busy nights.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'extend',
          label: 'Extend the trunk',
          cost: 3,
          promise: 'Run a frequent branch to the airport park.',
          downside: 'Spends most of what is left on one place that may not grow.',
          requires: (prior) => prior[0] === 'trunk',
        },
        {
          code: 'frequency',
          label: 'Double the frequency',
          cost: 3,
          promise: 'Shorter waits make the existing routes usable for many more workers.',
          downside: 'Adds nothing where routes do not reach.',
          requires: (prior) => prior[0] !== 'vans',
        },
        {
          code: 'morevans',
          label: 'Add more vans',
          cost: 3,
          promise: 'Another 4,000 trips a night, anywhere they are needed.',
          downside: 'The most expensive way to carry each rider.',
        },
        {
          code: 'shuttle',
          label: 'Employer shuttle deal',
          cost: 1,
          promise: 'Airport employers co-fund shuttles for nearly half their unserved workers.',
          downside: 'Only helps at the airport, and depends on employers keeping their word.',
        },
      ],
    },
  ],
  conditions: shiftKeys.map((k) => ({ key: k, label: shifts[k].label })),
  metric: { name: 'Workers without a ride home', unit: 'k', better: 'lower' },
  run: (plan) => ({ values: shiftKeys.map((k) => nightUnserved(plan, k)) }),
  report: (plan, result) => {
    const worst = Math.max(...result.values);
    const best = Math.min(...result.values);
    const ending = worst <= 5.5 ? 'connected' : best <= 4.5 ? 'bet' : worst <= 8 ? 'gaps' : 'stranded';
    return {
      ending,
      gained: `Between **${best}k and ${worst}k** of up to 21k night workers still lack a trip home, depending on how jobs shift.`,
      vulnerable:
        worst - best > 3
          ? 'The result swings with where jobs grow. Your network fits one future much better than the others.'
          : 'Coverage is fairly even across futures, but long waits remain on the thinner routes.',
      driver: has(plan, 'trunk')
        ? 'A trunk line is excellent where it runs and absent where it does not. Job locations decided the result.'
        : has(plan, 'loops')
          ? 'Coverage without frequency reaches everyone but serves few of them well.'
          : 'On-demand service adapts to where people are, but not to how many there are.',
    };
  },
  endings: {
    connected: 'Everyone gets home',
    bet: 'A good bet on one future',
    gaps: 'Gaps in the night',
    stranded: 'Many still stranded',
  },
  model: {
    mechanics:
      'Each job centre has a number of night workers. A route gives a share of them a usable trip home (coverage). Frequency raises coverage on existing routes. Vans then serve unserved workers up to their nightly capacity.',
    inputs: shiftKeys
      .map(
        (k) =>
          `**${shifts[k].label}** · hospital ${shifts[k].hospital}k · port ${shifts[k].port}k · airport ${shifts[k].airport}k`,
      )
      .join('\n'),
    leftOut:
      'Fares, travel times by neighbourhood, safety at stops, driver shortages and the share of workers with cars.',
    sources: [
      source(
        'U.S. BLS · job flexibilities and work schedules',
        'https://www.bls.gov/news.release/flex2.nr0.htm',
      ),
      source('FTA · National Transit Database', 'https://www.transit.dot.gov/ntd'),
    ],
  },
};

// ─── The Last Mile of Broadband · coverage against a moving benchmark ─────
const zones = { town: 2000, valley: 1500, ridge: 500 } as const;

/** Households without adequate service at a given benchmark (Mbps). */
export function broadbandGap(plan: readonly string[], benchmark: 25 | 100, adoptionShock = false) {
  const zoneKeys = Object.keys(zones) as (keyof typeof zones)[];
  const speed = { town: 0, valley: 0, ridge: 0 };
  const share = { town: 0, valley: 0, ridge: 0 };
  const offer = (z: keyof typeof zones, mbps: number, portion: number) => {
    if (mbps >= benchmark && portion > share[z]) {
      share[z] = portion;
      speed[z] = mbps;
    }
  };
  if (has(plan, 'fibre')) {
    offer('town', 1000, 1);
    offer('valley', 1000, 0.6);
  }
  if (has(plan, 'extend')) {
    offer('valley', 1000, 1);
    offer('ridge', 1000, 0.8);
  }
  if (has(plan, 'wireless')) {
    const mbps = has(plan, 'upgrade') ? 100 : 50;
    offer('town', mbps, 0.9);
    offer('valley', mbps, 0.9);
    offer('ridge', mbps, has(plan, 'upgrade') ? 0.8 : 0.7);
  }
  const uncovered = zoneKeys.reduce((sum, z) => sum + zones[z] * (1 - share[z]), 0);
  const satellite = (has(plan, 'vouchers') ? 600 : 0) + (has(plan, 'morevouchers') ? 400 : 0);
  const adoptionGap = (has(plan, 'adoption') ? 0.05 : 0.15) * (adoptionShock ? 1.5 : 1);
  const covered = 4000 - Math.max(0, uncovered - satellite);
  return Math.round(4000 - covered * (1 - adoptionGap));
}

export const broadband: Scenario = {
  id: 'f6',
  forecast: {
    keywords: ['broadband', 'internet', 'fiber'],
    idea: 'Will the FCC’s next Broadband Data Collection report fewer unserved locations than the previous one?',
  },
  slug: 'broadband',
  group: 'networks',
  title: 'The Last Mile of Broadband',
  short: 'Last Mile',
  domain: 'Internet access',
  hook: '4,000 rural homes, one budget, and a speed target that keeps moving.',
  intro:
    'Hollins County has **4,000 households**: 2,000 in town, 1,500 along the valley and 500 on the ridge. Most have slow DSL or nothing. You have **10 credits** to connect them.',
  budget: 10,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Choose the main build',
      brief: () => 'Success is judged against a 25 Mbps target and a stricter 100 Mbps one.',
      options: [
        {
          code: 'fibre',
          label: 'Build fibre',
          cost: 6,
          promise: 'Gigabit lines to all of town and 60% of the valley. Fast for decades.',
          downside: 'The ridge gets nothing, and it eats most of the budget.',
        },
        {
          code: 'wireless',
          label: 'Fixed wireless towers',
          cost: 4,
          promise: 'About 90% of homes in every zone get 50 Mbps within a year.',
          downside: 'Hills and trees block some homes, and 50 Mbps may not count as broadband for long.',
        },
        {
          code: 'vouchers',
          label: 'Satellite vouchers',
          cost: 3,
          promise: 'Subsidise low-orbit satellite service at 100 Mbps for the 600 hardest-to-reach homes.',
          downside: 'Leaves the town and valley to private providers who have not come.',
        },
      ],
    },
    {
      heading: 'The new benchmark',
      brief: (prior) => {
        const news =
          'The FCC raised its broadband benchmark to **100 Mbps download** in 2024. State grant rules may soon follow, and homes below it would count as unserved.';
        const impact: Record<string, string> = {
          fibre: 'Your fibre clears any benchmark, but only where it reaches.',
          wireless:
            'Your towers deliver about 50 Mbps. Under the new rule, every one of those homes would count as unserved.',
          vouchers: 'Your satellite homes clear 100 Mbps; the rest of the county has not been touched.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'extend',
          label: 'Extend fibre',
          cost: 4,
          promise: 'Finish the valley and reach most ridge homes with fibre.',
          downside: 'All-in on one technology with nothing left for adoption help.',
          requires: (prior) => prior[0] === 'fibre',
        },
        {
          code: 'upgrade',
          label: 'Upgrade the towers',
          cost: 3,
          promise: 'New radios push towers to about 100 Mbps.',
          downside: 'Slightly less coverage on the ridge than fibre would give.',
          requires: (prior) => prior[0] === 'wireless',
        },
        {
          code: 'morevouchers',
          label: 'More satellite vouchers',
          cost: 2,
          promise: 'Cover another 400 homes that nothing else reaches.',
          downside: 'Monthly subsidies that must be renewed every year.',
        },
        {
          code: 'adoption',
          label: 'Affordability and skills',
          cost: 1,
          promise:
            'Discounts and digital-skills classes cut the share of covered homes that never sign up from 15% to 5%.',
          downside: 'Adds no new coverage.',
        },
      ],
    },
  ],
  conditions: [
    { key: 'b25', label: 'Target stays 25 Mbps' },
    { key: 'b100', label: 'Target rises to 100 Mbps' },
  ],
  metric: { name: 'Homes without adequate service', unit: 'homes', better: 'lower', digits: 0 },
  run: (plan) => ({ values: [broadbandGap(plan, 25), broadbandGap(plan, 100)] }),
  report: (plan, result) => {
    const [low, high] = result.values as [number, number];
    const ending = high <= 800 ? 'future' : low <= 800 ? 'today' : high <= 2000 ? 'patchy' : 'dark';
    return {
      ending,
      gained: `Unserved homes fall from 4,000 to **${low}** at 25 Mbps and **${high}** at 100 Mbps.`,
      vulnerable:
        high - low > 1000
          ? 'Much of your coverage sits below the newer benchmark. A rule change would undo it on paper and in practice.'
          : 'Some covered homes still never sign up, and the remotest ridge homes remain hardest to serve.',
      driver: has(plan, 'wireless')
        ? 'Wireless reaches many homes fast and cheaply. Whether that counts depends on the speed you are required to deliver.'
        : has(plan, 'fibre')
          ? 'Fibre is future-proof where it reaches. The constraint is how far the budget stretches.'
          : 'Subsidies reach the hardest homes first and leave the rest to markets that had already passed the county by.',
    };
  },
  endings: {
    future: 'Ready for the next benchmark',
    today: 'Connected for today',
    patchy: 'A patchwork',
    dark: 'Still mostly offline',
  },
  model: {
    mechanics:
      'Each zone is covered by the best technology that meets the target speed, at the share of homes it reaches. Satellite vouchers cover homes no other option reaches. A share of covered homes never subscribes; adoption help shrinks it.',
    inputs:
      'Fibre 1,000 Mbps · wireless 50 Mbps (100 after upgrade) · satellite 100 Mbps · 15% of covered homes do not subscribe (5% with adoption help).',
    leftOut: 'Construction time, maintenance, latency, data caps, terrain detail and monthly prices.',
    sources: [
      source(
        'FCC · broadband speed benchmark raised to 100/20 Mbps',
        'https://www.fcc.gov/document/fcc-increases-broadband-speed-benchmark',
      ),
      source(
        'NTIA · BEAD program',
        'https://broadbandusa.ntia.gov/funding-programs/broadband-equity-access-and-deployment-bead-program',
      ),
    ],
  },
};

// ─── The Broken Supply Line · capacity after a hub closes ─────────────────
const closures = {
  short: { label: '3-week closure', weeks: 3, flow: 100 },
  long: { label: '6-month closure', weeks: 26, flow: 100 },
  harvest: { label: 'Closure in harvest season', weeks: 26, flow: 120 },
} as const;
type Closure = keyof typeof closures;

/** Average share of weekly meals not delivered (%) over the closure. */
export function supplyGap(plan: readonly string[], key: Closure) {
  const c = closures[key];
  let missed = 0;
  for (let week = 0; week < c.weeks; week++) {
    let capacity = 0;
    if (has(plan, 'reroute')) capacity += (key === 'harvest' ? 35 : 50) + (has(plan, 'drivers') ? 15 : 0);
    if (has(plan, 'temphub') && week >= 2) capacity += 75;
    if (has(plan, 'local')) capacity += Math.min(50, 20 + week * 3);
    if (has(plan, 'secondhub') && week >= 4) capacity += 30;
    const perishLoss = has(plan, 'cold') ? 0 : has(plan, 'reroute') && !has(plan, 'temphub') ? 0.1 : 0;
    const delivered = Math.min(c.flow, capacity) * (1 - perishLoss);
    missed += c.flow - delivered;
  }
  return r1(missed / c.weeks);
}

const closureKeys = Object.keys(closures) as Closure[];

export const supplyLine: Scenario = {
  id: 'f10',
  forecast: {
    keywords: ['food', 'supply chain', 'grocery', 'prices'],
    idea: 'Will U.S. food-at-home prices rise more than 3% over the next 12 months, according to the BLS CPI?',
  },
  slug: 'supply-line',
  group: 'networks',
  title: 'The Broken Supply Line',
  short: 'Supply Line',
  domain: 'Food logistics',
  hook: 'The region’s biggest food hub just burned. Keep groceries and food banks stocked.',
  intro:
    'A fire closes Mill County’s main distribution hub, which handled almost all the region’s groceries and food-bank deliveries. Nobody yet knows whether repairs take **three weeks or six months**.',
  budget: 9,
  unit: 'credits',
  steps: [
    {
      heading: 'Day 1 · Restore flow',
      brief: () => 'Your plan is tested on a short closure, a long one, and a long one during harvest.',
      options: [
        {
          code: 'reroute',
          label: 'Reroute via Fairport',
          cost: 2,
          promise: 'Send trucks through the next county’s hub at once, covering half the usual flow.',
          downside: 'Longer trips spoil some fresh food, and Fairport has its own busy seasons.',
        },
        {
          code: 'temphub',
          label: 'Lease a temporary hub',
          cost: 5,
          promise: 'A leased warehouse handles 75% of flow, close to customers.',
          downside: 'Takes two weeks to set up, and costs the most.',
        },
        {
          code: 'local',
          label: 'Go local',
          cost: 3,
          promise:
            'Connect nearby farms and wholesalers directly to stores and food banks: 20% at once, growing to 50%.',
          downside: 'Starts small. Local supply cannot replace a regional hub on its own.',
        },
      ],
    },
    {
      heading: 'Week 2 · The harvest warning',
      brief: (prior) => {
        const news =
          'Fairport warns that in **harvest season** its hub runs near capacity and could take only a third of your flow.';
        const impact: Record<string, string> = {
          reroute: 'Your whole plan runs through Fairport.',
          temphub: 'Your leased hub opens next week and does not depend on Fairport.',
          local: 'Local supply is growing, and harvest will bring even more nearby produce.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'drivers',
          label: 'Hire relief drivers',
          cost: 2,
          promise: 'More drivers squeeze 15% more flow through the reroute.',
          downside: 'Only helps if you are rerouting.',
          requires: (prior) => prior[0] === 'reroute',
        },
        {
          code: 'cold',
          label: 'Rent refrigerated trailers',
          cost: 2,
          promise: 'Keep fresh food from spoiling on longer trips.',
          downside: 'Adds no capacity.',
        },
        {
          code: 'secondhub',
          label: 'Open a second site',
          cost: 4,
          promise: 'A second leased space adds 30% capacity from week four.',
          downside: 'Expensive, and wasted if the closure is short.',
        },
        {
          code: 'temphub',
          label: 'Lease a temporary hub',
          cost: 5,
          promise: 'Add 75% capacity from week two.',
          downside: 'Most of the remaining budget.',
          requires: (prior) => prior[0] !== 'temphub',
        },
      ],
    },
  ],
  conditions: closureKeys.map((k) => ({ key: k, label: closures[k].label })),
  metric: { name: 'Weekly deliveries missed', unit: '%', better: 'lower' },
  run: (plan) => ({ values: closureKeys.map((k) => supplyGap(plan, k)) }),
  report: (plan, result) => {
    const worst = Math.max(...result.values);
    const lasting = Math.max(result.values[1]!, result.values[2]!);
    const ending = lasting <= 11 ? 'stocked' : lasting <= 25 ? 'thin' : lasting <= 45 ? 'gaps' : 'empty';
    return {
      ending,
      gained: `Missed deliveries averaged **${result.values[0]}%** in a short closure and **${result.values[1]}%** in a long one.`,
      vulnerable:
        result.values[2]! > result.values[1]! + 5
          ? 'Harvest season exposes your reliance on a neighbour’s spare capacity.'
          : worst > 10
            ? 'Shelves still run thin, especially in the first weeks.'
            : 'You spent heavily; a short closure would have needed far less.',
      driver: has(plan, 'reroute')
        ? 'Rerouting borrows a neighbour’s capacity. It is fast and cheap until the neighbour needs it.'
        : has(plan, 'temphub')
          ? 'A temporary hub is slow to start but independent. Its value grows with the length of the closure.'
          : 'Local supply grows over time and adds resilience, but cannot replace a hub quickly.',
    };
  },
  endings: {
    stocked: 'Shelves stayed stocked',
    thin: 'Thin but supplied',
    gaps: 'Empty shelves some weeks',
    empty: 'A food emergency',
  },
  model: {
    mechanics:
      'Each week, the region needs 100 units of deliveries (120 at harvest). Each option adds weekly capacity, some after a delay. Long trips without refrigeration spoil 10% of what is delivered. The result is the average share missed over the closure.',
    inputs: closureKeys
      .map((k) => `**${closures[k].label}** · ${closures[k].weeks} weeks · demand ${closures[k].flow}`)
      .join('\n'),
    leftOut:
      'Costs to stores, prices, panic buying, specific products, and how quickly the original hub is rebuilt.',
    sources: [source('Ready.gov · business continuity planning', 'https://www.ready.gov/business')],
  },
};

// ─── The Repairable City · uptime of public equipment ─────────────────────
const years = {
  normal: { label: 'Normal year', partsCut: false, staffCut: false },
  parts: { label: 'Supplier drops old parts', partsCut: true, staffCut: false },
  staff: { label: 'Maintenance budget cut', partsCut: false, staffCut: true },
} as const;
type Year = keyof typeof years;

/** Days out of service across 200 pieces of equipment, in hundreds of equipment-days. */
export function repairDowntime(plan: readonly string[], key: Year) {
  const y = years[key];
  let failures = 400;
  if (has(plan, 'replace')) failures *= 0.7;
  let repairDays = 6;
  if (has(plan, 'standard')) repairDays *= 0.75;
  if (has(plan, 'spares')) repairDays *= 0.6;
  if (has(plan, 'training')) repairDays *= has(plan, 'standard') ? 0.55 : 0.75;
  if (y.staffCut) repairDays *= has(plan, 'training') ? 1.15 : 1.5;
  // Discontinued parts leave old, non-standard equipment waiting for weeks.
  if (y.partsCut) {
    const oldShare = (has(plan, 'standard') ? 0.2 : 0.6) * (has(plan, 'replace') ? 0.3 : 1);
    const workaround = has(plan, 'fabricate') ? 0.3 : has(plan, 'manuals') ? 0.6 : 1;
    const spareBuffer = has(plan, 'spares') ? 0.5 : 1;
    repairDays += oldShare * 25 * workaround * spareBuffer;
  }
  if (has(plan, 'manuals')) repairDays *= 0.9;
  return r1((failures * repairDays) / 100);
}

const yearKeys = Object.keys(years) as Year[];

export const repairableCity: Scenario = {
  id: 'f12',
  forecast: {
    keywords: ['repair', 'right to repair'],
    idea: 'Will another U.S. state enact a right-to-repair law this year?',
  },
  slug: 'repairable',
  group: 'networks',
  title: 'The Repairable City',
  short: 'Repairable City',
  domain: 'Public equipment',
  hook: 'Pumps, signals and lifts keep breaking. Standardise, stock up, train or replace?',
  intro:
    'Greyport runs **200 pieces of public equipment**: water pumps, traffic signals and station lifts from a dozen makers. About **400 breakdowns** a year each take six days to fix on average.',
  budget: 10,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Fix the repair system',
      brief: () =>
        'Your plan will be tested in a normal year, a year when a supplier drops old parts, and a year of budget cuts.',
      options: [
        {
          code: 'standard',
          label: 'Standardise models',
          cost: 4,
          promise:
            'Move to one design per equipment type, so parts and skills interchange. Repairs get 25% faster.',
          downside: 'Depends on fewer suppliers, and old equipment stays until replaced.',
        },
        {
          code: 'spares',
          label: 'Stock spare parts',
          cost: 3,
          promise: 'Keep common parts on the shelf. Repairs get 40% faster at once.',
          downside: 'Shelves full of parts for models that may soon be retired.',
        },
        {
          code: 'training',
          label: 'Train technicians',
          cost: 3,
          promise: 'In-house staff fix more problems themselves. Repairs get 25% faster.',
          downside: 'Skills take time to build and walk out the door when people leave.',
        },
      ],
    },
    {
      heading: 'The supplier letter',
      brief: (prior) => {
        const news =
          'Your largest supplier announces it will **stop making parts** for its older pump and signal models within two years.';
        const impact: Record<string, string> = {
          standard: 'Your new standard models are current, but 20% of the fleet is still old stock.',
          spares: 'Your shelves hold a buffer of the soon-to-be-discontinued parts.',
          training: 'Your technicians can diagnose faults faster, but they still need parts.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'replace',
          label: 'Replace the oldest',
          cost: 5,
          promise: 'Replace the oldest 30% of equipment, cutting breakdowns and old-part dependence.',
          downside: 'The most expensive option, and new kit can have its own teething problems.',
        },
        {
          code: 'fabricate',
          label: 'Make parts in-house',
          cost: 3,
          promise: 'A machine shop and 3D printers produce simple discontinued parts.',
          downside: 'Only helps when the parts run out, and not for electronics.',
        },
        {
          code: 'manuals',
          label: 'Demand repair rights',
          cost: 1,
          promise: 'New contracts require manuals, diagnostic tools and parts for ten years.',
          downside: 'Protects future purchases more than equipment you already own.',
        },
        {
          code: 'training',
          label: 'Train technicians',
          cost: 3,
          promise: 'Repairs get 25% faster, more with standard models.',
          downside: 'Takes time to build.',
          requires: (prior) => prior[0] !== 'training',
        },
      ],
    },
  ],
  conditions: yearKeys.map((k) => ({ key: k, label: years[k].label })),
  metric: { name: 'Equipment out of service', unit: '00 equipment-days', better: 'lower' },
  run: (plan) => ({ values: yearKeys.map((k) => repairDowntime(plan, k)) }),
  report: (plan, result) => {
    const worst = Math.max(...result.values);
    const ending = worst <= 17 ? 'reliable' : worst <= 22 ? 'steady' : worst <= 32 ? 'fragile' : 'broken';
    return {
      ending,
      gained: `Downtime falls from 24 hundred equipment-days a year to **${result.values[0]}** in a normal year.`,
      vulnerable:
        result.values[1]! > result.values[0]! * 1.5
          ? 'Discontinued parts still leave old equipment waiting for weeks.'
          : result.values[2]! > result.values[0]! * 1.3
            ? 'Budget cuts hit hard: your gains depend on staff you might lose.'
            : 'You are protected in all three years tested.',
      driver: has(plan, 'standard')
        ? 'Standardising makes every repair simpler but concentrates risk on fewer suppliers.'
        : has(plan, 'spares')
          ? 'Spares buy time against shortages, but only for the parts you guessed right.'
          : 'Skilled staff speed every repair, and they matter most when budgets shrink.',
    };
  },
  endings: {
    reliable: 'A city that fixes itself',
    steady: 'Mostly running',
    fragile: 'One shock from trouble',
    broken: 'Out of order',
  },
  model: {
    mechanics:
      'Downtime is breakdowns per year times days per repair. Each choice changes one of those numbers. When a supplier drops old parts, the old share of the fleet waits about 25 extra days per repair unless you have a workaround.',
    inputs:
      '200 pieces of equipment · 400 breakdowns a year · 6 days per repair · 60% of the fleet on older models',
    leftOut: 'Equipment types, contracts, warranties, labour markets and the cost of downtime to residents.',
    sources: [
      source(
        'FTC · Nixing the Fix: report on repair restrictions',
        'https://www.ftc.gov/reports/nixing-fix-ftc-report-congress-repair-restrictions',
      ),
      source(
        'European Commission · right to repair',
        'https://commission.europa.eu/law/law-topic/consumer-protection-law/directive-repair-goods_en',
      ),
    ],
  },
};
