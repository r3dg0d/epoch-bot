import { source } from '../page.js';
import type { EvidenceCase } from './types.js';

/** Small samples · Baselines & timeframes · Uncertainty & precision · What was measured */
export const CASES_B: readonly EvidenceCase[] = [
  // ── Small or skewed samples ──────────────────────────────────────────
  {
    key: 'kidney',
    skill: 'sample',
    field: 'Everyday statistics',
    level: 2,
    title: 'The healthiest counties',
    headline: {
      text: 'The Most Dangerous Equation',
      outlet: 'American Scientist · 2007',
      url: 'https://www.americanscientist.org/article/the-most-dangerous-equation',
    },
    claim: 'Rural living protects you from kidney cancer: the lowest rates are all in small rural counties.',
    clues: [
      'U.S. counties with the lowest kidney-cancer rates were mostly rural and sparsely populated.',
      'Counties with the highest rates were also mostly rural and sparsely populated.',
      'In a county of a few thousand people, one or two extra cases swing the rate dramatically.',
    ],
    hint: 'Why would the same kind of county appear at both extremes?',
    answers: [
      {
        text: 'Small populations produce extreme rates in both directions by chance.',
        right: 'It explains why small counties sit at both ends.',
        far: 'Chance does not rule out real local causes. It means small-county rates need pooling or caution.',
      },
      {
        text: 'Rural life prevents kidney cancer.',
        right: 'The lowest rates really were in rural counties.',
        far: 'The highest rates were too. A cause cannot push rates in both directions at once.',
      },
      {
        text: 'Rural life causes kidney cancer.',
        right: 'The highest rates really were in rural counties.',
        far: 'The lowest rates were too, which points to sample size rather than a rural cause.',
      },
    ],
    correct: 0,
    decisive:
      'Small counties appear at **both the top and the bottom**. Variation in a rate grows as the population shrinks, so extremes cluster in small samples.',
    corrected:
      'Small counties top and tail the kidney-cancer rankings, a reminder that small samples swing widely',
    sources: [
      source(
        'Gelman & Nolan · Teaching Statistics: A Bag of Tricks (kidney-cancer example)',
        'https://doi.org/10.1093/oso/9780198785699.001.0001',
      ),
    ],
  },
  {
    key: 'devsurvey',
    skill: 'sample',
    field: 'Computing',
    level: 2,
    title: 'Three in four developers',
    headline: {
      text: 'AI | 2024 Stack Overflow Developer Survey',
      outlet: 'Stack Overflow · July 2024',
      url: 'https://survey.stackoverflow.co/2024/ai',
    },
    claim: '76% of the world’s programmers now use AI tools.',
    clues: [
      '76% of respondents said they were using or planning to use AI tools in their development process.',
      '62% said they were currently using them.',
      'Respondents were people who chose to answer a survey promoted through Stack Overflow’s own channels.',
    ],
    hint: 'Who took the survey, and how were they recruited?',
    answers: [
      {
        text: 'Most of the developers who answered this survey use or plan to use AI tools.',
        right: 'It limits the claim to the respondents and separates use from plans.',
        far: 'A large self-selected sample still cannot stand in for all developers.',
      },
      {
        text: '76% of all programmers worldwide use AI tools.',
        right: 'It reports the survey’s headline number.',
        far: '76% includes people only planning to use the tools, and the respondents chose themselves.',
      },
      {
        text: 'With tens of thousands of answers, the result must apply to everyone.',
        right: 'A large sample reduces random error.',
        far: 'Size does not fix who chose to answer. A big biased sample stays biased.',
      },
    ],
    correct: 0,
    decisive:
      'The **sampling method**: a self-selected survey of Stack Overflow’s audience. And the figure itself mixes **62% using** with people only **planning** to.',
    corrected: 'Most Stack Overflow survey respondents use or plan to use AI tools; 62% already do',
    sources: [
      source('Stack Overflow · 2024 survey methodology', 'https://survey.stackoverflow.co/2024/methodology'),
    ],
  },
  {
    key: 'hotjupiters',
    skill: 'sample',
    field: 'Astronomy',
    level: 3,
    title: 'Giants on tight orbits',
    headline: {
      text: 'The Nobel Prize in Physics 2019',
      outlet: 'Royal Swedish Academy of Sciences · October 2019',
      url: 'https://www.nobelprize.org/prizes/physics/2019/press-release/',
    },
    claim: 'Most planetary systems have giant planets hugging their stars.',
    clues: [
      'The first planet found around a Sun-like star, 51 Pegasi b, is a gas giant orbiting its star in about four days.',
      'Early planet searches measured a star’s wobble, which is easiest to detect for massive planets on tight orbits.',
      'A survey of nearby Sun-like stars found hot Jupiters around about 1.2% of them.',
    ],
    hint: 'Which planets were early instruments best at finding?',
    answers: [
      {
        text: 'Hot Jupiters are rare; early surveys found them first because they are easiest to detect.',
        right: 'It recognises a detection bias in the early sample.',
        far: 'The 1.2% rate applies to nearby Sun-like stars; other star types differ.',
      },
      {
        text: 'Most stars have hot Jupiters.',
        right: 'Hot Jupiters dominated the earliest discoveries.',
        far: 'The early sample favoured them. A careful survey puts them around about 1 in 80 Sun-like stars.',
      },
      {
        text: 'Early discoveries were wrong.',
        right: 'The early picture of planetary systems did change.',
        far: 'The planets were real. What misled was treating easy-to-find planets as typical.',
      },
    ],
    correct: 0,
    decisive:
      'The **wobble method favours heavy, close planets**. Corrected for that, hot Jupiters orbit about **1.2 ± 0.38%** of nearby Sun-like stars.',
    corrected: 'The first exoplanet was a rare “hot Jupiter”, found first because it was easiest to see',
    sources: [source('Wright et al. · frequency of hot Jupiters (arXiv)', 'https://arxiv.org/abs/1205.2273')],
  },
  {
    key: 'coldsnap',
    skill: 'sample',
    field: 'Climate',
    level: 1,
    title: 'A cold week in one city',
    headline: {
      text: '2023 was the world’s warmest year on record, by far',
      outlet: 'NOAA · January 2024',
      url: 'https://www.noaa.gov/news/2023-was-worlds-warmest-year-on-record-by-far',
    },
    claim: 'My city just had a record cold snap, so global warming has stalled.',
    clues: [
      'NOAA’s global record combines land stations and ocean measurements around the world.',
      'Earth’s average land and ocean surface temperature in 2023 was 1.18°C above the 20th-century average, the highest on record.',
      'A single place over a few days is one small slice of that record.',
    ],
    hint: 'How many places and days are behind each claim?',
    answers: [
      {
        text: 'One cold city disproves the global record.',
        right: 'Local cold snaps are real events.',
        far: 'One place for a few days is a tiny sample of a planet-wide, year-long average.',
      },
      {
        text: 'Local weather has nothing to do with climate.',
        right: 'A single cold spell cannot overturn a global trend.',
        far: 'Climate is built from weather; many local records together do show the trend.',
      },
      {
        text: 'A local cold snap can coexist with a record-warm year for the globe.',
        right: 'It matches the size of the claim to the size of the sample.',
        far: 'The global number says little about any one city’s winter.',
      },
    ],
    correct: 2,
    decisive:
      'The global value, **+1.18°C for 2023**, averages measurements across land and ocean for a whole year. A local week is a sample too small to test it.',
    corrected: '2023 was Earth’s warmest year on record, even as some places saw cold spells',
    sources: [
      source(
        'NOAA NCEI · global climate report, annual 2023',
        'https://www.ncei.noaa.gov/access/monitoring/monthly-report/global/202313',
      ),
    ],
  },
  {
    key: 'waymo',
    skill: 'sample',
    field: 'Transport',
    level: 3,
    title: 'Seven million miles',
    headline: {
      text: 'Waymo significantly outperforms comparable human benchmarks over 7+ million miles of rider-only driving',
      outlet: 'Waymo · December 2023',
      url: 'https://waymo.com/blog/2023/12/waymo-significantly-outperforms-comparable-human-benchmarks-over-7-million/',
    },
    claim: 'Robotaxis are proven to cause fewer deaths than human drivers.',
    clues: [
      'Waymo’s cars drove 7.1 million rider-only miles in Phoenix, San Francisco and Los Angeles.',
      'Injury crashes: 0.41 per million miles for Waymo versus 2.78 for the human benchmark in the same areas.',
      'U.S. drivers average roughly one traffic death per 100 million vehicle miles.',
    ],
    hint: 'How many fatal crashes would you expect in 7.1 million miles of human driving?',
    answers: [
      {
        text: 'The robotaxis had fewer injury crashes; the miles are too few to judge deaths.',
        right: 'It matches each claim to the amount of data.',
        far: 'The comparison also depends on how well the human benchmark matches the same roads and conditions.',
      },
      {
        text: 'Robotaxis are proven to cause fewer deaths.',
        right: 'The injury-crash rate was much lower.',
        far: 'At roughly one death per 100 million miles, 7.1 million miles would expect fewer than one death. Too rare to compare.',
      },
      {
        text: 'Waymo’s data is too small to say anything.',
        right: 'The sample is small for the rarest outcomes.',
        far: 'For common outcomes such as injury crashes, 7.1 million miles is enough to see a large difference.',
      },
    ],
    correct: 0,
    decisive:
      '**7.1 million miles** supports conclusions about injury crashes (**0.41 vs 2.78 per million miles**), but fatal crashes happen about once per 100 million miles. The sample is too small for that outcome.',
    corrected: 'Waymo’s driverless cars had far fewer injury crashes than human drivers over 7 million miles',
    sources: [
      source(
        'NHTSA · Fatality Analysis Reporting System',
        'https://www.nhtsa.gov/research-data/fatality-analysis-reporting-system-fars',
      ),
    ],
  },
  {
    key: 'lk99',
    skill: 'sample',
    field: 'Materials',
    level: 2,
    title: 'A floating rock',
    headline: {
      text: 'LK-99 isn’t a superconductor — how science sleuths solved the mystery',
      outlet: 'Nature · August 2023',
      url: 'https://www.nature.com/articles/d41586-023-02585-7',
    },
    claim: 'Scientists have made the first room-temperature superconductor.',
    clues: [
      'The claim came from one team’s samples, posted in preprints with a video of a fragment partly lifting over a magnet.',
      'Replication teams found copper sulfide impurities whose transition near 104°C causes a sudden drop in resistivity.',
      'Pure crystals grown elsewhere were insulators, not superconductors.',
    ],
    hint: 'How many independent samples supported the claim, and what did cleaner samples show?',
    answers: [
      {
        text: 'Superconductivity was proven by the levitation video.',
        right: 'Partial levitation looked suggestive.',
        far: 'One team’s impure samples are a small base, and partial lifting can come from ordinary magnetism.',
      },
      {
        text: 'The claim rested on a few impure samples; independent work explained the signals without superconductivity.',
        right: 'It weighs the original sample against replications.',
        far: 'Replication settled this material, not the search for room-temperature superconductors.',
      },
      {
        text: 'The original team faked the results.',
        right: 'The claim did not hold up.',
        far: 'The replications found a real impurity effect, not fabrication.',
      },
    ],
    correct: 1,
    decisive:
      'The **copper sulfide transition near 104°C** reproduced the resistivity drop, and **pure crystals were insulators**. More and cleaner samples beat one team’s first batch.',
    corrected: 'LK-99’s superconductor signals traced to an impurity as pure samples prove to be insulators',
    sources: [source('Lee, Kim & Kwon · original preprint (arXiv)', 'https://arxiv.org/abs/2307.12008')],
  },

  // ── Baselines & timeframes ───────────────────────────────────────────
  {
    key: 'pandemic',
    skill: 'base',
    field: 'Climate',
    level: 2,
    title: 'A quieter year, more CO₂',
    headline: {
      text: 'Despite pandemic shutdowns, carbon dioxide and methane surged in 2020',
      outlet: 'NOAA Research · April 2021',
      url: 'https://research.noaa.gov/2021/04/07/despite-pandemic-shutdowns-carbon-dioxide-and-methane-surged-in-2020/',
    },
    claim: 'Pandemic lockdowns lowered the amount of CO₂ in the atmosphere.',
    clues: [
      'The economic slowdown was estimated to have cut carbon emissions by about 7% during 2020.',
      'The global average CO₂ concentration still rose 2.6 ppm during the year, to 412.5 ppm.',
      'Concentration is the total accumulated in the air; emissions are what is added each year.',
    ],
    hint: 'If you fill a bathtub a bit more slowly, does the water level fall?',
    answers: [
      {
        text: 'The 7% cut made no difference to anything.',
        right: 'The concentration still climbed.',
        far: 'Lower emissions slowed the rise slightly, preventing what might have been a record increase.',
      },
      {
        text: 'Lockdowns reduced the CO₂ in the atmosphere.',
        right: 'Emissions did fall.',
        far: 'A year of lower emissions still adds CO₂. The total kept rising.',
      },
      {
        text: 'Emissions fell for a year, but the accumulated total kept rising.',
        right: 'It separates a one-year flow from the long-run stock.',
        far: 'One year’s change is hard to detect against natural variation.',
      },
    ],
    correct: 2,
    decisive:
      '**Emissions −7%** in one year versus **concentration +2.6 ppm**. A dip in the annual flow does not reverse an accumulated stock.',
    corrected: 'Pandemic emissions dip barely dents rising CO₂, which grew 2.6 ppm in 2020',
    sources: [source('NOAA Global Monitoring Laboratory · CO₂ trends', 'https://gml.noaa.gov/ccgg/trends/')],
  },
  {
    key: 'c3s15',
    skill: 'base',
    field: 'Climate',
    level: 2,
    title: 'Past 1.5°C',
    headline: {
      text: 'Copernicus: 2024 is the first year to exceed 1.5°C above pre-industrial level',
      outlet: 'Copernicus · January 2025',
      url: 'https://climate.copernicus.eu/copernicus-2024-first-year-exceed-15degc-above-pre-industrial-level',
    },
    claim: 'The world has broken the Paris Agreement’s 1.5°C limit.',
    clues: [
      '2024 averaged 1.60°C above the 1850–1900 pre-industrial estimate.',
      'The Paris Agreement’s 1.5°C refers to temperatures averaged over at least 20 years.',
      'Copernicus said this does not mean the Paris limit has been breached.',
    ],
    hint: 'Over how many years does the Paris goal measure temperature?',
    answers: [
      {
        text: 'The Paris limit has been broken.',
        right: 'A full calendar year exceeded 1.5°C for the first time.',
        far: 'Paris refers to a long-term average. One year above it is a warning, not a breach.',
      },
      {
        text: 'A single year passed 1.5°C; the long-term average that Paris tracks has not yet.',
        right: 'It matches the measurement window to the definition.',
        far: 'The long-term average is rising, so a single warm year is still a meaningful signal.',
      },
      {
        text: 'One warm year tells us nothing.',
        right: 'Single years fluctuate, for example with El Niño.',
        far: 'Copernicus notes the past two years together averaged above 1.5°C, consistent with the trend.',
      },
    ],
    correct: 1,
    decisive:
      'The **baseline window**: 2024 hit **1.60°C**, but Paris is measured as a **20-year average**. Same temperatures, different timeframes.',
    corrected:
      '2024 became the first calendar year above 1.5°C, though the Paris goal tracks the long-term average',
    sources: [
      source(
        'Copernicus · Global Climate Highlights 2024',
        'https://climate.copernicus.eu/global-climate-highlights-2024',
      ),
    ],
  },
  {
    key: 'aicompute',
    skill: 'base',
    field: 'Computing',
    level: 2,
    title: 'Doubling every 3.4 months',
    headline: {
      text: 'AI and compute',
      outlet: 'OpenAI · May 2018',
      url: 'https://openai.com/index/ai-and-compute/',
    },
    claim: 'AI computing power has always doubled every few months, and always will.',
    clues: [
      'Since 2012, compute in the largest AI training runs doubled every 3.4 months, a 300,000× increase.',
      'An addendum covering 1959–2012 found an earlier era that roughly tracked Moore’s Law’s two-year doubling.',
      'The trend was measured over about six years, from AlexNet to AlphaGo Zero.',
    ],
    hint: 'What happens to the doubling time if the window starts before 2012?',
    answers: [
      {
        text: 'Compute has always doubled every 3.4 months.',
        right: 'The post-2012 trend was extraordinary.',
        far: 'Before 2012 the doubling was much slower. “Always” stretches a six-year window.',
      },
      {
        text: 'The trend shows AI progress is slowing.',
        right: 'Exponential trends do eventually slow.',
        far: 'Nothing in this window shows a slowdown. It shows an acceleration from 2012.',
      },
      {
        text: 'From 2012 to 2018, top training runs grew at a 3.4-month doubling, faster than the earlier era.',
        right: 'It ties the rate to its time window.',
        far: 'Extending it forward assumes budgets and hardware keep up.',
      },
    ],
    correct: 2,
    decisive:
      'The **window choice**: a **3.4-month doubling since 2012** versus roughly **two-year doubling 1959–2012**. The start date defines the trend.',
    corrected:
      'Compute for the biggest AI runs doubled every 3.4 months from 2012 to 2018, far faster than before',
    sources: [
      source('Sevilla et al. · compute trends across three eras (arXiv)', 'https://arxiv.org/abs/2202.05924'),
    ],
  },
  {
    key: 'wind2023',
    skill: 'base',
    field: 'Energy',
    level: 1,
    title: 'Wind power falls',
    headline: {
      text: 'Wind generation declined in 2023 for the first time since the 1990s',
      outlet: 'U.S. EIA · April 2024',
      url: 'https://www.eia.gov/todayinenergy/detail.php?id=61943',
    },
    claim: 'America’s wind power boom is over: generation is falling.',
    clues: [
      'U.S. wind generation was 425,235 GWh in 2023, 2.1% less than in 2022.',
      'The fleet’s capacity factor fell to an eight-year low as winds were slower.',
      'Wind capacity still grew, more than tripling from 47 GW in 2010 to about 147.5 GW in 2023.',
    ],
    hint: 'Compare one year’s change with the trend in installed capacity.',
    answers: [
      {
        text: 'Wind power is in long-term decline.',
        right: 'Generation did fall year on year.',
        far: 'One year against a decade of growth. Capacity kept rising.',
      },
      {
        text: 'A slow-wind year dipped output while capacity kept growing.',
        right: 'It reads the dip against the long-run trend and its cause.',
        far: 'It does not tell you whether growth will continue.',
      },
      {
        text: 'The figure must be an error.',
        right: 'A drop is surprising given new turbines.',
        far: 'EIA explains it: weaker winds lowered the capacity factor.',
      },
    ],
    correct: 1,
    decisive:
      'A **2.1% one-year dip** in generation against **capacity that tripled since 2010**. The window shapes the story.',
    corrected: 'Slower winds cut U.S. wind output 2.1% in 2023 even as turbines kept being added',
    sources: [source('EIA · Electric Power Monthly', 'https://www.eia.gov/electricity/monthly/')],
  },
  {
    key: 'cameras',
    skill: 'base',
    field: 'Transport',
    level: 3,
    title: 'Cameras on the worst roads',
    headline: {
      text: 'Deaths and serious injuries down a quarter near speed cameras',
      outlet: 'RAC Foundation · June 2013',
      url: 'https://www.racfoundation.org/media-centre/speed-camera-transparency-data',
    },
    claim: 'Simple before-and-after counts show exactly how many crashes speed cameras prevent.',
    clues: [
      'Cameras are often installed where collisions were unusually high in the years before.',
      'Unusually bad years tend to be followed by more ordinary ones even without any change: regression to the mean.',
      'After allowing for that and the general downward trend, fatal and serious collisions near 551 cameras fell about 27%.',
    ],
    hint: 'Why might a site’s crash count fall after its worst years, even with no camera?',
    answers: [
      {
        text: 'Raw before-and-after counts measure the cameras’ effect exactly.',
        right: 'Collisions did fall after installation.',
        far: 'The “before” period was chosen because it was bad. Some of the fall would have happened anyway.',
      },
      {
        text: 'The cameras did nothing; it was all regression to the mean.',
        right: 'Regression to the mean is real at these sites.',
        far: 'The analysis adjusted for it and still found about a 27% reduction.',
      },
      {
        text: 'After adjusting for the high starting point and wider trends, collisions fell about a quarter.',
        right: 'It accounts for the selective baseline.',
        far: 'Averages hide variation: some individual sites did worse after cameras.',
      },
    ],
    correct: 2,
    decisive:
      'The **baseline was selected for being high**. Only after adjusting for regression to the mean and wider trends does the **27%** become a fair estimate.',
    corrected:
      'Fatal and serious crashes fell about 27% near speed cameras, after adjusting for unusually bad starting years',
    sources: [
      source(
        'Allsop · The Effects of Speed Cameras (RAC Foundation)',
        'https://www.racfoundation.org/wp-content/uploads/efficacy_of_speed_cameras_allsop_181110.pdf',
      ),
    ],
  },
  {
    key: 'bees',
    skill: 'base',
    field: 'Everyday statistics',
    level: 2,
    title: 'Half the hives',
    headline: {
      text: 'Struggling beekeepers stabilize U.S. honeybee population after nearly half of colonies died last year',
      outlet: 'PBS NewsHour (AP) · June 2023',
      url: 'https://www.pbs.org/newshour/economy/struggling-beekeepers-stabilize-u-s-honeybee-population-after-nearly-half-of-colonies-died-last-year',
    },
    claim: 'Half of America’s honeybees vanished last year, so bees are disappearing fast.',
    clues: [
      'Beekeepers surveyed lost 48% of their colonies in the year to April 1, 2023.',
      'The total number of U.S. colonies remained relatively stable.',
      'Beekeepers replace lost colonies during the year by splitting hives and buying new queens.',
    ],
    hint: 'A loss rate counts colonies that died. What does a colony count include?',
    answers: [
      {
        text: 'The bee population is collapsing.',
        right: 'Losses of 48% are severe.',
        far: 'The colony count stayed roughly steady over the same period.',
      },
      {
        text: 'High losses mean nothing if the count is stable.',
        right: 'The total did hold up.',
        far: 'Replacing half your colonies every year is costly and unsustainable for beekeepers.',
      },
      {
        text: 'Losses were severe, but replacement kept the overall count stable.',
        right: 'It separates the annual loss rate from the year-end total.',
        far: 'The survey covers managed honeybees, not wild bees.',
      },
    ],
    correct: 2,
    decisive:
      'A **48% annual loss rate** and a **stable colony count** measure different things over the same year: deaths versus the net total after replacement.',
    corrected: 'U.S. beekeepers lost 48% of colonies but rebuilt enough to keep numbers stable, at high cost',
    sources: [
      source(
        'USDA NASS · honey bee colonies report',
        'https://www.nass.usda.gov/Publications/Todays_Reports/reports/hcny0823.pdf',
      ),
    ],
  },

  // ── Uncertainty & precision ──────────────────────────────────────────
  {
    key: 'yr4',
    skill: 'error',
    field: 'Astronomy',
    level: 1,
    title: 'A 3.1% chance',
    headline: {
      text: 'Latest Calculations Conclude Asteroid 2024 YR4 Now Poses No Significant Threat to Earth in 2032 and Beyond',
      outlet: 'NASA · February 2025',
      url: 'https://science.nasa.gov/blogs/planetary-defense/2025/02/24/latest-calculations-conclude-asteroid-2024-yr4-now-poses-no-significant-threat-to-earth-in-2032-and-beyond/',
    },
    claim: 'Astronomers got it badly wrong about asteroid 2024 YR4.',
    clues: [
      'Shortly after discovery, the asteroid’s orbit was known only from a short stretch of observations.',
      'On Feb. 18, 2025, the impact probability for 2032 peaked at 3.1%.',
      'With more observations, it fell to 0.004% by Feb. 24.',
    ],
    hint: 'What happens to an orbit’s uncertainty as you add observations?',
    answers: [
      {
        text: 'The early estimate was a mistake.',
        right: 'The number changed dramatically.',
        far: 'The early estimate correctly described a wide range of possible orbits. Narrowing it is how the method works.',
      },
      {
        text: 'The probability shrank as observations narrowed the range of possible orbits.',
        right: 'It treats the probability as a statement about uncertainty.',
        far: 'A low probability is still not zero until the orbit is known well enough.',
      },
      {
        text: 'A 3.1% chance meant the asteroid would probably hit.',
        right: '3.1% was the highest probability recorded for an object that size.',
        far: '3.1% meant about a 97% chance of a miss.',
      },
    ],
    correct: 1,
    decisive:
      '**3.1% → 0.004%** in six days. The probability measured how wide the range of possible orbits was, and new observations shrank it.',
    corrected: 'More observations rule out a 2032 impact by asteroid 2024 YR4',
    sources: [
      source(
        'ESA · 2024 YR4 no longer poses significant impact risk',
        'https://www.esa.int/Space_Safety/Planetary_Defence/Asteroid_2024_YR4_no_longer_poses_significant_impact_risk',
      ),
    ],
  },
  {
    key: 'muong2',
    skill: 'error',
    field: 'Physics',
    level: 3,
    title: 'The wobbling muon',
    headline: {
      text: 'First results from Fermilab’s Muon g-2 experiment strengthen evidence of new physics',
      outlet: 'Fermilab · April 2021',
      url: 'https://news.fnal.gov/2021/04/first-results-from-fermilabs-muon-g-2-experiment-strengthen-evidence-of-new-physics/',
    },
    claim: 'Physicists have discovered a new force of nature.',
    clues: [
      'Combined Fermilab and Brookhaven results differed from the theoretical prediction at 4.2 sigma.',
      'Physicists require 5 sigma to claim a discovery.',
      'The prediction had uncertainty too. Later calculations shifted it, and the 2025 final result reduced the evidence for new physics.',
    ],
    hint: 'A gap between two numbers has two error bars. Whose uncertainty was smaller than people thought?',
    answers: [
      {
        text: 'A new force has been discovered.',
        right: 'The 2021 gap was large and well measured.',
        far: '4.2 sigma is short of discovery, and the gap depended on a theory value that later moved.',
      },
      {
        text: 'The experiment was flawed.',
        right: 'The anomaly faded.',
        far: 'The measurement held up and became more precise. The shift came largely from the prediction.',
      },
      {
        text: 'A tension appeared, but uncertainty in both experiment and theory kept it short of discovery.',
        right: 'It counts the error bars on both sides.',
        far: 'Theory work continues; the final word depends on reconciling different calculation methods.',
      },
    ],
    correct: 2,
    decisive:
      '**4.2 sigma**, short of the 5-sigma bar, measured against a **theory value with its own uncertainty**. The 2025 final result, precise to 127 parts per billion, reduced the case for new physics.',
    corrected: 'Muon measurement hints at new physics, pending a firmer theoretical prediction',
    sources: [
      source(
        'Fermilab · final Muon g-2 result (2025)',
        'https://news.fnal.gov/2025/06/muon-g-2-most-precise-measurement-of-muon-magnetic-anomaly/',
      ),
    ],
  },
  {
    key: 'drives',
    skill: 'error',
    field: 'Computing',
    level: 2,
    title: 'The drive that never failed',
    headline: {
      text: 'Hard Drive Failure Rates: The Official Backblaze Drive Stats for 2023',
      outlet: 'Backblaze · February 2024',
      url: 'https://www.backblaze.com/blog/backblaze-drive-stats-for-2023/',
    },
    claim: 'One Seagate model had zero failures, so it is the most reliable hard drive you can buy.',
    clues: [
      'Across all drive models listed, the 2023 annualized failure rate was 1.70%.',
      'Only one model had zero failures: an 8TB Seagate with 204 drives in service.',
      'Those drives had logged 52,876 drive days, too few to qualify for Backblaze’s main ranking.',
    ],
    hint: 'How many failures would you expect from 52,876 drive days at a typical failure rate?',
    answers: [
      {
        text: 'This model is the most reliable drive available.',
        right: 'It really did have zero failures in 2023.',
        far: 'At a 1.7% rate, 52,876 drive days (about 145 drive-years) would predict only two or three failures. Zero is well within chance.',
      },
      {
        text: 'Zero failures from a small fleet is promising but uncertain.',
        right: 'It weighs the result by the amount of data.',
        far: 'Backblaze’s data reflects its own data centres, not home use.',
      },
      {
        text: 'Failure statistics are useless for choosing drives.',
        right: 'A single year’s small sample is noisy.',
        far: 'Models with millions of drive days give tight, useful estimates.',
      },
    ],
    correct: 1,
    decisive:
      '**52,876 drive days** (about 145 drive-years) at a typical **1.70%** failure rate predicts only about 2.5 failures. Observing zero is not precise evidence of reliability.',
    corrected:
      'A small batch of Seagate drives logged zero failures in 2023, a promising start that needs more time',
    sources: [
      source(
        'Backblaze · Drive Stats data and methodology',
        'https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data',
      ),
    ],
  },
  {
    key: 'sealevel',
    skill: 'error',
    field: 'Climate',
    level: 2,
    title: 'One metre by 2100?',
    headline: {
      text: 'Climate change widespread, rapid, and intensifying – IPCC',
      outlet: 'IPCC · August 2021',
      url: 'https://www.ipcc.ch/2021/08/09/ar6-wg1-20210809-pr/',
    },
    claim: 'Scientists say seas will rise exactly one metre by 2100.',
    clues: [
      'IPCC projections for 2100 depend on future emissions, from a low-emissions to a very high-emissions scenario.',
      'The likely range for global mean sea level rise by 2100 runs from 0.28–0.55 m in the lowest scenario to 0.63–1.01 m in the highest, relative to 1995–2014.',
      'Rise approaching 2 m by 2100 cannot be ruled out under very high emissions because ice-sheet processes are deeply uncertain.',
    ],
    hint: 'Look for the ranges and the scenarios hidden behind “one metre”.',
    answers: [
      {
        text: 'Seas will rise exactly one metre.',
        right: 'One metre sits at the top of the high-emissions likely range.',
        far: 'It drops the range and the scenario. Lower emissions give much lower ranges.',
      },
      {
        text: 'Rise by 2100 depends on emissions, with likely ranges from about 0.3 m to 1 m and a higher tail.',
        right: 'It keeps the scenarios, the ranges and the tail risk.',
        far: '“Likely” is a defined confidence level, not certainty.',
      },
      {
        text: 'Because the range is wide, the projection is useless.',
        right: 'The range is wide.',
        far: 'Every scenario shows rise; the range tells planners how much to prepare for.',
      },
    ],
    correct: 1,
    decisive:
      'The ranges: **0.28–0.55 m (lowest emissions)** to **0.63–1.01 m (highest)** by 2100, with a low-likelihood tail near 2 m. One number hides both the scenario and the uncertainty.',
    corrected: 'IPCC: seas likely to rise 0.3 to 1 metre by 2100 depending on emissions, with more possible',
    sources: [
      source(
        'IPCC AR6 WG1 · Summary for Policymakers (B.5.3)',
        'https://www.ipcc.ch/report/ar6/wg1/chapter/summary-for-policymakers/',
      ),
    ],
  },
  {
    key: 'polls',
    skill: 'error',
    field: 'Everyday statistics',
    level: 1,
    title: 'A two-point lead',
    headline: {
      text: 'Understanding the margin of error in election polls',
      outlet: 'Pew Research Center · September 2016',
      url: 'https://www.pewresearch.org/short-reads/2016/09/08/understanding-the-margin-of-error-in-election-polls/',
    },
    claim: 'A poll shows Candidate A at 48% and Candidate B at 46%: A is winning.',
    clues: [
      'A poll’s reported margin of error, say ±3 points, applies to each candidate’s share.',
      'The margin of error for the difference between two candidates is generally about twice as large.',
      'Pew’s example: a 5-point lead with a 6-point margin on the difference spans −1 to +11 points.',
    ],
    hint: 'Apply the margin to the lead, not just to each candidate.',
    answers: [
      {
        text: 'Candidate A is winning.',
        right: 'A is ahead in this poll.',
        far: 'A 2-point lead with a roughly 6-point margin on the difference is consistent with B being ahead.',
      },
      {
        text: 'Polls are useless because of error margins.',
        right: 'Single polls are noisy.',
        far: 'The margin quantifies the noise; averages of many polls narrow it.',
      },
      {
        text: 'The race is too close to call from this poll alone.',
        right: 'It applies the margin to the lead.',
        far: 'Sampling error is only one error source; who responds matters too.',
      },
    ],
    correct: 2,
    decisive:
      'The **margin of error on the difference** is about **twice** the per-candidate margin. A 2-point lead sits well inside a ±6-point band.',
    corrected: 'Poll shows a statistical tie: a 2-point lead within the margin of error',
    sources: [
      source(
        'Pew Research Center · 5 key things about the margin of error',
        'https://www.pewresearch.org/short-reads/2016/09/08/understanding-the-margin-of-error-in-election-polls/',
      ),
    ],
  },
  {
    key: 'k218b',
    skill: 'error',
    field: 'Astronomy',
    level: 3,
    title: 'Three sigma from life',
    headline: {
      text: 'Strongest hints yet of biological activity outside the solar system',
      outlet: 'University of Cambridge · April 2025',
      url: 'https://www.cam.ac.uk/stories/strongest-hints-of-biological-activity',
    },
    claim: 'Scientists have found life on another planet.',
    clues: [
      'Webb observations of K2-18b were interpreted as showing dimethyl sulfide and/or dimethyl disulfide, gases made by life on Earth.',
      'The signal reached three sigma: a 0.3% probability it occurred by chance. Discovery requires five sigma.',
      'The researchers acknowledged that an unknown chemical process could produce these molecules.',
    ],
    hint: 'There are two gaps here: from three sigma to five, and from molecule to life.',
    answers: [
      {
        text: 'A tentative signal of possible biosignature gases, below the discovery threshold.',
        right: 'It respects both the statistical and the interpretive uncertainty.',
        far: 'Other analyses of the same data have found weaker evidence, so even “tentative” is debated.',
      },
      {
        text: 'Life has been found on K2-18b.',
        right: 'The molecules are linked to life on Earth.',
        far: 'The detection is below the discovery threshold, and a non-biological source is possible.',
      },
      {
        text: 'Three sigma means 99.7% proof of life.',
        right: 'It correctly converts three sigma to a 0.3% false-alarm chance.',
        far: 'That number is about the signal being a fluke, not about the molecules coming from life.',
      },
    ],
    correct: 0,
    decisive:
      '**Three sigma (0.3% chance of a fluke)**, short of the five-sigma standard, plus an unknown non-biological route. Precision of the signal and meaning of the signal are separate questions.',
    corrected: 'Webb data offer tentative, three-sigma hints of possible biosignature gases on K2-18b',
    sources: [source('Madhusudhan et al. · ApJ Letters (2025)', 'https://doi.org/10.3847/2041-8213/adc1c8')],
  },

  // ── What was measured ────────────────────────────────────────────────
  {
    key: 'webb',
    skill: 'instr',
    field: 'Astronomy',
    level: 1,
    title: 'A world with carbon dioxide',
    headline: {
      text: 'NASA’s Webb Detects Carbon Dioxide in Exoplanet Atmosphere',
      outlet: 'NASA · August 2022',
      url: 'https://science.nasa.gov/missions/webb/nasas-webb-detects-carbon-dioxide-in-exoplanet-atmosphere/',
    },
    claim: 'Webb found the telltale signature of life on a planet outside our solar system.',
    clues: [
      'As the planet passed in front of its star, some starlight filtered through the planet’s atmosphere before reaching Webb.',
      'The spectrum showed a clear absorption feature near 4.3 micrometres, consistent with carbon dioxide.',
      'The target was WASP-39 b, a hot gas giant. The observation did not identify what produced the carbon dioxide.',
    ],
    hint: 'What did the light pass through, and which wavelengths went missing?',
    answers: [
      {
        text: 'It took a picture of the planet’s surface.',
        right: 'Webb did observe the planet.',
        far: 'A transmission spectrum measures filtered starlight. It does not resolve a surface, and a gas giant has none.',
      },
      {
        text: 'It found direct evidence of life.',
        right: 'Carbon dioxide is involved in life on Earth.',
        far: 'Identifying a molecule does not establish a biological origin, least of all on a hot gas giant.',
      },
      {
        text: 'It identified a gas in the planet’s atmosphere.',
        right: 'Absorption at matching wavelengths supports identifying the molecule.',
        far: 'The spectrum shows the gas is present, not how it formed.',
      },
    ],
    correct: 2,
    decisive:
      'The **4.3 μm absorption feature** in starlight filtered through the atmosphere identifies CO₂. A measurement can tell what is present without telling how it got there.',
    corrected: 'Webb makes the first clear detection of carbon dioxide in an exoplanet’s atmosphere',
    sources: [source('JWST ERS team · Nature (2023)', 'https://www.nature.com/articles/s41586-022-05269-w')],
  },
  {
    key: 'ligo',
    skill: 'instr',
    field: 'Astronomy',
    level: 2,
    title: 'A chirp in two detectors',
    headline: {
      text: 'Gravitational Waves Detected 100 Years After Einstein’s Prediction',
      outlet: 'LIGO Caltech · February 2016',
      url: 'https://www.ligo.caltech.edu/news/ligo20160211',
    },
    claim: 'Astronomers captured a photograph of two black holes colliding.',
    clues: [
      'Two observatories recorded a tiny, brief change in the relative lengths of their detector arms.',
      'The signal swept upward in frequency from about 35 to 250 hertz.',
      'Its shape matched predicted waves from two black holes spiralling together, merging and settling into one.',
    ],
    hint: 'What physical quantity does a detector arm’s length change correspond to?',
    answers: [
      {
        text: 'Two detectors measured a waveform consistent with a merger.',
        right: 'Two sites and a matching waveform support the conclusion.',
        far: 'The black holes’ masses and distance were inferred by comparing the signal with models.',
      },
      {
        text: 'One detector recorded an unexplained spike.',
        right: 'The signal was brief and tiny.',
        far: 'Both observatories recorded it, and its shape matched a precise prediction.',
      },
      {
        text: 'A photograph resolved both black holes.',
        right: 'The detection was about two black holes.',
        far: 'The instrument measured strain, a change in length. It formed no image.',
      },
    ],
    correct: 0,
    decisive:
      '**Time-varying strain in two detectors**, compared with predicted waveforms. Everything about the black holes was inferred from that signal.',
    corrected: 'LIGO detects gravitational waves from two black holes merging 1.3 billion years ago',
    sources: [
      source(
        'Abbott et al. · Physical Review Letters (2016)',
        'https://doi.org/10.1103/PhysRevLett.116.061102',
      ),
    ],
  },
  {
    key: 'hotspot',
    skill: 'instr',
    field: 'Climate',
    level: 2,
    title: 'The hottest place on Earth',
    headline: {
      text: 'The Hottest Spot on Earth',
      outlet: 'NASA Earth Observatory · 2006',
      url: 'https://science.nasa.gov/earth/earth-observatory/the-hottest-spot-on-earth-7149/',
    },
    claim: 'The air in Iran’s Lut Desert reached 70.7°C, a world record.',
    clues: [
      'The reading came from MODIS, an instrument on NASA satellites that senses infrared light emitted by the ground.',
      'It recorded a land surface temperature of 70.7°C in the Lut Desert in 2005.',
      'Land surface temperature is often much hotter than the air above it, which weather stations measure.',
    ],
    hint: 'What was hot: the air or the sand?',
    answers: [
      {
        text: 'The air in the Lut Desert reached 70.7°C.',
        right: '70.7°C was a real measurement there.',
        far: 'The satellite measured the ground surface, not the air, which is what temperature records use.',
      },
      {
        text: 'The ground surface in the Lut Desert reached about 70.7°C.',
        right: 'It names the quantity the satellite sensed.',
        far: 'Later analyses of more years found even hotter surface readings.',
      },
      {
        text: 'Satellite temperatures are unreliable.',
        right: 'Satellites do not measure air temperature at head height.',
        far: 'They measure surface temperature well. It is just a different quantity.',
      },
    ],
    correct: 1,
    decisive:
      'MODIS measured **land surface temperature** from emitted infrared. Air-temperature records come from shaded thermometers, a different physical quantity.',
    corrected:
      'Satellites find Iran’s Lut Desert surface reaching 70.7°C, the hottest ground measured that year',
    sources: [
      source(
        'NASA · Iran’s Lut Desert (later analyses)',
        'https://www.earthobservatory.nasa.gov/images/153634/irans-lut-desert',
      ),
    ],
  },
  {
    key: 'trackers',
    skill: 'instr',
    field: 'Everyday statistics',
    level: 1,
    title: 'Counting calories',
    headline: {
      text: 'Fitness trackers accurately measure heart rate but not calories burned',
      outlet: 'Stanford Medicine · May 2017',
      url: 'https://med.stanford.edu/news/all-news/2017/05/fitness-trackers-accurately-measure-heart-rate-but-not-calories-burned.html',
    },
    claim: 'My watch measures exactly how many calories I burn.',
    clues: [
      'Researchers tested seven wrist devices on 60 volunteers against laboratory measurements.',
      'Six of the seven measured heart rate within 5%.',
      'None measured energy expenditure accurately: the best was off by an average of 27%, the worst by 93%.',
    ],
    hint: 'A wrist sensor detects light and motion. Which number is measured and which is calculated?',
    answers: [
      {
        text: 'Trackers are useless.',
        right: 'Calorie estimates were inaccurate.',
        far: 'Heart rate, which the sensor measures more directly, was accurate for six of seven devices.',
      },
      {
        text: 'Trackers measured heart rate well but estimated calories poorly.',
        right: 'It separates the measured signal from the inferred one.',
        far: 'The study tested 2017 devices; newer ones may differ.',
      },
      {
        text: 'Watches measure calories accurately.',
        right: 'Devices display precise-looking calorie numbers.',
        far: 'Calories are estimated from heart rate, motion and personal data. Errors reached 27% to 93%.',
      },
    ],
    correct: 1,
    decisive:
      'Heart rate errors **under 5%** versus calorie errors of **27–93%**. The wrist measures pulse and motion; calories are a model output.',
    corrected: 'Stanford: wrist trackers get heart rate right but miss calories by 27% or more',
    sources: [
      source(
        'Shcherbina et al. · Journal of Personalized Medicine (2017)',
        'https://doi.org/10.3390/jpm7020003',
      ),
    ],
  },
  {
    key: 'grace',
    skill: 'instr',
    field: 'Climate',
    level: 3,
    title: 'Weighing Greenland',
    headline: {
      text: 'Study: 2019 Sees Record Loss of Greenland Ice',
      outlet: 'NASA JPL · August 2020',
      url: 'https://www.jpl.nasa.gov/news/study-2019-sees-record-loss-of-greenland-ice/',
    },
    claim: 'Satellites photographed Greenland melting 532 billion tons of ice.',
    clues: [
      'Twin GRACE satellites fly one behind the other and continuously measure the distance between them.',
      'Passing over a massive region, the lead satellite speeds up slightly, changing that distance. This maps changes in gravity.',
      'Scientists combined these gravity changes with snowfall and melt models to estimate 532 billion tons lost in 2019.',
    ],
    hint: 'The instrument measured a distance between two spacecraft. How does that become tons of ice?',
    answers: [
      {
        text: 'The satellites photographed the melting.',
        right: 'Satellites did observe Greenland.',
        far: 'GRACE measures gravity through satellite spacing. It takes no pictures.',
      },
      {
        text: 'Changes in gravity revealed a record loss of mass from Greenland.',
        right: 'It follows the chain from distance to gravity to mass.',
        far: 'Splitting the mass change into melt, runoff and snowfall needed models.',
      },
      {
        text: 'Gravity measurements cannot tell anything about ice.',
        right: 'The link from gravity to ice is indirect.',
        far: 'Ice has mass, and mass changes gravity. The method is well established.',
      },
    ],
    correct: 1,
    decisive:
      'GRACE measured **changes in the distance between two satellites**, which reveal **changes in gravity**, which reveal **changes in mass**: 532 billion tons in 2019.',
    corrected:
      'Satellites tracking Earth’s gravity show Greenland lost a record 532 billion tons of ice in 2019',
    sources: [
      source(
        'Sasgen et al. · Communications Earth & Environment (2020)',
        'https://doi.org/10.1038/s43247-020-0010-1',
      ),
    ],
  },
  {
    key: 'voyager',
    skill: 'instr',
    field: 'Astronomy',
    level: 2,
    title: 'Out of the bubble',
    headline: {
      text: 'NASA Spacecraft Embarks on Historic Journey into Interstellar Space',
      outlet: 'NASA · September 2013',
      url: 'https://www.nasa.gov/news-release/nasa-spacecraft-embarks-on-historic-journey-into-interstellar-space/',
    },
    claim: 'Voyager 1 has left the solar system.',
    clues: [
      'In April 2013, Voyager 1’s plasma wave instrument detected oscillations of the surrounding plasma.',
      'The pitch of the oscillations showed plasma more than 40 times denser than in the outer heliosphere, as expected in interstellar space.',
      'The Sun’s gravity still dominates far beyond, out to the distant Oort Cloud of comets.',
    ],
    hint: 'What boundary does plasma density mark, and is it the only edge of the solar system?',
    answers: [
      {
        text: 'Voyager 1 left the solar system entirely.',
        right: 'It did cross a major boundary.',
        far: 'It left the Sun’s bubble of solar wind, not the region dominated by the Sun’s gravity.',
      },
      {
        text: 'Voyager 1 entered interstellar plasma beyond the Sun’s bubble of solar wind.',
        right: 'It names the boundary the measurement detected.',
        far: 'The exact crossing date was inferred later from the density and earlier data.',
      },
      {
        text: 'Nothing changed; the claim is just a definition.',
        right: 'Where the solar system “ends” depends on the definition.',
        far: 'A 40-fold jump in plasma density is a physical change, not just a label.',
      },
    ],
    correct: 1,
    decisive:
      'Plasma oscillations revealed a density **more than 40× higher** than in the heliosphere. That marks interstellar plasma, not the edge of the Sun’s gravitational reach.',
    corrected:
      'Voyager 1 enters interstellar space, beyond the solar wind but still within the Sun’s gravitational reach',
    sources: [source('Gurnett et al. · Science (2013)', 'https://doi.org/10.1126/science.1241681')],
  },
];
