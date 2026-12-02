import { source } from '../page.js';
import type { Scenario } from './engine.js';

const r1 = (x: number) => Math.round(x * 10) / 10;
const has = (plan: readonly string[], code: string) => plan.includes(code);
const frac = (x: number) => Math.max(0, Math.min(1, x));

// ─── The Rising Waterfront · protecting neighbourhoods from surge ─────────
const storms = {
  today: { label: 'Storm surge today', surge: 1.9, rise: 0, sinking: 0 },
  later: { label: 'Same storm in 2060', surge: 1.9, rise: 0.5, sinking: 0.2 },
  extreme: { label: 'Record storm today', surge: 3.2, rise: 0, sinking: 0 },
} as const;
type Storm = keyof typeof storms;

/** Homes flooded (count) across three neighbourhoods. */
export function floodedHomes(plan: readonly string[], key: Storm) {
  const s = storms[key];
  const wall = has(plan, 'seawall') ? 3.0 + (has(plan, 'raise') ? 0.5 : 0) : 0;
  const marshReduction = has(plan, 'wetlands') ? 0.4 + (key === 'later' ? 0.2 : 0) : 0;
  const hoods = [
    { name: 'Harbourside', homes: 400, ground: 1.6, walled: true, wetland: 0, extra: 0 },
    { name: 'Marsh End', homes: 300, ground: 1.0, walled: false, wetland: marshReduction, extra: s.sinking },
    { name: 'Old Pier', homes: 200, ground: 1.4, walled: true, wetland: marshReduction * 0.5, extra: 0 },
  ];
  let flooded = 0;
  for (const h of hoods) {
    const water =
      s.surge + s.rise + h.extra - h.wetland - (has(plan, 'pumps') && h.name !== 'Old Pier' ? 0.3 : 0);
    let homes = h.homes;
    if (h.name === 'Marsh End')
      homes *= 1 - (has(plan, 'buyouts') ? 0.4 : 0) - (has(plan, 'morebuy') ? 0.3 : 0);
    if (h.name === 'Old Pier' && has(plan, 'elevate')) homes *= 0.4;
    // A wall holds completely until overtopped, then fails and floods everything behind it.
    if (h.walled && wall) {
      if (water <= wall) continue;
      flooded += homes;
      continue;
    }
    flooded += homes * frac((water - h.ground) / 1.5);
  }
  return Math.round(flooded);
}

const stormKeys = Object.keys(storms) as Storm[];

