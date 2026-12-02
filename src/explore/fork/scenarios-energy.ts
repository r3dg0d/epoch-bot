import { source } from '../page.js';
import type { ForkRun, Scenario } from './engine.js';

const r1 = (x: number) => Math.round(x * 10) / 10;
const has = (plan: readonly string[], code: string) => plan.includes(code);

// ─── The Thirsting City · reserves over four seasons ──────────────────────
const SEASONS = ['Autumn', 'Winter', 'Spring', 'Summer'];
const inflows = {
  forecast: [45, 28, 25, 45],
  worse: [35, 20, 18, 35],
  wet: [60, 55, 50, 60],
} as const;

export function thirsting(plan: readonly string[], rain: keyof typeof inflows) {
  const capacity = 120;
  let reservoir = 90;
  let aquifer = 30;
  let shortfall = 0;
  let pumped = 0;
  let imported = 0;
  const leak = has(plan, 'leaks') ? 0.12 : 0.2;
  inflows[rain].forEach((inflow, season) => {
    const conserve = has(plan, 'demand') ? (season < 2 ? 0.1 : 0.06) : 0;
    const restrict = has(plan, 'restrict') && reservoir < 60 ? 0.15 : 0;
    const demand = 60 * (1 - conserve - restrict);
    const reuse = has(plan, 'reuse') && season > 0 ? (has(plan, 'expand') ? 20 : 10) : 0;
    const pipe = has(plan, 'import') && season > 0 ? 12 : 0;
    imported += pipe;
    // Recycled and piped water go straight into the network; the reservoir covers the rest plus leakage.
    const needed = Math.max(0, demand - reuse - pipe) / (1 - leak);
    let available = reservoir + inflow;
    if (has(plan, 'aquifer') && available < needed) {
      const draw = Math.min(aquifer, needed - available);
      aquifer -= draw;
      pumped += draw;
      available += draw;
    }
    const released = Math.min(available, needed);
    shortfall += (needed - released) * (1 - leak);
    reservoir = Math.min(capacity, available - released);
  });
  return { shortfall: r1(shortfall), reservoir: r1(reservoir), pumped: r1(pumped), imported };
}

const rainLabels = {
  forecast: 'As forecast',
  worse: 'Worse than forecast',
  wet: 'Forecast wrong: wet year',
} as const;
const rainKeys = Object.keys(inflows) as (keyof typeof inflows)[];