export const risingWaterfront: Scenario = {
  id: 'f5',
  forecast: {
    keywords: ['sea level', 'flood', 'hurricane', 'storm surge'],
    idea: 'Will next year’s Atlantic hurricane season produce more named storms than the midpoint of NOAA’s May outlook?',
  },
  art: 'waterfront',
  slug: 'waterfront',
  group: 'horizons',
  title: 'The Rising Waterfront',
  short: 'Rising Waterfront',
  domain: 'Coastal flooding',
  hook: 'Three neighbourhoods, one budget, rising seas. Wall, wetland or move?',
  intro:
    'Saltmouth has **900 homes** near the water: 400 in busy **Harbourside**, 300 in low-lying **Marsh End** and 200 in historic **Old Pier**. A big storm surge would flood hundreds of them.',
  budget: 12,
  unit: 'credits',
  steps: [
    {
      heading: 'Choose your main defence',
      brief: () => 'You will be tested on a storm today, the same storm in 2060, and a record storm today.',
      options: [
        {
          code: 'seawall',
          label: 'Build a seawall',
          cost: 8,
          promise: 'A 3-metre wall keeps Harbourside and Old Pier completely dry up to its crest.',
          downside: 'If water tops the wall, everything behind it floods at once. Marsh End is outside it.',
        },
        {
          code: 'wetlands',
          label: 'Restore wetlands',
          cost: 5,
          promise: 'Marshes knock 0.4 m off surges in Marsh End and help Old Pier, growing as they mature.',
          downside: 'Partial protection: they reduce flooding but never stop it.',
        },
        {
          code: 'buyouts',
          label: 'Fund voluntary buyouts',
          cost: 4,
          promise: 'Help 40% of Marsh End households move to higher ground, permanently.',
          downside: 'Breaks up a community and does nothing for the other neighbourhoods.',
        },
      ],
    },
    {
      heading: 'The survey',
      brief: (prior) => {
        const news =
          'A new survey finds **Marsh End is sinking** about 5 mm a year. By 2060 its effective sea level will be 0.2 m higher than elsewhere.';
        const impact: Record<string, string> = {
          seawall: 'Your wall protects Harbourside and Old Pier, but Marsh End sits outside it.',
          wetlands: 'Your wetlands can build up sediment over time, keeping pace with some of the sinking.',
          buyouts: 'Your buyouts moved some families, but most of Marsh End remains.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'raise',
          label: 'Raise the wall',
          cost: 4,
          promise: 'Add half a metre to the wall’s crest.',
          downside: 'Higher stakes if it is ever overtopped.',
          requires: (prior) => prior[0] === 'seawall',
        },
        {
          code: 'morebuy',
          label: 'Expand buyouts',
          cost: 4,
          promise: 'Offer buyouts to another 30% of Marsh End.',
          downside: 'Fewer neighbours left behind to keep the community going.',
        },
        {
          code: 'pumps',
          label: 'Install pump stations',
          cost: 3,
          promise: 'Pump out floodwater in Harbourside and Marsh End, lowering levels about 0.3 m.',
          downside: 'Needs power during the storm and does not help Old Pier.',
        },
        {
          code: 'elevate',
          label: 'Elevate Old Pier homes',
          cost: 3,
          promise: 'Raise 60% of Old Pier’s historic homes above flood level.',
          downside: 'Changes the look of a historic district.',
        },
      ],
    },
  ],
  conditions: stormKeys.map((k) => ({ key: k, label: storms[k].label })),
  metric: { name: 'Homes flooded', unit: 'homes', better: 'lower', digits: 0 },
  run: (plan) => ({ values: stormKeys.map((k) => floodedHomes(plan, k)) }),
  report: (plan, result) => {
    const worst = Math.max(...result.values);
    const ending =
      worst <= 300
        ? 'safe'
        : has(plan, 'seawall') && result.values[2]! >= 500
          ? 'overtopped'
          : result.values[1]! <= 450
            ? 'partial'
            : 'flooded';
    return {
      ending,
      gained: `Flooded homes: **${result.values[0]}** today and **${result.values[1]}** in 2060, out of 900.`,
      vulnerable:
        result.values[2]! >= 500
          ? 'A storm bigger than the design tops the wall and floods everything behind it.'
          : result.values[1]! > result.values[0]!
            ? 'Rising seas and sinking land make the same storm worse by 2060.'
            : 'Marsh End remains the most exposed neighbourhood.',
      driver: has(plan, 'seawall')
        ? 'A wall gives complete protection up to its height and none beyond it. The size of the storm decided everything.'
        : has(plan, 'wetlands')
          ? 'Wetlands never stop a flood, but they keep helping as storms grow and seas rise.'
          : 'Moving people out of harm’s way is permanent, but only for those who move.',
    };
  },
  endings: {
    safe: 'Ready for 2060',
    overtopped: 'Over the wall',
    partial: 'Some streets underwater',
    flooded: 'A city underwater',
  },
  model: {
    mechanics:
      'Each neighbourhood floods in proportion to how far the water rises above its ground level, reaching every home at 1.5 m above ground. Walled neighbourhoods stay dry until water tops the wall, then flood entirely. Wetlands and pumps lower the effective water level; buyouts and elevation remove homes from harm.',
    inputs:
      stormKeys
        .map(
          (k) =>
            `**${storms[k].label}** · surge ${storms[k].surge} m · sea-level rise ${storms[k].rise} m · Marsh End sinking ${storms[k].sinking} m`,
        )
        .join('\n') + '\nGround: Harbourside 1.6 m · Marsh End 1.0 m · Old Pier 1.4 m',
    leftOut:
      'Wave action, rainfall flooding, the cost of damage, insurance, and the social effects of moving.',
    sources: [
      source(
        'NOAA · 2022 Sea Level Rise Technical Report',
        'https://oceanservice.noaa.gov/hazards/sealevelrise/',
      ),
      source(
        'NOAA Fisheries · living shorelines',
        'https://www.fisheries.noaa.gov/insight/understanding-living-shorelines',
      ),
      source('U.S. Climate Resilience Toolkit · coasts', 'https://toolkit.climate.gov/topic/coasts'),
    ],
  },
};