export const thirstingCity: Scenario = {
  id: 'f2',
  forecast: {
    keywords: ['drought', 'reservoir', 'water'],
    idea: 'Will the U.S. Drought Monitor show more than 30% of the contiguous U.S. in drought on the first Tuesday of next July?',
  },
  art: 'reservoir',
  slug: 'thirsting',
  group: 'energy',
  title: 'The Thirsting City',
  short: 'Thirsting City',
  domain: 'Water',
  hook: 'A drought forecast arrives after your first move. Keep taps running through four seasons.',
  intro:
    'Riverbend draws its water from one reservoir, now **90 of 120 GL** full. The city uses **60 GL a season**, and old pipes lose a fifth of everything released before it reaches a tap.',
  budget: 10,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Choose a long-term fix',
      brief: () => 'Pick one investment now. A seasonal forecast will arrive before your second decision.',
      options: [
        {
          code: 'leaks',
          label: 'Fix the leaks',
          cost: 4,
          promise: 'Cut pipe losses from 20% to 12% of water released, in every season.',
          downside: 'Saves a share of what you release, so it helps least when there is little to release.',
        },
        {
          code: 'reuse',
          label: 'Build water reuse',
          cost: 6,
          promise: 'Treat wastewater to supply 10 GL a season, rain or no rain.',
          downside: 'Costly, power-hungry and takes one season to come online.',
        },
        {
          code: 'demand',
          label: 'Cut demand',
          cost: 2,
          promise: 'Rebates and pricing cut use by 10% straight away.',
          downside: 'Cheap but fades: after two seasons the saving drops to 6% as habits slip.',
        },
      ],
    },
    {
      heading: 'The forecast',
      brief: (prior) => {
        const news =
          'Forecasters now expect the **two driest seasons in thirty years** this winter and spring. They are not certain: last decade a similar call was wrong.';
        const impact: Record<string, string> = {
          leaks: 'Your leak repairs hold, but they cannot make rain.',
          reuse: 'Your reuse plant comes online in winter, just as the dry spell starts.',
          demand: 'Your demand programme worked, but staff warn the saving will fade by spring.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'restrict',
          label: 'Prepare restrictions',
          cost: 1,
          promise: 'Mandatory 15% cuts kick in whenever the reservoir starts a season below half full.',
          downside: 'Gardens die, businesses complain and trust in the utility drops.',
        },
        {
          code: 'import',
          label: 'Lease a pipeline',
          cost: 4,
          promise: 'Buy 12 GL a season from a neighbouring district from winter onward.',
          downside: 'Expensive, and you pay whether it rains or not.',
        },
        {
          code: 'expand',
          label: 'Double the reuse plant',
          cost: 3,
          promise: 'Raise recycled supply from 10 to 20 GL a season.',
          downside: 'More energy and debt for a plant that runs flat out in wet years too.',
          requires: (prior) => prior[0] === 'reuse',
        },
        {
          code: 'aquifer',
          label: 'Pump the aquifer',
          cost: 0,
          promise: 'Draw on up to 30 GL of groundwater whenever the reservoir runs short.',
          downside: 'The aquifer refills over decades. What you take now is gone for the next drought.',
        },
      ],
    },
  ],
  conditions: rainKeys.map((k) => ({ key: k, label: rainLabels[k] })),
  metric: { name: 'Water shortfall', unit: 'GL', better: 'lower' },
  run: (plan): ForkRun => {
    const results = rainKeys.map((k) => thirsting(plan, k));
    return {
      values: results.map((r) => r.shortfall),
      lines: results.map((r) => [
        `Reservoir ends at ${r.reservoir} GL`,
        ...(r.pumped ? [`${r.pumped} GL pumped from the aquifer`] : []),
      ]),
    };
  },
  report: (plan, result) => {
    const runs = rainKeys.map((k) => thirsting(plan, k));
    const worst = Math.max(...result.values);
    const pumped = Math.max(...runs.map((r) => r.pumped));
    const [forecast, worse] = result.values as [number, number, number];
    const ending =
      forecast === 0 && worse <= 18 && pumped <= 10
        ? 'secure'
        : forecast <= 10 && pumped > 10
          ? 'mined'
          : forecast <= 10
            ? 'rationed'
            : 'dayzero';
    return {
      ending,
      gained: `Shortfall in the forecast drought: **${result.values[0]} GL**. In a wet year: **${result.values[2]} GL**.`,
      vulnerable:
        pumped > 0
          ? `You used up to ${pumped} GL of groundwater, which will not be there for the next drought.`
          : worst > 0
            ? `A drought worse than forecast still left ${worst} GL unmet.`
            : 'Nothing in these tests, but the reservoir ends low in a severe drought.',
      driver: has(plan, 'reuse')
        ? 'Reuse does not depend on rain, which makes it strongest when the forecast is worst and most wasteful when it is wrong.'
        : has(plan, 'leaks')
          ? 'Leak repair saves a share of what you release. When reserves run low, a share of a little is still little.'
          : 'Demand cuts are cheap and fast, but they fade. Their value depends on how long the drought lasts.',
    };
  },
  endings: {
    secure: 'Through the drought',
    mined: 'Saved by the aquifer',
    rationed: 'Rationing season',
    dayzero: 'Day Zero',
  },
  model: {
    mechanics:
      'Four seasons in a row. Each season the reservoir gains inflow and releases enough to meet demand plus leakage. Recycled and piped water feed customers directly. If the reservoir runs dry, the shortfall is unmet demand. The reservoir cannot hold more than 120 GL.',
    inputs: rainKeys
      .map((k) => `**${rainLabels[k]}** · inflow ${inflows[k].join(' / ')} GL (${SEASONS.join(', ')})`)
      .join('\n'),
    leftOut:
      'Evaporation, water quality, prices, groundwater refill, and how people respond to repeated restrictions over years.',
    sources: [
      source('U.S. EPA · water reuse', 'https://www.epa.gov/waterreuse'),
      source(
        'USGS · groundwater depletion',
        'https://www.usgs.gov/special-topics/water-science-school/science/groundwater-decline-and-depletion',
      ),
    ],
  },
};

// ─── The Heat Island · immediate relief vs long-term coverage ─────────────
const hoods = [
  { name: 'Eastfield', exposure: 50, elderly: 0.5 },
  { name: 'Midtown', exposure: 30, elderly: 0.3 },
  { name: 'Riverside', exposure: 20, elderly: 0.2 },
] as const;

export function heatExposure(plan: readonly string[], year: 1 | 10) {
  const growth = year === 1 ? 0.1 : 1;
  return r1(
    hoods.reduce((total, hood, i) => {
      let factor = 1;
      if (has(plan, 'trees') && i < 2) factor *= 1 - 0.3 * growth;
      if (has(plan, 'eastfield') && i === 0) factor *= 1 - 0.35 * (year === 1 ? 0.1 : 1);
      if (has(plan, 'roofs')) factor *= 1 - 0.2 * (year === 10 && !has(plan, 'recoat') ? 0.5 : 1);
      // Cooling centres protect older residents who can reach them; shuttles extend that reach.
      if (has(plan, 'centres'))
        factor *= 1 - hood.elderly * (has(plan, 'shuttle') ? 0.6 : i === 0 ? 0.2 : 0.4);
      if (has(plan, 'alerts')) factor *= 0.92;
      return total + hood.exposure * factor;
    }, 0),
  );
}