// ─── The Library of 2125 · preservation risk and staff capacity ───────────
const futures = {
  quiet: { label: 'A quiet century', disaster: 0, vendor: 1 },
  disaster: { label: 'A data centre is destroyed', disaster: 1, vendor: 1 },
  vendor: { label: 'Software vendors vanish', disaster: 0, vendor: 1.6 },
} as const;
type Future = keyof typeof futures;

/** Share of the 100,000-item collection (%) expected to be unusable in 2125. */
export function archiveLoss(plan: readonly string[], key: Future) {
  const f = futures[key];
  const storage = f.disaster
    ? (has(plan, 'copies') ? 0.01 : 0.3) * (has(plan, 'offline') ? 0.3 : 1)
    : has(plan, 'copies')
      ? 0.005
      : 0.03;
  const format = (has(plan, 'migrate') ? 0.05 : 0.15) * f.vendor;
  const corruption = has(plan, 'curator') ? 0.03 : has(plan, 'triage') ? 0.06 : 0.1;
  // 12% of the collection sits in an orphaned CAD format discovered in year two.
  const orphanRecovered = has(plan, 'emulate') ? 0.9 : has(plan, 'reverse') ? 0.6 : 0;
  const orphanLoss = 0.12 * (1 - orphanRecovered) * (f.vendor > 1 ? 1 : 0.9);
  const survive = (1 - storage) * (1 - format) * (1 - corruption);
  return r1((1 - survive * (1 - orphanLoss / 0.88)) * 100);
}

const futureKeys = Object.keys(futures) as Future[];

export const library2125: Scenario = {
  id: 'f7',
  forecast: {
    keywords: ['archive', 'preservation', 'digital'],
    idea: 'Will a national library announce a new long-term digital preservation programme this year?',
  },
  slug: 'library-2125',
  group: 'horizons',
  title: 'The Library of 2125',
  short: 'Library of 2125',
  domain: 'Digital preservation',
  hook: 'Keep 100,000 digital files readable for a century. Then find a format nobody can open.',
  intro:
    'The Riverside Archive holds **100,000 digital items**: photos, maps, recordings and design files. Disks fail, formats go obsolete and bits silently flip. You have **9 credits** to keep it readable until 2125.',
  budget: 9,
  unit: 'credits',
  steps: [
    {
      heading: 'Year 1 · Your first priority',
      brief: () =>
        'The plan is tested on a quiet century, a lost data centre and the disappearance of software vendors.',
      options: [
        {
          code: 'copies',
          label: 'Keep three copies',
          cost: 4,
          promise: 'Store copies in three distant places so no single disaster can erase the collection.',
          downside: 'Three copies of an unreadable file are still unreadable.',
        },
        {
          code: 'migrate',
          label: 'Migrate formats',
          cost: 4,
          promise: 'Convert common files to open, documented formats that future software can read.',
          downside: 'Migration can lose detail, and it only covers formats you know about.',
        },
        {
          code: 'curator',
          label: 'Hire a curator',
          cost: 3,
          promise:
            'A digital preservation specialist runs regular integrity checks and repairs silent corruption.',
          downside: 'One person cannot replace lost copies or rescue obsolete formats.',
        },
      ],
    },
    {
      heading: 'Year 2 · The format nobody can open',
      brief: (prior) => {
        const news =
          'An audit finds **12% of the collection** is in a 1990s engineering-drawing format. The company that made the software is long gone, and no current program opens it.';
        const impact: Record<string, string> = {
          copies: 'You have three safe copies of 12,000 files nobody can read.',
          migrate: 'Your migration tools do not recognise the format. It was missed.',
          curator: 'Your curator found the problem. Fixing it is another matter.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'emulate',
          label: 'Build an emulator',
          cost: 3,
          promise:
            'Recreate the old computer and software so the files open as they once did. Recovers about 90%.',
          downside: 'Emulators need maintaining too, and few people know how to use them.',
        },
        {
          code: 'reverse',
          label: 'Reverse-engineer it',
          cost: 2,
          promise: 'Pay specialists to document the format and write a converter. Recovers about 60%.',
          downside: 'Some features will never be decoded.',
        },
        {
          code: 'offline',
          label: 'Add an offline copy',
          cost: 2,
          promise: 'Keep one more copy on disconnected media in a vault.',
          downside: 'Does nothing for the unreadable files.',
        },
        {
          code: 'triage',
          label: 'Accept the loss',
          cost: 0,
          promise: 'Record what is lost and redirect staff time to routine integrity checks.',
          downside: '12,000 drawings become unreadable.',
        },
      ],
    },
  ],
  conditions: futureKeys.map((k) => ({ key: k, label: futures[k].label })),
  metric: { name: 'Collection unreadable by 2125', unit: '%', better: 'lower' },
  run: (plan) => ({ values: futureKeys.map((k) => archiveLoss(plan, k)) }),
  report: (plan, result) => {
    const worst = Math.max(...result.values);
    const ending = worst <= 33 ? 'kept' : worst <= 38 ? 'mostly' : worst <= 43 ? 'holes' : 'dark';
    return {
      ending,
      gained: `About **${r1(100 - result.values[0]!)}%** of the collection stays readable in a quiet century.`,
      vulnerable:
        result.values[1]! > result.values[0]! + 10
          ? 'One lost building would take a large share of the collection with it.'
          : result.values[2]! > result.values[0]! + 5
            ? 'Format obsolescence remains your biggest long-term risk.'
            : 'Silent corruption and unknown formats are still possible.',
      driver: has(plan, 'copies')
        ? 'Copies protect against losing the bits. They do nothing for bits nobody can interpret.'
        : has(plan, 'migrate')
          ? 'Migration protects meaning, but only for formats you recognise in time.'
          : 'A curator catches slow decay, but a disaster or a dead format needs other defences.',
    };
  },
  endings: {
    kept: 'Two-thirds safe in every future',
    mostly: 'Mostly saved',
    holes: 'An archive with holes',
    dark: 'A digital dark age',
  },
  model: {
    mechanics:
      'Each item survives if it avoids three independent risks over the century: losing the storage, losing the ability to interpret its format, and silent corruption. The orphaned format adds a fourth risk for 12% of the collection unless recovered.',
    inputs:
      'Storage loss: 3% (0.5% with copies), or 30% if a data centre is destroyed (1% with copies). Format loss: 15% (5% with migration), ×1.6 if vendors vanish. Corruption: 10% (3% with a curator, 6% with triage).',
    leftOut:
      'Costs over time, legal rights, metadata, changing collections and how future researchers will use the files.',
    sources: [
      source('Library of Congress · digital preservation', 'https://www.digitalpreservation.gov/'),
      source(
        'Library of Congress · recommended formats statement',
        'https://www.loc.gov/preservation/resources/rfs/',
      ),
      source('LOCKSS · lots of copies keep stuff safe', 'https://www.lockss.org/'),
    ],
  },
};