export const heatIsland: Scenario = {
  id: 'f4',
  forecast: {
    keywords: ['heat', 'warmest', 'temperature'],
    idea: 'Will next summer rank among the three warmest on record for the contiguous U.S., according to NOAA?',
  },
  art: 'heatisland',
  slug: 'heat-island',
  group: 'energy',
  title: 'The Heat Island',
  short: 'Heat Island',
  domain: 'Urban heat',
  hook: 'Trees take years, roofs act now, cooling centres need a way in. Protect a city from heat.',
  intro:
    'Summers in Calder are getting hotter, and concrete holds the heat into the night. A bad heat wave puts **100,000 person-days** of dangerous heat on residents, half of it in **Eastfield**.',
  budget: 10,
  unit: 'credits',
  steps: [
    {
      heading: 'First budget · Where to start',
      brief: () => 'You will be tested on a heat wave next summer and the same heat wave ten years from now.',
      options: [
        {
          code: 'trees',
          label: 'Plant street trees',
          cost: 5,
          promise: 'Shade Eastfield and Midtown, eventually cutting their heat exposure by 30%.',
          downside: 'Saplings give about a tenth of that in year one. The benefit arrives slowly.',
        },
        {
          code: 'roofs',
          label: 'Paint cool roofs',
          cost: 5,
          promise: 'Reflective roofs cut heat exposure 20% everywhere, starting this summer.',
          downside: 'Coatings get dirty and wear. Without upkeep, half the effect is gone in ten years.',
        },
        {
          code: 'centres',
          label: 'Open cooling centres',
          cost: 3,
          promise: 'Air-conditioned spaces protect older residents, who carry most of the risk.',
          downside: 'Only helps people who can get there.',
        },
      ],
    },
    {
      heading: 'The street survey',
      brief: (prior) => {
        const news =
          'A door-to-door survey finds **Eastfield** has the fewest trees, the oldest residents and the fewest cars. Many older people there say they could not reach a cooling centre.';
        const impact: Record<string, string> = {
          trees: 'Your trees went into Eastfield and Midtown, but they are still saplings.',
          roofs:
            'Your roofs are cooling all three neighbourhoods, though crews note the coating is already dulling.',
          centres: 'Your centres opened, but Eastfield’s turnout was the lowest in the city.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'shuttle',
          label: 'Run cooling shuttles',
          cost: 2,
          promise: 'Free rides let far more older residents reach cooling centres.',
          downside: 'Useless without centres to ride to.',
          requires: (prior) => prior[0] === 'centres',
        },
        {
          code: 'eastfield',
          label: 'Green Eastfield',
          cost: 3,
          promise: 'Dense planting and shade structures in Eastfield, cutting its exposure 35% when mature.',
          downside: 'Like all trees, it gives little in the first summer.',
        },
        {
          code: 'recoat',
          label: 'Fund roof upkeep',
          cost: 2,
          promise: 'Recoat roofs on schedule so they keep their full effect.',
          downside: 'Ongoing cost that only protects what you already built.',
          requires: (prior) => prior[0] === 'roofs',
        },
        {
          code: 'alerts',
          label: 'Heat alerts and check-ins',
          cost: 1,
          promise: 'Alerts and phone calls to vulnerable residents cut exposure 8% everywhere.',
          downside: 'Small effect, and it depends on people answering.',
        },
      ],
    },
  ],
  conditions: [
    { key: 'y1', label: 'Heat wave next summer' },
    { key: 'y10', label: 'Heat wave in year 10' },
  ],
  metric: { name: 'Dangerous heat exposure', unit: 'k person-days', better: 'lower' },
  run: (plan) => ({ values: [heatExposure(plan, 1), heatExposure(plan, 10)] }),
  report: (plan, result) => {
    const [now, later] = result.values as [number, number];
    const ending =
      now <= 80 && later <= 75 ? 'cool' : later <= 70 ? 'slow' : now <= 80 ? 'quickfade' : 'scorched';
    return {
      ending,
      gained: `Exposure falls from 100k person-days to **${now}k** next summer and **${later}k** in year 10.`,
      vulnerable:
        now > later
          ? 'The first summers are the dangerous ones: most of your protection is still growing.'
          : later >= now
            ? 'Your protection does not grow, and parts of it wear out. The city is no safer in a decade.'
            : 'Eastfield still carries the largest share of the risk.',
      driver: has(plan, 'trees')
        ? 'Trees are the strongest long-term measure here and the weakest short-term one. The test year decides whether they look good.'
        : has(plan, 'roofs')
          ? 'Roofs work at once but only as long as they are maintained.'
          : 'Cooling centres help exactly the people who reach them. Access, not capacity, was the limit.',
    };
  },
  endings: {
    cool: 'Cooler now and later',
    slow: 'A cooler city, eventually',
    quickfade: 'Relief that fades',
    scorched: 'Still too hot',
  },
  model: {
    mechanics:
      'Three neighbourhoods each carry a share of heat exposure. Each measure multiplies a neighbourhood’s exposure by a factor. Trees reach 10% of their effect in year one and full effect by year ten. Unmaintained roofs lose half their effect by year ten.',
    inputs: hoods
      .map(
        (h) =>
          `**${h.name}** · ${h.exposure}k person-days · ${h.elderly * 100}% of risk among older residents`,
      )
      .join('\n'),
    leftOut:
      'Air conditioning at home, power outages, humidity, tree mortality, and the cost of water for new trees.',
    sources: [
      source('U.S. EPA · heat islands', 'https://www.epa.gov/heatislands'),
      source(
        'U.S. EPA · trees and vegetation',
        'https://www.epa.gov/heatislands/using-trees-and-vegetation-reduce-heat-islands',
      ),
      source('U.S. EPA · cool roofs', 'https://www.epa.gov/heatislands/using-cool-roofs-reduce-heat-islands'),
    ],
  },
};

// ─── The Battery Afterlife · test, repurpose or recycle ───────────────────
const markets = {
  high: { label: 'Metal prices stay high', metal: 3, storage: 4 },
  crash: { label: 'Metal prices crash', metal: 1, storage: 4 },
  boom: { label: 'Grid storage boom', metal: 2, storage: 7 },
} as const;
type Market = keyof typeof markets;

/** Value recovered from 1,000 used packs, in $ thousands per pack-batch (fictional units: credits). */
export function batteryValue(plan: readonly string[], market: Market) {
  const m = markets[market];
  const healthy = 0.6;
  const tested = has(plan, 'test');
  const repurpose = has(plan, 'repurpose');
  const recycle = has(plan, 'recycle');
  const contract = has(plan, 'contract');
  const storageRate = contract ? Math.max(m.storage, 5) : m.storage;
  let value = 0;
  let stockpiled = 0;
  if (repurpose) {
    // Untested packs include weak ones; a fifth of the second-life units fail and cost money to pull.
    const reused = tested ? healthy : 0.8;
    const failures = tested ? 0 : 0.2;
    value += reused * 10 * (storageRate / 5) - failures * 10 * 1.5;
    const rest = 1 - reused;
    if (recycle || has(plan, 'recycle2')) value += rest * 10 * (m.metal / 3) * 0.8;
    else stockpiled += rest;
  } else if (recycle || has(plan, 'recycle2')) {
    // Testing before recycling lets healthy packs be sold whole for a small premium.
    value += tested
      ? healthy * 10 * (storageRate / 7) + (1 - healthy) * 10 * (m.metal / 3) * 0.8
      : 10 * (m.metal / 3) * 0.8;
  } else {
    value += tested ? healthy * 10 * (storageRate / 7) : 0;
    stockpiled += tested ? 1 - healthy : 1;
  }
  if (has(plan, 'stockpile')) value += stockpiled * 10 * (market === 'crash' ? 0.1 : 0.5);
  return { value: r1(value), stockpiled: r1(stockpiled * 1000) };
}

const marketKeys = Object.keys(markets) as Market[];