// ─── The Night Sky Agreement · coverage vs astronomy ──────────────────────
const skies = {
  twilight: { label: 'Twilight surveys', low: 1, high: 1.8 },
  allnight: { label: 'All-night surveys', low: 0.6, high: 1.4 },
  rival: { label: 'A rival constellation launches', low: 1.6, high: 2.2 },
} as const;
type Sky = keyof typeof skies;

/** Percentage of wide-field survey images with satellite streaks. */
export function streaked(plan: readonly string[], key: Sky) {
  const s = skies[key];
  let base = has(plan, 'low') ? 20 * s.low : has(plan, 'high') ? 14 * s.high : 24 * s.low;
  if (has(plan, 'mixed')) base = 17 * (s.low + s.high) * 0.5;
  if (has(plan, 'dark')) base *= 0.5;
  if (has(plan, 'share')) base *= key === 'rival' && !has(plan, 'treaty') ? 0.85 : 0.7;
  if (has(plan, 'treaty') && key === 'rival') base *= 0.7;
  if (has(plan, 'software')) base *= 0.8;
  return r1(base);
}

/** Share of the region with continuous coverage (%). */
export const skyCoverage = (plan: readonly string[]) =>
  (has(plan, 'low') ? 90 : has(plan, 'high') ? 98 : 94) - (has(plan, 'dark') ? 4 : 0);

const skyKeys = Object.keys(skies) as Sky[];

export const nightSky: Scenario = {
  id: 'f9',
  forecast: {
    keywords: ['satellite', 'orbit', 'astronomy', 'starlink'],
    idea: 'Will more than 2,500 satellites be launched worldwide this year?',
  },
  art: 'nightsky',
  slug: 'night-sky',
  group: 'horizons',
  title: 'The Night Sky Agreement',
  short: 'Night Sky',
  domain: 'Space & astronomy',
  hook: 'Broker a deal between a satellite internet company and a mountaintop observatory.',
  intro:
    'Skylane wants to launch thousands of satellites to bring internet to remote regions. The Cerro Alto observatory warns their reflected sunlight will **streak its survey images**. You mediate, with **6 concession points** to spend.',
  budget: 6,
  unit: 'points',
  steps: [
    {
      heading: 'Round 1 · Choose the orbit',
      brief: () =>
        'Outcomes are tested on twilight surveys, all-night surveys and a rival constellation launching later.',
      options: [
        {
          code: 'low',
          label: 'Low orbit, 550 km',
          cost: 2,
          promise: 'Satellites in Earth’s shadow for more of the night, so fewer streaks after twilight.',
          downside: 'Needs more satellites for coverage, and leaves small gaps.',
        },
        {
          code: 'high',
          label: 'High orbit, 1,200 km',
          cost: 1,
          promise: 'Fewer satellites give near-total coverage.',
          downside: 'Sunlit much longer each night, so they streak more images, especially at twilight.',
        },
        {
          code: 'mixed',
          label: 'Mixed shells',
          cost: 2,
          promise: 'Split the fleet between altitudes to balance coverage and darkness.',
          downside: 'A compromise that is best at nothing.',
        },
      ],
    },
    {
      heading: 'Round 2 · The rival filing',
      brief: (prior) => {
        const news =
          'A second company files to launch **10,000 satellites** at about 1,100 km within five years. It has not joined the talks.';
        const impact: Record<string, string> = {
          low: 'Your low shell will be largely below the rival’s satellites, which will stay sunlit longer.',
          high: 'Your high shell would sit near the rival’s, doubling the brightest band of sky.',
          mixed: 'Half your fleet would share altitude with the rival.',
        };
        return `${news}\n\n${impact[prior[0]!] ?? ''}`;
      },
      options: [
        {
          code: 'dark',
          label: 'Darkening and visors',
          cost: 2,
          promise: 'Dark coatings and sunshades halve each satellite’s brightness.',
          downside: 'Adds heat and weight. Coverage drops slightly.',
        },
        {
          code: 'share',
          label: 'Share orbit data',
          cost: 1,
          promise: 'Precise positions let telescopes avoid satellites, cutting streaks 30%.',
          downside: 'Only works for operators who share. The rival does not.',
        },
        {
          code: 'treaty',
          label: 'Push an industry code',
          cost: 2,
          promise: 'Bring the rival into a brightness-and-data-sharing code before it launches.',
          downside: 'Only matters if the rival actually launches.',
        },
        {
          code: 'software',
          label: 'Fund streak removal',
          cost: 1,
          promise: 'Software masks streaks in survey images, saving about 20% of affected frames.',
          downside: 'Masked pixels are still lost data.',
        },
      ],
    },
    {
      heading: 'Round 3 · Final concession',
      brief: (prior) =>
        prior.includes('dark')
          ? 'Skylane says the coatings are working. The observatory asks for one more measure.'
          : 'The observatory says streaks are still common. Skylane offers one more concession.',
      options: [
        {
          code: 'share',
          label: 'Share orbit data',
          cost: 1,
          promise: 'Telescopes schedule around known satellites.',
          downside: 'The rival still will not share.',
          requires: (prior) => !prior.includes('share'),
        },
        {
          code: 'software',
          label: 'Fund streak removal',
          cost: 1,
          promise: 'Masking software rescues about 20% of affected frames.',
          downside: 'Lost pixels stay lost.',
          requires: (prior) => !prior.includes('software'),
        },
        {
          code: 'close',
          label: 'Close the deal',
          cost: 0,
          promise: 'Sign now with what you have.',
          downside: 'No further protection.',
        },
      ],
    },
  ],
  conditions: skyKeys.map((k) => ({ key: k, label: skies[k].label })),
  metric: { name: 'Survey images streaked', unit: '%', better: 'lower' },
  run: (plan) => ({
    values: skyKeys.map((k) => streaked(plan, k)),
    lines: skyKeys.map(() => [`${skyCoverage(plan)}% coverage`]),
  }),
  report: (plan, result) => {
    const worst = Math.max(...result.values);
    const coverage = skyCoverage(plan);
    const ending =
      worst <= 13.5 && coverage >= 90 ? 'shared' : worst <= 13.5 ? 'dark' : worst <= 18 ? 'streaky' : 'lost';
    return {
      ending,
      gained: `Coverage reaches **${coverage}%** of the region; streaked images range from **${Math.min(...result.values)}%** to **${worst}%**.`,
      vulnerable:
        result.values[2]! > result.values[1]! + 5
          ? 'A rival constellation outside the agreement undoes much of what you negotiated.'
          : coverage < 90
            ? 'Remote users are left with coverage gaps.'
            : 'Twilight observations, used to find near-Earth asteroids, still suffer most.',
      driver: has(plan, 'low')
        ? 'Lower satellites enter Earth’s shadow sooner, so the darkest hours stay clearer.'
        : has(plan, 'high')
          ? 'Higher satellites cover more ground but stay sunlit longer, which is what astronomers see.'
          : 'Splitting altitudes splits the trade-off; neither side gets its best case.',
    };
  },
  endings: {
    shared: 'A shared sky',
    dark: 'Dark but patchy',
    streaky: 'A streaky compromise',
    lost: 'A lost sky',
  },
  model: {
    mechanics:
      'Each orbit has a base share of streaked survey images, scaled by survey type. Darkening, shared orbit data, an industry code and streak removal each multiply that share down. The rival constellation increases streaks unless it joins the code.',
    inputs: skyKeys
      .map(
        (k) =>
          `**${skies[k].label}** · low-orbit factor ${skies[k].low} · high-orbit factor ${skies[k].high}`,
      )
      .join('\n'),
    leftOut:
      'Radio interference, space debris, launch emissions, satellite lifetimes and the business case for each orbit.',
    sources: [
      source('IAU Centre for the Protection of the Dark and Quiet Sky', 'https://cps.iau.org/'),
      source(
        'NOIRLab · SATCON1 report on satellite constellations',
        'https://noirlab.edu/public/products/techdocs/techdoc003/',
      ),
    ],
  },
};