export const batteryAfterlife: Scenario = {
  id: 'f8',
  forecast: {
    keywords: ['lithium', 'battery', 'recycling'],
    idea: 'Will the price of battery-grade lithium carbonate end this year higher than it started?',
  },
  slug: 'battery-afterlife',
  group: 'energy',
  title: 'The Battery Afterlife',
  short: 'Battery Afterlife',
  domain: 'Materials',
  hook: 'A thousand used EV batteries arrive. Test, reuse or recycle them before prices move.',
  intro:
    'Your regional depot receives **1,000 used electric-vehicle battery packs** a year. About **60%** still hold enough charge for gentler work, but nobody knows which ones until they are tested.',
  budget: 8,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Build one capability',
      brief: () => 'You will be judged on value recovered under three possible markets.',
      options: [
        {
          code: 'test',
          label: 'Build a test line',
          cost: 3,
          promise: 'Grade every pack so healthy ones can be sold or reused safely.',
          downside: 'Testing alone earns little unless someone buys what passes.',
        },
        {
          code: 'repurpose',
          label: 'Assemble storage units',
          cost: 4,
          promise: 'Turn used packs into stationary batteries for solar farms and buildings.',
          downside: 'Without testing, weak packs slip through and about a fifth of units fail.',
        },
        {
          code: 'recycle',
          label: 'Contract a recycler',
          cost: 4,
          promise: 'Recover lithium, nickel and cobalt from every pack.',
          downside: 'Worth only what the metals fetch, and it destroys packs that still work.',
        },
      ],
    },
    {
      heading: 'The price shock',
      brief: (prior) => {
        const news =
          'Lithium prices have **swung wildly**: up several-fold, then down again. Analysts disagree on the next two years. A utility, meanwhile, is asking about second-life storage.';
        const impact: Record<string, string> = {
          test: 'Your test line shows 60% of packs are healthy. You still need somewhere for both piles to go.',
          repurpose: 'Your first storage units are running, but two failed in the field from weak cells.',
          recycle: 'Your recycler pays by the metal content. A price crash would cut your returns sharply.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'contract',
          label: 'Sign a storage contract',
          cost: 2,
          promise: 'Lock in a buyer for second-life storage at a fair price.',
          downside: 'Pointless if you have nothing to sell as storage.',
          requires: (prior) => prior[0] !== 'recycle',
        },
        {
          code: 'repurpose',
          label: 'Add storage assembly',
          cost: 4,
          promise: 'Use healthy packs as storage units.',
          downside: 'More capital, and value depends on storage demand.',
          requires: (prior) => prior[0] === 'test',
        },
        {
          code: 'test',
          label: 'Add testing',
          cost: 3,
          promise: 'Screen packs before they go into storage units.',
          downside: 'Costs money to avoid failures you might have tolerated.',
          requires: (prior) => prior[0] !== 'test',
        },
        {
          code: 'recycle2',
          label: 'Recycle the rest',
          cost: 3,
          promise: 'Send packs that fail testing, or that you cannot use, to a recycler.',
          downside: 'Pays only what metals are worth.',
          requires: (prior) => prior[0] !== 'recycle',
        },
        {
          code: 'stockpile',
          label: 'Store and wait',
          cost: 0,
          promise: 'Keep leftover packs until prices recover.',
          downside: 'Stored lithium batteries are a fire risk and lose value if prices stay low.',
        },
      ],
    },
  ],
  conditions: marketKeys.map((k) => ({ key: k, label: markets[k].label })),
  metric: { name: 'Value recovered', unit: 'credits', better: 'higher' },
  run: (plan) => {
    const runs = marketKeys.map((k) => batteryValue(plan, k));
    return {
      values: runs.map((r) => r.value),
      lines: runs.map((r) => (r.stockpiled ? [`${r.stockpiled} packs stockpiled`] : ['No packs stockpiled'])),
    };
  },
  report: (plan, result) => {
    const worst = Math.min(...result.values);
    const pile = batteryValue(plan, 'high').stockpiled;
    const ending =
      worst >= 4.5 && pile === 0 ? 'circular' : worst >= 4 ? 'piles' : worst >= 3 ? 'exposed' : 'waste';
    return {
      ending,
      gained: `Value recovered ranged from **${worst}** to **${Math.max(...result.values)}** credits across markets.`,
      vulnerable: pile
        ? `${pile} packs sit in storage: a fire risk and a bet on future prices.`
        : worst < 4
          ? 'One market leaves you with little: the plan leans on a single price.'
          : 'Little. Each pack has a destination in every market tested.',
      driver: has(plan, 'test')
        ? 'Testing turns a mixed pile into two known ones. Its value appears only when both piles have a buyer.'
        : has(plan, 'repurpose')
          ? 'Second-life storage pays most when storage demand is strong and weak packs are screened out.'
          : 'Recycling converts batteries into metal prices. That is simple, and fully exposed to the market.',
    };
  },
  endings: {
    circular: 'A working loop',
    piles: 'Profit with a pile',
    exposed: 'At the market’s mercy',
    waste: 'A costly heap',
  },
  model: {
    mechanics:
      'A batch of 1,000 packs is worth 10 credits at reference prices. Healthy packs (60%) can become storage, valued by storage demand. All packs can be recycled at 80% of metal value. Untested storage units include weak packs, and failures cost money to remove. Stored packs are valued at half or less of their worth.',
    inputs: marketKeys
      .map(
        (k) =>
          `**${markets[k].label}** · metal index ${markets[k].metal} · storage index ${markets[k].storage}`,
      )
      .join('\n'),
    leftOut:
      'Transport, safety regulation, chemistry differences, refurbishment labour and battery ageing in second life.',
    sources: [
      source(
        'U.S. DOE · vehicle battery research, including reuse and recycling',
        'https://www.energy.gov/cmei/vehicles/batteries',
      ),
      source('ReCell Center · battery recycling research', 'https://recellcenter.org/'),
      source(
        'IEA · Global Critical Minerals Outlook',
        'https://www.iea.org/reports/global-critical-minerals-outlook-2024',
      ),
    ],
  },
};