// ─── The Return of the River · habitat, flood risk and access ─────────────
const horizons = {
  y2: { label: 'Year 2', mature: 0.2 },
  y20: { label: 'Year 20', mature: 1 },
  flood: { label: 'Year 20, big flood', mature: 1 },
} as const;
type Horizon = keyof typeof horizons;

/** Habitat score 0–100 (higher is better), with flood damage and access tracked separately. */
export function riverState(plan: readonly string[], key: Horizon) {
  const h = horizons[key];
  let habitat = 25;
  let flood = 40;
  let access = 30;
  if (has(plan, 'dam')) {
    const sediment = has(plan, 'staged') ? 0.3 : 1;
    habitat += 45 * h.mature - (key === 'y2' ? 25 * sediment : 0);
    flood += 5;
  }
  if (has(plan, 'levees')) {
    habitat += 20 * h.mature;
    flood -= 20;
  }
  if (has(plan, 'park')) {
    access += 40;
    habitat += 3;
    flood += 5;
  }
  if (has(plan, 'fishway')) habitat += 15;
  if (has(plan, 'buyout')) {
    flood -= 15;
    habitat += 8 * h.mature;
  }
  if (has(plan, 'trails')) access += 20;
  if (key === 'flood') flood *= 2;
  return {
    habitat: Math.round(Math.max(0, Math.min(100, habitat))),
    flood: Math.round(flood),
    access: Math.min(100, access),
  };
}

const horizonKeys = Object.keys(horizons) as Horizon[];

export const riverReturn: Scenario = {
  id: 'f11',
  forecast: {
    keywords: ['dam', 'river', 'restoration', 'salmon'],
    idea: 'Will removal of a U.S. dam taller than 10 metres begin this year?',
  },
  slug: 'river',
  group: 'horizons',
  title: 'The Return of the River',
  short: 'River Return',
  domain: 'Restoration',
  hook: 'Remove a dam, give the river room, or open the waterfront? Restore a river people can use.',
  intro:
    'The Wren River was dammed a century ago and squeezed between levees. Its salmon runs are gone, floods back up into town, and fences keep people from the water. Habitat scores **25 out of 100**.',
  budget: 10,
  unit: 'credits',
  steps: [
    {
      heading: 'Phase 1 · The big move',
      brief: () => 'Results are checked at year 2, year 20, and year 20 with a big flood.',
      options: [
        {
          code: 'dam',
          label: 'Remove the dam',
          cost: 6,
          promise: 'Reopen 40 km of river to migrating fish. The largest habitat gain possible.',
          downside:
            'The reservoir’s stored sediment will wash downstream, and a little flood storage is lost.',
        },
        {
          code: 'levees',
          label: 'Set the levees back',
          cost: 5,
          promise: 'Give the river room to spread in floods: lower flood damage and new side channels.',
          downside: 'Fish still cannot pass the dam.',
        },
        {
          code: 'park',
          label: 'Open the waterfront',
          cost: 3,
          promise: 'Replace fences with a riverside park, so people can reach the water.',
          downside: 'Little for fish, and more people near the water when floods come.',
        },
      ],
    },
    {
      heading: 'Phase 2 · The study results',
      brief: (prior) => {
        const impact: Record<string, string> = {
          dam: 'Engineers report **2 million m³ of sediment** behind the dam. Released at once, it would smother spawning gravel for two years.',
          levees:
            'The dam’s owner says its old fish ladder has failed. Without a new one, fish cannot reach the restored channels.',
          park: 'Visitors love the park, but the river beside it is still lifeless, and the 100-year flood map now includes it.',
        };
        return impact[prior[0]!] ?? '';
      },
      options: [
        {
          code: 'staged',
          label: 'Stage the drawdown',
          cost: 2,
          promise: 'Lower the reservoir gradually so sediment moves in smaller pulses.',
          downside: 'Slower, and a little damage still happens.',
          requires: (prior) => prior[0] === 'dam',
        },
        {
          code: 'fishway',
          label: 'Build a fishway',
          cost: 3,
          promise: 'A modern fish passage lets salmon past the dam.',
          downside: 'Helps fish, but the river stays a reservoir upstream.',
          requires: (prior) => prior[0] !== 'dam',
        },
        {
          code: 'buyout',
          label: 'Buy floodplain land',
          cost: 3,
          promise: 'Purchase low-lying fields so floods can spread there, creating wetland.',
          downside: 'Farmland goes out of production.',
        },
        {
          code: 'trails',
          label: 'Build river trails',
          cost: 1,
          promise: 'Paths and launches so people can use the restored river.',
          downside: 'No ecological gain.',
        },
      ],
    },
  ],
  conditions: horizonKeys.map((k) => ({ key: k, label: horizons[k].label })),
  metric: { name: 'Habitat score', unit: '/100', better: 'higher', digits: 0 },
  run: (plan) => {
    const runs = horizonKeys.map((k) => riverState(plan, k));
    return {
      values: runs.map((r) => r.habitat),
      lines: runs.map((r) => [`Flood damage index ${r.flood}`, `Access ${r.access}/100`]),
    };
  },
  report: (plan, result) => {
    const [early, late] = result.values as [number, number, number];
    const state = riverState(plan, 'flood');
    const ending =
      late >= 70 && state.flood <= 70
        ? 'living'
        : late >= 70
          ? 'wild'
          : state.access >= 70
            ? 'park'
            : 'channel';
    return {
      ending,
      gained: `Habitat rises from 25 to **${late}** by year 20; access reaches **${state.access}/100**.`,
      vulnerable:
        early < 25
          ? 'The first years look worse than doing nothing: sediment smothers the river before it recovers.'
          : state.flood > 70
            ? 'A big flood still does serious damage downstream.'
            : 'Upstream land use and water temperature could still limit the fish.',
      driver: has(plan, 'dam')
        ? 'Dam removal makes the biggest difference over decades and the worst impression in year two.'
        : has(plan, 'levees')
          ? 'Giving the river room cuts flood risk and builds habitat, but only if fish can get there.'
          : 'A park brings people to the river. It does not bring the river back to life.',
    };
  },
  endings: {
    living: 'A living river',
    wild: 'Wild but risky',
    park: 'A river park',
    channel: 'Still a channel',
  },
  model: {
    mechanics:
      'Habitat starts at 25. Each action adds habitat, scaled by how mature it is in the test year (20% at year 2). Releasing sediment at once costs 25 points in year 2. Flood damage and access are tracked separately; a big flood doubles damage.',
    inputs:
      'Start: habitat 25 · flood damage 40 · access 30. Dam removal +45 habitat when mature. Levee setback +20 habitat, −20 flood damage.',
    leftOut:
      'Water temperature, upstream pollution, ocean conditions for salmon, costs over time and cultural values of the river.',
    sources: [
      source(
        'National Park Service · Elwha River restoration',
        'https://www.nps.gov/olym/learn/nature/elwha-ecosystem-restoration.htm',
      ),
      source(
        'USGS · sediment after the Elwha dam removals',
        'https://www.usgs.gov/centers/pcmsc/science/usgs-science-supporting-elwha-river-restoration-project',
      ),
    ],
  },
};
