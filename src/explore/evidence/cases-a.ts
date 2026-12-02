import { source } from '../page.js';
import type { EvidenceCase } from './types.js';

/** Relative vs absolute · Correlation vs cause · Benchmarks vs reality · Proxies vs outcomes */
export const CASES_A: readonly EvidenceCase[] = [
  // ── Relative vs absolute ─────────────────────────────────────────────
  {
    key: 'co2',
    skill: 'rel',
    field: 'Climate',
    level: 1,
    title: 'Half again as much CO₂',
    headline: {
      text: 'Carbon dioxide now more than 50% higher than pre-industrial levels',
      outlet: 'NOAA · June 2022',
      url: 'https://www.noaa.gov/news-release/carbon-dioxide-now-more-than-50-higher-than-pre-industrial-levels',
    },
    claim: 'Carbon dioxide is up 50%, so the air is now packed with it.',
    clues: [
      'Carbon dioxide at Mauna Loa peaked for 2022 at 421 parts per million in May.',
      'Before the Industrial Revolution, CO₂ sat around 280 ppm for about 6,000 years.',
      '421 parts per million means about 0.04% of the air by volume.',
    ],
    hint: 'Do two separate divisions: 421 against 280, then 421 against a million.',
    answers: [
      {
        text: 'CO₂ now makes up a large share of the air.',
        right: 'The rise is real and large relative to where it started.',
        far: 'A 50% rise of a trace gas is still a trace gas: about 4 molecules in 10,000.',
      },
      {
        text: 'At 0.04% of the air, the change is too small to matter.',
        right: 'The absolute share really is tiny.',
        far: 'Small concentrations can have big effects. CO₂ absorbs heat radiation, so the amount that matters is not the share of the air.',
      },
      {
        text: 'CO₂ rose by half, yet it is still a trace gas whose rise matters.',
        right: 'It keeps both numbers: +50% relative to 280 ppm, and 0.04% absolute.',
        far: 'The release does not quantify warming. How much heat the extra CO₂ traps needs other evidence.',
      },
    ],
    correct: 2,
    decisive:
      '**280 → 421 ppm** is a 50% relative rise. **421 ppm = 0.042%** of the air in absolute terms. Both are true, and they answer different questions.',
    corrected:
      'CO₂ is up 50% since pre-industrial times: still a trace gas, now at a level unseen for millions of years',
    sources: [
      source(
        'NOAA Climate.gov · atmospheric carbon dioxide explained',
        'https://www.climate.gov/news-features/understanding-climate/climate-change-atmospheric-carbon-dioxide',
      ),
    ],
  },
  {
    key: 'willow',
    skill: 'rel',
    field: 'Computing',
    level: 3,
    title: 'Errors cut by half',
    headline: {
      text: 'Meet Willow, our state-of-the-art quantum chip',
      outlet: 'Google · December 2024',
      url: 'https://blog.google/technology/research/google-willow-quantum-chip/',
    },
    claim: 'Google halved quantum errors, so quantum computers can now run programs reliably.',
    clues: [
      'Each time the error-correcting code grew (distance 3 → 5 → 7), the logical error rate fell by a factor of about 2.14.',
      'The largest code still failed about 0.143% of the time in each cycle of error correction.',
      'That code used 101 physical qubits to protect one logical qubit storing information. It did not run an algorithm.',
    ],
    hint: 'Separate the trend (how fast errors shrink as the code grows) from the level (how often it still fails).',
    answers: [
      {
        text: 'Errors now shrink as codes grow, but one stored qubit still fails about once per 700 cycles.',
        right: 'It keeps the relative trend and the absolute rate together.',
        far: 'This was a memory experiment. Running long programs needs many logical qubits with far lower error rates.',
      },
      {
        text: 'Quantum computers can now run long programs without errors.',
        right: 'Shrinking errors with code size is the key requirement for scaling up.',
        far: 'A 0.143% per-cycle failure rate for a single stored qubit is far from error-free computing.',
      },
      {
        text: 'A 2.14× improvement is a minor tweak.',
        right: 'In absolute terms the error rate is still high.',
        far: 'The factor compounds. Each larger code multiplies the reduction, which is what makes it a milestone.',
      },
    ],
    correct: 0,
    decisive:
      '**Λ = 2.14 ± 0.02** per code-distance step, ending at **0.143% ± 0.003% error per cycle** for a 101-qubit distance-7 memory. Relative improvement and absolute level tell different stories.',
    corrected:
      'Google shows quantum errors shrinking as codes grow: a milestone for stored qubits, not yet reliable computing',
    sources: [
      source('Google Quantum AI · Nature paper preprint (arXiv)', 'https://arxiv.org/abs/2408.13687'),
    ],
  },
  {
    key: 'evsales',
    skill: 'rel',
    field: 'Transport',
    level: 1,
    title: 'Electric cars up 35%',
    headline: {
      text: 'Demand for electric cars is booming, with sales expected to leap 35% this year after a record-breaking 2022',
      outlet: 'IEA · April 2023',
      url: 'https://www.iea.org/news/demand-for-electric-cars-is-booming-with-sales-expected-to-leap-35-this-year-after-a-record-breaking-2022',
    },
    claim: 'Electric car sales are up 35%, so most new cars are now electric.',
    clues: [
      'More than 10 million electric cars were sold worldwide in 2022.',
      'Sales were expected to grow another 35% in 2023, to about 14 million.',
      'Electric cars’ share of the car market rose from around 4% in 2020 to 14% in 2022, projected at 18% in 2023.',
    ],
    hint: 'One number describes growth. Another describes share. Which one answers “most”?',
    answers: [
      {
        text: 'Most new cars sold are now electric.',
        right: 'Growth is rapid and sustained.',
        far: 'A projected 18% share means more than four in five new cars still were not electric.',
      },
      {
        text: '35% growth means electric cars gained 35 points of market share.',
        right: 'It notices that growth changes the share.',
        far: 'A 35% rise in sales is relative to last year’s sales, not a 35-point jump in share. The share rose 4 points.',
      },
      {
        text: 'Electric cars are a fast-growing minority, near one in five new cars.',
        right: 'It pairs the growth rate with the projected 18% share.',
        far: 'This was a projection made in April 2023, and markets differ sharply by country.',
      },
    ],
    correct: 2,
    decisive:
      '**+35% growth** versus an **18% projected share**. A fast relative change from a small base can still leave something in the minority.',
    corrected: 'Electric cars head for nearly one in five new-car sales as demand jumps 35%',
    sources: [source('IEA · Global EV Outlook 2023', 'https://www.iea.org/reports/global-ev-outlook-2023')],
  },
  {
    key: 'aviation',
    skill: 'rel',
    field: 'Transport',
    level: 1,
    title: 'Twice as safe',
    headline: {
      text: 'Study: Flying keeps getting safer',
      outlet: 'MIT News · August 2024',
      url: 'https://news.mit.edu/2024/study-flying-keeps-getting-safer-0807',
    },
    claim: 'Flying is twice as safe as a decade ago, which proves it used to be dangerous.',
    clues: [
      'In 2018–2022, the global risk of a fatality was 1 per 13.7 million passenger boardings.',
      'In 2008–2017, it was 1 per 7.9 million boardings.',
      'In 1968–1977, it was 1 per 350,000 boardings. The risk has roughly halved each decade.',
    ],
    hint: 'Turn each “1 per X million” into a chance for a single trip before comparing decades.',
    answers: [
      {
        text: 'The risk keeps halving, and it was already very small a decade ago.',
        right: 'It keeps the relative trend and the tiny absolute risk side by side.',
        far: 'Global averages hide differences between regions and airlines, which the study also reports.',
      },
      {
        text: 'If it halved, flying used to be dangerous.',
        right: 'The risk really did fall by about 40% between the two periods.',
        far: '1 in 7.9 million per boarding was already a very small risk. Halving a small risk leaves a smaller small risk.',
      },
      {
        text: 'Both risks round to zero, so the improvement is meaningless.',
        right: 'For any one traveller, both numbers are tiny.',
        far: 'Across billions of boardings, halving the risk means many lives. Small absolute risks still add up.',
      },
    ],
    correct: 0,
    decisive:
      '**1 in 7.9 million → 1 in 13.7 million** per boarding. The relative change is large, the absolute risk was small before and after.',
    corrected:
      'Commercial flying keeps halving its fatality risk each decade, now about 1 per 13.7 million boardings',
    sources: [
      source(
        'Barnett & Reig Torra · Journal of Air Transport Management (2024)',
        'https://doi.org/10.1016/j.jairtraman.2024.102641',
      ),
    ],
  },
  {
    key: 'datacentres',
    skill: 'rel',
    field: 'Computing',
    level: 2,
    title: 'Data centres double',
    headline: {
      text: 'AI is set to drive surging electricity demand from data centres while offering the potential to transform how the energy sector works',
      outlet: 'IEA · April 2025',
      url: 'https://www.iea.org/news/ai-is-set-to-drive-surging-electricity-demand-from-data-centres-while-offering-the-potential-to-transform-how-the-energy-sector-works',
    },
    claim: 'AI data centres will double the world’s electricity demand by 2030.',
    clues: [
      'Data centres used around 415 TWh in 2024, about 1.5% of the world’s electricity.',
      'In the IEA’s base case, their use more than doubles to around 945 TWh by 2030.',
      'The projections spread widely: the cases for 2035 range from 700 to 1,700 TWh.',
    ],
    hint: 'Ask what is doubling: the world’s demand, or one slice of it?',
    answers: [
      {
        text: 'World electricity demand doubles because of data centres.',
        right: 'Data-centre demand really does more than double in the base case.',
        far: 'Doubling a 1.5% slice adds roughly 1.5% of today’s total, not 100%.',
      },
      {
        text: 'A small slice of global demand is projected to double, which matters most where centres cluster.',
        right: 'It keeps the doubling attached to the 1.5% base.',
        far: 'It is a projection with a wide range, not a measurement.',
      },
      {
        text: 'At 1.5%, data centres are irrelevant to the grid.',
        right: 'Globally, the share is small.',
        far: 'Growth is concentrated in particular places, where a new campus can strain local grids.',
      },
    ],
    correct: 1,
    decisive:
      '**415 TWh ≈ 1.5%** of global electricity, projected to reach **~945 TWh by 2030**. The relative change is large, and the absolute share stays modest.',
    corrected:
      'Data-centre electricity use set to more than double by 2030, from about 1.5% of the world’s total',
    sources: [
      source(
        'IEA · Energy and AI executive summary',
        'https://www.iea.org/reports/energy-and-ai/executive-summary',
      ),
    ],
  },
  {
    key: 'arctic',
    skill: 'rel',
    field: 'Climate',
    level: 2,
    title: 'Four times faster',
    headline: {
      text: 'The Arctic has warmed nearly four times faster than the globe since 1979',
      outlet: 'Communications Earth & Environment · August 2022',
      url: 'https://www.nature.com/articles/s43247-022-00498-3',
    },
    claim: 'The Arctic is now four times hotter than the rest of the world.',
    clues: [
      'The study compared warming trends over the 43 years from 1979, using several observational datasets.',
      'Arctic temperatures rose nearly four times as fast as the global average over that period.',
      'The figure is a ratio of trends, the rate of change, not a comparison of temperatures.',
    ],
    hint: 'Is the “four times” comparing how warm places are, or how fast they changed?',
    answers: [
      {
        text: 'The Arctic is four times hotter than elsewhere.',
        right: 'The Arctic is changing unusually fast.',
        far: 'The ratio compares rates of warming. The Arctic remains far colder than the rest of the globe.',
      },
      {
        text: 'The Arctic’s warming rate has been nearly four times the global rate.',
        right: 'It reads the ratio as a comparison of trends.',
        far: 'The exact ratio depends on the period and the Arctic boundary chosen, which the study examines.',
      },
      {
        text: 'A ratio says nothing useful without absolute temperatures.',
        right: 'Absolute changes matter for ice and ecosystems.',
        far: 'A ratio of trends is informative on its own: it shows where warming is concentrated.',
      },
    ],
    correct: 1,
    decisive:
      'The key word is **faster**: the study divides the Arctic warming trend by the global warming trend over **1979–2021**. It compares rates, not temperatures.',
    corrected: 'The Arctic has been warming nearly four times as fast as the planet as a whole',
    sources: [source('Rantanen et al. · open-access paper', 'https://doi.org/10.1038/s43247-022-00498-3')],
  },

  // ── Correlation vs cause ─────────────────────────────────────────────
  {
    key: 'chocolate',
    skill: 'cause',
    field: 'Everyday statistics',
    level: 1,
    title: 'Chocolate and Nobel prizes',
    headline: {
      text: 'Chocolate Consumption, Cognitive Function, and Nobel Laureates',
      outlet: 'New England Journal of Medicine · 2012',
      url: 'https://doi.org/10.1056/NEJMon1211064',
    },
    claim: 'Eating more chocolate makes a country win more Nobel Prizes.',
    clues: [
      'The note compared 23 countries: chocolate eaten per person against Nobel laureates per 10 million people.',
      'The correlation was strong: r = 0.791.',
      'It used national averages. It had no data on what any laureate actually ate.',
    ],
    hint: 'Each data point is a country. What else differs between countries that might drive both numbers?',
    answers: [
      {
        text: 'Countries that eat more chocolate have more laureates, possibly because wealth drives both.',
        right: 'It accepts the pattern but leaves room for a shared cause.',
        far: 'Wealth is one plausible confounder. The data alone cannot identify which one.',
      },
      {
        text: 'The correlation is a fluke and means nothing.',
        right: 'The idea sounds absurd, and some correlations are chance.',
        far: 'A correlation of 0.79 across 23 countries is unlikely to be pure chance. The association is real; the explanation is the question.',
      },
      {
        text: 'Chocolate improves thinking enough to raise a nation’s Nobel count.',
        right: 'Cocoa compounds have been studied for effects on cognition.',
        far: 'Country-level averages cannot show that individual laureates ate more chocolate, let alone that it caused their work.',
      },
    ],
    correct: 0,
    decisive:
      '**r = 0.791 across 23 countries**, using national averages. A correlation between countries cannot show a cause inside people.',
    corrected: 'Chocolate-loving countries win more Nobels, and national wealth is a likely shared reason',
    sources: [
      source(
        'NIH Office of Science Education · correlation vs causation',
        'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3880486/',
      ),
    ],
  },
  {
    key: 'coffee',
    skill: 'cause',
    field: 'Everyday statistics',
    level: 2,
    title: 'The coffee drinkers',
    headline: {
      text: 'NIH study finds that coffee drinkers have lower risk of death',
      outlet: 'NIH · May 2012',
      url: 'https://irp.nih.gov/news-and-events/in-the-news/nih-study-finds-that-coffee-drinkers-have-lower-risk-of-death',
    },
    claim: 'Drinking coffee every day will make you live longer.',
    clues: [
      'The study followed about 400,000 U.S. adults aged 50 to 71 in the NIH-AARP Diet and Health Study.',
      'People reported their own coffee intake once, at the start. Nobody was assigned to drink coffee.',
      'Coffee drinkers were less likely to die during follow-up, and the lead researcher said a causal link could not be inferred.',
    ],
    hint: 'Who decided how much coffee each person drank?',
    answers: [
      {
        text: 'Coffee drinking was associated with lower death risk, but people chose their own coffee.',
        right: 'It keeps the finding and the design together.',
        far: 'The study adjusted for factors such as smoking, but unmeasured differences can remain.',
      },
      {
        text: 'Coffee extends life.',
        right: 'The association was consistent across many causes of death and large in sample size.',
        far: 'Size does not fix design. Without assignment, coffee drinkers may differ in ways that matter.',
      },
      {
        text: 'With self-reported coffee, the result is worthless.',
        right: 'Measuring intake once, by self-report, is a real weakness.',
        far: 'A large, careful observational study is useful evidence, especially that coffee is not harmful.',
      },
    ],
    correct: 0,
    decisive:
      'The design: **observational, self-selected intake**, measured once in about 400,000 people. Strong association, no assignment.',
    corrected:
      'In a large study, coffee drinkers were less likely to die, though the design cannot show coffee is the reason',
    sources: [
      source(
        'Freedman et al. · New England Journal of Medicine (2012)',
        'https://doi.org/10.1056/NEJMoa1112010',
      ),
    ],
  },
  {
    key: 'solarhomes',
    skill: 'cause',
    field: 'Energy',
    level: 2,
    title: 'The solar-home premium',
    headline: {
      text: 'Selling Into the Sun: Price Premium Analysis of a Multi-State Dataset of Solar Homes',
      outlet: 'Berkeley Lab · January 2015',
      url: 'https://emp.lbl.gov/publications/selling-sun-price-premium-analysis',
    },
    claim: 'Put solar panels on your house and it will sell for $15,000 more.',
    clues: [
      'The study analysed home sales across eight states over twelve years.',
      'It compared prices statistically, controlling for home size, age, location and market timing.',
      'Homes with owned solar systems sold for about $4 per watt more on average, roughly $15,000 for a typical 3.6 kW system.',
    ],
    hint: 'Is $15,000 a guarantee for one house, or an average estimated across many?',
    answers: [
      {
        text: 'Solar homes only sell for more because richer buyers choose them.',
        right: 'Buyers of solar homes may differ from other buyers.',
        far: 'The study controlled for many house and market features. Self-selection is a caveat, not a refutation.',
      },
      {
        text: 'Adding solar raises any home’s price by $15,000.',
        right: 'It reports the study’s headline figure correctly.',
        far: 'It is an average across many sales, sensitive to location, system size and age, and it applied to owned systems.',
      },
      {
        text: 'Across many sales, owned solar was linked to a price premium of about $4 per watt.',
        right: 'It describes a statistically controlled average.',
        far: 'Controls reduce confounding but do not remove it. It is not a randomized test.',
      },
    ],
    correct: 2,
    decisive:
      'A **hedonic price model** across thousands of sales found **≈$4/W** for owned systems. It controls for observed features; it is still an observational estimate.',
    corrected: 'Homes with owned solar sold for about $4 per watt more on average in an eight-state study',
    sources: [
      source(
        'Berkeley Lab news · premiums for U.S. solar home sales',
        'https://newscenter.lbl.gov/2015/01/13/berkeley-lab-illuminates-price-premiums-u-s-solar-home-sales/',
      ),
    ],
  },
  {
    key: 'sunclimate',
    skill: 'cause',
    field: 'Climate',
    level: 1,
    title: 'Is it the Sun?',
    headline: {
      text: 'What Is the Sun’s Role in Climate Change?',
      outlet: 'NASA Science · 2019',
      url: 'https://science.nasa.gov/earth/climate-change/what-is-the-suns-role-in-climate-change/',
    },
    claim: 'Global warming is just the Sun’s natural cycle.',
    clues: [
      'For more than 40 years, satellites have watched the Sun’s energy output, which has varied by less than 0.1%.',
      'The solar energy reaching Earth has followed the 11-year cycle with no net increase since the 1950s.',
      'Global temperatures rose sharply over the same decades.',
    ],
    hint: 'For one thing to explain another, they need to move together. Did they?',
    answers: [
      {
        text: 'The Sun does not affect Earth’s climate.',
        right: 'It notices the Sun cannot explain the recent rise.',
        far: 'The Sun drives climate overall and its cycle causes small variations. It just has not increased.',
      },
      {
        text: 'The Sun is driving recent warming.',
        right: 'Solar changes have influenced climate in the past.',
        far: 'Since the 1950s solar input shows no net rise while temperatures climbed. The two diverged.',
      },
      {
        text: 'Solar output and temperature diverged, so the Sun cannot explain recent warming.',
        right: 'A cause should move with its effect, and these did not.',
        far: 'This rules out one explanation. Identifying the actual cause needs other evidence.',
      },
    ],
    correct: 2,
    decisive:
      'Satellite measurements show **no net increase in solar energy since the 1950s** while temperatures rose. A missing correlation can rule a cause out.',
    corrected: 'NASA: the Sun’s output has not risen since the 1950s, so it cannot explain recent warming',
    sources: [
      source('NASA · evidence for climate change', 'https://science.nasa.gov/climate-change/evidence/'),
    ],
  },
  {
    key: 'dst',
    skill: 'cause',
    field: 'Transport',
    level: 3,
    title: 'Spring forward, crash more?',
    headline: {
      text: '‘Spring forward’ to daylight saving time brings surge in deadly crashes',
      outlet: 'CU Boulder Today · January 2020',
      url: 'https://www.colorado.edu/today/2020/01/30/spring-forward-daylight-saving-time-brings-surge-deadly-crashes',
    },
    claim: 'Daylight saving time makes driving 6% deadlier.',
    clues: [
      'Researchers analysed about 732,000 U.S. fatal crashes from 1996 to 2017.',
      'They compared the week after the spring clock change with the weeks around it. Fatal crashes rose about 6%.',
      'The autumn change back to standard time showed no comparable effect.',
    ],
    hint: 'This is not a simple before-and-after across years. What does comparing neighbouring weeks rule out?',
    answers: [
      {
        text: 'Daylight saving time makes all driving 6% deadlier.',
        right: 'It reports the 6% figure.',
        far: 'The rise applied to the week after the spring change, not all year.',
      },
      {
        text: 'It is only a correlation, so nothing can be said about cause.',
        right: 'Observational data deserve caution.',
        far: 'Comparing the same calendar position across 22 years against nearby weeks is a natural experiment that makes a causal reading stronger.',
      },
      {
        text: 'The spring shift was followed by about 6% more fatal crashes that week, a design that supports a causal link.',
        right: 'It uses the timing design and keeps the effect limited to that week.',
        far: 'The mechanism, likely lost sleep, was inferred, not measured.',
      },
    ],
    correct: 2,
    decisive:
      'The **design**: a sudden, nationwide change at a known date, compared against neighbouring weeks across **22 years**. That is why a correlation here carries more causal weight than usual.',
    corrected:
      'Fatal crashes rise about 6% in the week after clocks spring forward, a study of 22 years finds',
    sources: [source('Fritz et al. · Current Biology (2020)', 'https://doi.org/10.1016/j.cub.2019.12.045')],
  },
  {
    key: 'aicode',
    skill: 'cause',
    field: 'Computing',
    level: 2,
    title: 'Code with an assistant',
    headline: {
      text: 'Do Users Write More Insecure Code with AI Assistants?',
      outlet: 'Stanford researchers · ACM CCS 2023',
      url: 'https://arxiv.org/abs/2211.03622',
    },
    claim: 'People who use AI coding tools are just sloppier programmers.',
    clues: [
      'Participants were randomly assigned to work with or without an AI assistant on security-related tasks.',
      'Those with the assistant, based on OpenAI’s codex-davinci-002, wrote significantly less secure code.',
      'They were also more likely to believe their code was secure.',
    ],
    hint: 'Who decided which participants got the assistant?',
    answers: [
      {
        text: 'In this randomized study, assistant access led to less secure code.',
        right: 'Random assignment means the groups differed mainly by the tool.',
        far: 'One study, specific tasks and an early model. It does not cover every tool or setting.',
      },
      {
        text: 'Careless programmers choose AI tools; the tool had no effect.',
        right: 'In everyday use, self-selection would be a real worry.',
        far: 'Here the researchers assigned the assistant at random, which removes self-selection.',
      },
      {
        text: 'AI coding assistants make software insecure everywhere.',
        right: 'The effect in this experiment was significant.',
        far: 'The study tested one model on particular tasks with a modest group of participants.',
      },
    ],
    correct: 0,
    decisive:
      '**Random assignment** to the assistant. That design choice turns “users of AI write worse code” into “access to this AI caused less secure code in these tasks.”',
    corrected:
      'In a randomized study, people given an early AI coding assistant wrote less secure code and felt more confident',
    sources: [source('Perry et al. · ACM CCS 2023 paper', 'https://doi.org/10.1145/3576915.3623157')],
  },

  // ── Benchmarks vs reality ────────────────────────────────────────────
  {
    key: 'lab2road',
    skill: 'bench',
    field: 'Transport',
    level: 2,
    title: 'The fuel-economy gap',
    headline: {
      text: 'From laboratory to road: A 2017 update',
      outlet: 'ICCT · November 2017',
      url: 'https://theicct.org/publication/from-laboratory-to-road-a-2017-update/',
    },
    claim: 'Official tests show European cars use far less fuel than they did in 2001.',
    clues: [
      'The analysis compared official laboratory CO₂ values with real-world data from about 1.1 million cars.',
      'The gap between official and real-world values grew from 9% in 2001 to 42% in 2016.',
      'The ICCT found the gap cancelled out about two-thirds of the on-paper efficiency gains since 2001.',
    ],
    hint: 'Compare the official improvement with how much the lab-to-road gap widened.',
    answers: [
      {
        text: 'Real cars improved, but much less than the official tests showed.',
        right: 'It accepts some real progress and the widening gap.',
        far: 'Driving style and conditions vary, so the gap differs between drivers.',
      },
      {
        text: 'Cars improved exactly as the official tests say.',
        right: 'Official values did fall substantially.',
        far: 'The test drifted away from real driving. Lab improvements overstated road improvements.',
      },
      {
        text: 'Real-world fuel use has not improved at all.',
        right: 'Much of the improvement existed only on paper.',
        far: 'About a third of the official gain still appeared on the road.',
      },
    ],
    correct: 0,
    decisive:
      'The **lab-to-road gap: 9% in 2001, 42% in 2016**, measured on about 1.1 million cars. The benchmark improved faster than the reality.',
    corrected:
      'Europe’s cars got more efficient, but official tests overstated the gain as the lab-to-road gap hit 42%',
    sources: [
      source(
        'ICCT · full white paper (PDF)',
        'https://theicct.org/wp-content/uploads/2021/06/Lab-to-road-2017_ICCT-white-paper_06112017_vF.pdf',
      ),
    ],
  },
  {
    key: 'coldev',
    skill: 'bench',
    field: 'Transport',
    level: 1,
    title: 'Range on a cold day',
    headline: {
      text: 'Icy Temperatures Cut Electric Vehicle Range Nearly in Half',
      outlet: 'AAA Newsroom · February 2019',
      url: 'https://newsroom.aaa.com/2019/02/cold-weather-reduces-electric-vehicle-range/',
    },
    claim: 'Electric cars lose half their battery capacity in winter.',
    clues: [
      'AAA tested five electric cars on a dynamometer in a climate chamber.',
      'At 20°F with the heater running, average driving range fell 41% compared with 75°F.',
      'At 95°F with air-conditioning, range fell 17%.',
    ],
    hint: 'What was using the energy: the cold battery, or the heater?',
    answers: [
      {
        text: 'Cold weather permanently destroys battery capacity.',
        right: 'Cold does reduce what a battery delivers.',
        far: 'The test measured range under conditions, not lasting damage. Range returns in mild weather.',
      },
      {
        text: 'Rated range overstates what drivers get in cold weather with the heater on.',
        right: 'It ties the 41% to the specific test condition.',
        far: 'This was a lab test of five 2019 models. Heat pumps and newer cars may do better.',
      },
      {
        text: 'Gasoline cars lose just as much range in the cold.',
        right: 'All cars use more energy in the cold.',
        far: 'The test did not measure gasoline cars, so it cannot support the comparison.',
      },
    ],
    correct: 1,
    decisive:
      '**41% less range at 20°F with HVAC on**, against **17% at 95°F**. The rated range is a mild-weather benchmark.',
    corrected: 'AAA: running the heat at 20°F cut electric cars’ range by 41% in lab tests',
    sources: [
      source('U.S. DOE · fuel economy in cold weather', 'https://www.fueleconomy.gov/feg/coldweather.shtml'),
    ],
  },
  {
    key: 'barexam',
    skill: 'bench',
    field: 'Computing',
    level: 2,
    title: 'Top 10% on the bar',
    headline: {
      text: 'Re-evaluating GPT-4’s bar exam performance',
      outlet: 'Artificial Intelligence and Law · 2024',
      url: 'https://link.springer.com/article/10.1007/s10506-024-09396-9',
    },
    claim: 'An AI scores better than 90% of lawyers, so it could replace most of them.',
    clues: [
      'OpenAI reported that GPT-4 scored around the top 10% on a simulated bar exam.',
      'That comparison group was heavily skewed toward people retaking the exam after failing it.',
      'Against first-time takers, the re-analysis estimated about the 62nd percentile, and about the 42nd on essays.',
    ],
    hint: 'A percentile depends on who you are compared with. Who was in the original comparison group?',
    answers: [
      {
        text: 'The AI beats 90% of lawyers.',
        right: 'It repeats the original reported figure.',
        far: 'The figure depended on a comparison group weighted toward repeat takers, not lawyers.',
      },
      {
        text: 'The AI passed a bar exam, but its percentile depends on who it is compared with, and the exam is not legal work.',
        right: 'It separates exam score, comparison group and the real job.',
        far: 'Even a corrected percentile is a benchmark. It does not measure client work.',
      },
      {
        text: 'The AI failed the bar exam.',
        right: 'The original percentile was inflated.',
        far: 'The re-analysis still estimated a passing-level score. It lowered the percentile, not the pass.',
      },
    ],
    correct: 1,
    decisive:
      'The **comparison group**: about the **62nd percentile** against first-time takers, versus the advertised ~90th against a pool weighted toward repeat takers.',
    corrected: 'GPT-4’s bar score looks closer to the 62nd percentile against first-time takers',
    sources: [source('OpenAI · GPT-4 technical report', 'https://arxiv.org/abs/2303.08774')],
  },
  {
    key: 'supremacy',
    skill: 'bench',
    field: 'Computing',
    level: 3,
    title: '200 seconds vs 10,000 years',
    headline: {
      text: 'Quantum Supremacy Using a Programmable Superconducting Processor',
      outlet: 'Google Research · October 2019',
      url: 'https://research.google/blog/quantum-supremacy-using-a-programmable-superconducting-processor/',
    },
    claim: 'Google’s quantum computer is now billions of times faster than any supercomputer.',
    clues: [
      'Google’s 53-qubit Sycamore sampled the output of random quantum circuits in about 200 seconds.',
      'Google estimated the same task would take a supercomputer about 10,000 years.',
      'IBM argued a classical supercomputer could do it in about 2.5 days with a better method. The task had no practical use.',
    ],
    hint: 'What task was timed, and was everyone agreed on the classical baseline?',
    answers: [
      {
        text: 'The chip beat classical computers on one purpose-built task, with a disputed margin.',
        right: 'It keeps the benchmark, the contested baseline and the narrow task together.',
        far: 'Later classical algorithms narrowed the gap further, so the claim aged quickly.',
      },
      {
        text: 'Quantum computers are now faster than supercomputers at everything.',
        right: 'The benchmark result was a real experimental milestone.',
        far: 'It covered random circuit sampling, a task chosen because it is hard classically.',
      },
      {
        text: 'The result was faked because IBM disproved it.',
        right: 'The 10,000-year estimate was contested.',
        far: 'IBM challenged the classical estimate, not the quantum measurement.',
      },
    ],
    correct: 0,
    decisive:
      'The benchmark was **random circuit sampling**: ~200 s on Sycamore versus Google’s 10,000-year estimate and IBM’s ~2.5-day counter-estimate. A benchmark chosen to be hard classically is not general speed.',
    corrected:
      'Google’s quantum chip beat supercomputers at a single, specially chosen task, though rivals disputed the margin',
    sources: [
      source('Arute et al. · Nature (2019)', 'https://doi.org/10.1038/s41586-019-1666-5'),
      source(
        'IBM Research · On “quantum supremacy”',
        'https://www.ibm.com/quantum/blog/on-quantum-supremacy',
      ),
    ],
  },
  {
    key: 'graphene',
    skill: 'bench',
    field: 'Materials',
    level: 2,
    title: 'Stronger than steel',
    headline: {
      text: 'Graphene has record-breaking strength',
      outlet: 'Physics World · July 2008',
      url: 'https://physicsworld.com/a/graphene-has-record-breaking-strength/',
    },
    claim: 'Graphene cables will soon be 200 times stronger than steel cables.',
    clues: [
      'Researchers pressed an atomic-force-microscope tip into tiny graphene sheets suspended over micron-sized holes.',
      'The sheets were defect-free single layers. Their intrinsic strength was 42 N/m.',
      'Intrinsic strength is the stress a perfect material withstands before every bond in a cross-section breaks at once.',
    ],
    hint: 'How big and how perfect were the samples, compared with a steel cable?',
    answers: [
      {
        text: 'Perfect graphene is the strongest material measured, at microscopic scale.',
        right: 'It respects what was tested: tiny, defect-free sheets.',
        far: 'Large-scale graphene materials contain defects and joins that the test did not include.',
      },
      {
        text: 'Graphene cables will be 200 times stronger than steel.',
        right: 'The intrinsic strength measured was extraordinary.',
        far: 'A flawless micron-sized sheet is not a cable. Bulk materials fail at their weakest points.',
      },
      {
        text: 'A microscope test says nothing about strength.',
        right: 'Nanoscale tests do not translate directly to engineering parts.',
        far: 'Nanoindentation is a standard way to measure intrinsic strength. The limit is scale, not method.',
      },
    ],
    correct: 0,
    decisive:
      '**42 N/m on defect-free, micron-sized monolayers**. That is an upper bound for perfect material, not the strength of anything built from it.',
    corrected:
      'Flawless graphene proves the strongest material ever measured, in sheets a few microns across',
    sources: [source('Lee et al. · Science (2008)', 'https://doi.org/10.1126/science.1157996')],
  },
  {
    key: 'solarcap',
    skill: 'bench',
    field: 'Energy',
    level: 1,
    title: 'Half of new power is solar',
    headline: {
      text: 'More than half of new U.S. electric-generating capacity in 2023 will be solar',
      outlet: 'U.S. EIA · February 2023',
      url: 'https://www.eia.gov/todayinenergy/detail.php?id=55419',
    },
    claim: 'Solar will supply more than half of the new electricity Americans use.',
    clues: [
      'Developers planned 54.5 GW of new utility-scale capacity for 2023. 54% of it was solar.',
      'Capacity is the maximum output a plant can produce, the number on the nameplate.',
      'In 2023, U.S. solar photovoltaic plants ran at a 23% capacity factor on average; nuclear plants ran at 93%.',
    ],
    hint: 'Capacity is a rating. Energy is rating × hours actually produced.',
    answers: [
      {
        text: 'Solar will supply more than half of new electricity.',
        right: 'Solar is most of the new capacity.',
        far: 'At a ~23% capacity factor, each solar megawatt makes far less energy than a megawatt running most of the time.',
      },
      {
        text: 'Capacity numbers are meaningless.',
        right: 'Capacity alone can mislead about energy.',
        far: 'Capacity matters for peak supply and costs. It is just not energy.',
      },
      {
        text: 'Solar leads new capacity, but its share of new energy is smaller.',
        right: 'It separates the nameplate rating from energy produced.',
        far: 'New batteries and transmission affect how much solar energy is actually used.',
      },
    ],
    correct: 2,
    decisive:
      '**Capacity factor**: solar PV averaged **23.2%** in 2023 against **93.0%** for nuclear. A rating of 1 MW is a benchmark, not output.',
    corrected:
      'Solar makes up most new U.S. generating capacity in 2023, though it produces less energy per megawatt',
    sources: [
      source(
        'EIA · Electric Power Monthly, capacity factors (Table 6.07.B)',
        'https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=epmt_6_07_b',
      ),
    ],
  },

  // ── Proxies vs outcomes ──────────────────────────────────────────────
  {
    key: 'dart',
    skill: 'proxy',
    field: 'Astronomy',
    level: 1,
    title: 'An orbit changed',
    headline: {
      text: 'NASA Confirms DART Mission Impact Changed Asteroid’s Motion in Space',
      outlet: 'NASA · October 2022',
      url: 'https://www.nasa.gov/news-release/nasa-confirms-dart-mission-impact-changed-asteroids-motion-in-space/',
    },
    claim: 'NASA knocked a dangerous asteroid off a collision course with Earth.',
    clues: [
      'The spacecraft hit Dimorphos, the small moonlet of the asteroid Didymos.',
      'Before impact, Dimorphos took 11 hours 55 minutes to circle Didymos. Afterwards, telescopes measured about 32 minutes less.',
      'Neither asteroid was a threat to Earth. The moonlet’s orbit served as a clock for measuring a small push.',
    ],
    hint: 'The quantity measured was a time. What was being timed?',
    answers: [
      {
        text: 'A dangerous asteroid now misses Earth.',
        right: 'The test was about planetary defence.',
        far: 'Neither asteroid was on an Earth-impact course. The outcome you care about was not at stake.',
      },
      {
        text: 'The moonlet stopped orbiting its companion.',
        right: 'The orbit did change.',
        far: 'A shorter orbital period means it is still orbiting, just faster.',
      },
      {
        text: 'The impact measurably changed a moonlet’s orbit around its companion.',
        right: 'It describes the measured quantity: the orbital period.',
        far: 'The change is a proxy for deflection capability. Defending Earth from a real threat is untested.',
      },
    ],
    correct: 2,
    decisive:
      'The **orbital period of Dimorphos** fell from 11 h 55 min by about **32 minutes**. A measurable proxy for “can we deflect an asteroid?”, not the outcome itself.',
    corrected:
      'NASA’s DART impact shortened a harmless moonlet’s orbit by 32 minutes, a first test of asteroid deflection',
    sources: [source('Thomas et al. · Nature (2023)', 'https://doi.org/10.1038/s41586-023-05805-2')],
  },
  {
    key: 'nif',
    skill: 'proxy',
    field: 'Energy',
    level: 2,
    title: 'More energy out than in',
    headline: {
      text: 'Lawrence Livermore National Laboratory achieves fusion ignition',
      outlet: 'LLNL · December 2022',
      url: 'https://www.llnl.gov/article/49306/lawrence-livermore-national-laboratory-achieves-fusion-ignition',
    },
    claim: 'Fusion now produces more energy than it uses, so fusion power plants are ready.',
    clues: [
      'The lasers delivered 2.05 megajoules of energy to the fuel target.',
      'The target released 3.15 megajoules of fusion energy.',
      'The accounting starts at the target. It excludes the much larger electricity the laser system draws from the grid.',
    ],
    hint: 'Where does the energy accounting start: the power socket or the target?',
    answers: [
      {
        text: 'Fusion power plants are now ready to build.',
        right: 'Target gain above 1 was a genuine first.',
        far: 'A power plant needs net electricity from the whole system, repeated many times per second.',
      },
      {
        text: 'The experiment released more energy than the lasers delivered to the target.',
        right: 'It describes target gain: 3.15 MJ out for 2.05 MJ in.',
        far: 'It is a physics milestone. Whole-system energy balance is a different measure.',
      },
      {
        text: 'The result is meaningless because the lasers used more power.',
        right: 'Wall-plug energy is much larger than 2.05 MJ.',
        far: 'Ignition at the target was a scientific threshold sought for decades.',
      },
    ],
    correct: 1,
    decisive:
      '**3.15 MJ out / 2.05 MJ in at the target**. Target gain is a proxy on the path to power, not net electricity.',
    corrected:
      'Livermore lasers trigger the first fusion shot to release more energy than they delivered to the fuel',
    sources: [
      source('LLNL · how NIF achieved ignition', 'https://lasers.llnl.gov/science/achieving-fusion-ignition'),
    ],
  },
  {
    key: 'cfe',
    skill: 'proxy',
    field: 'Energy',
    level: 2,
    title: '100% renewable?',
    headline: {
      text: 'Our third decade of climate action: Realizing a carbon-free future',
      outlet: 'Google · September 2020',
      url: 'https://blog.google/outreach-initiatives/sustainability/our-third-decade-climate-action-realizing-carbon-free-future/',
    },
    claim: 'Google’s data centres run entirely on renewable power.',
    clues: [
      'Since 2017, Google has bought renewable energy equal to 100% of its annual electricity use.',
      'In 2020, Google reported that 67% of its data-centre electricity was matched with carbon-free sources hour by hour.',
      'Its stated goal is to reach 24/7 carbon-free energy on every grid it operates on by 2030.',
    ],
    hint: 'Matching a year’s total is one measure. Matching each hour is another.',
    answers: [
      {
        text: 'Annual purchases matched total use, but each hour only about two-thirds was carbon-free.',
        right: 'It separates the annual-matching proxy from hourly supply.',
        far: 'Hourly matching is a better measure, but it still depends on accounting rules for each grid.',
      },
      {
        text: 'Every hour, all of Google’s power is renewable.',
        right: 'The annual purchases really did equal 100% of use.',
        far: 'Annual matching counts totals. At night and in some regions, the servers drew on fossil power.',
      },
      {
        text: 'Annual matching is greenwashing with no effect.',
        right: 'Annual matching can overstate clean supply.',
        far: 'The purchases funded large amounts of new clean energy. They just do not describe each hour.',
      },
    ],
    correct: 0,
    decisive:
      '**100% annual matching** versus **67% hourly carbon-free energy (2020)**. Both are real measures of different things.',
    corrected:
      'Google matched its yearly use with renewables, and about two-thirds of its power was carbon-free hour by hour',
    sources: [
      source(
        'Google Cloud · carbon-free energy percentage for 2020',
        'https://cloud.google.com/blog/topics/sustainability/google-releases-carbon-free-energy-percentage-for-2020/',
      ),
    ],
  },
  {
    key: 'toi700',
    skill: 'proxy',
    field: 'Astronomy',
    level: 1,
    title: 'Earth-size in the zone',
    headline: {
      text: 'NASA Planet Hunter Finds Earth-Size Habitable-Zone World',
      outlet: 'NASA JPL · January 2020',
      url: 'https://www.jpl.nasa.gov/news/nasa-planet-hunter-finds-earth-size-habitable-zone-world/',
    },
    claim: 'NASA found a second Earth where people could live.',
    clues: [
      'TOI 700 d is about 20% larger than Earth and orbits a small, cool M dwarf every 37 days.',
      'It receives 86% of the energy Earth gets from the Sun, which puts it in its star’s habitable zone.',
      'Its atmosphere and composition are unknown, and it is probably tidally locked.',
    ],
    hint: 'What does “habitable zone” measure: conditions on the planet, or distance from the star?',
    answers: [
      {
        text: 'It is an Earth-size planet at a distance where liquid water could be possible.',
        right: 'It treats the zone as a location-based proxy.',
        far: 'Whether it has water or air at all requires measurements not yet made.',
      },
      {
        text: 'Habitable-zone planets are no more likely to support life than any other.',
        right: 'The label is easy to over-read.',
        far: 'Starlight that could allow liquid water is a sensible first filter for follow-up.',
      },
      {
        text: 'It is a second Earth that could support people.',
        right: 'Size and starlight are similar to Earth’s.',
        far: 'Without knowing its atmosphere, the planet’s surface conditions are unknown.',
      },
    ],
    correct: 0,
    decisive:
      '**86% of Earth’s sunlight** places it in the habitable zone. The zone is a proxy based on starlight, not a measurement of the planet.',
    corrected: 'TESS finds an Earth-size planet where liquid water could exist, if it has an atmosphere',
    sources: [source('Gilbert et al. · discovery paper (arXiv)', 'https://arxiv.org/abs/2001.00952')],
  },
  {
    key: 'plastics',
    skill: 'proxy',
    field: 'Materials',
    level: 1,
    title: 'Recyclable is not recycled',
    headline: {
      text: 'Plastic pollution is growing relentlessly as waste management and recycling fall short, says OECD',
      outlet: 'OECD · February 2022',
      url: 'https://www.oecd.org/en/about/news/press-releases/2022/02/plastic-pollution-is-growing-relentlessly-as-waste-management-and-recycling-fall-short.html',
    },
    claim: 'Most plastic is recyclable, so most plastic gets recycled.',
    clues: [
      'The world produced 353 million tonnes of plastic waste in 2019.',
      'Only 9% was ultimately recycled. 19% was incinerated and almost 50% went to sanitary landfill.',
      '22% evaded waste management systems altogether.',
    ],
    hint: 'A recycling symbol describes the material. What does the 9% describe?',
    answers: [
      {
        text: 'Recycling plastic is pointless.',
        right: 'The 9% rate is low.',
        far: 'The figure shows a system falling short, not that recycling cannot work.',
      },
      {
        text: 'Most plastic waste gets recycled.',
        right: 'Much plastic is technically recyclable.',
        far: 'Recyclability is a property. The outcome measured was 9% actually recycled.',
      },
      {
        text: 'Only about 9% of plastic waste was actually recycled in 2019.',
        right: 'It uses the outcome measure, not the label.',
        far: 'Rates vary widely between countries and plastic types.',
      },
    ],
    correct: 2,
    decisive:
      '**9% recycled** of 353 Mt of plastic waste in 2019. “Recyclable” is a proxy; tonnes actually recycled is the outcome.',
    corrected: 'Only 9% of the world’s plastic waste gets recycled, OECD finds',
    sources: [
      source(
        'OECD · Global Plastics Outlook',
        'https://www.oecd.org/en/publications/global-plastics-outlook_de747aef-en.html',
      ),
    ],
  },
  {
    key: 'evlife',
    skill: 'proxy',
    field: 'Transport',
    level: 2,
    title: 'Zero emissions?',
    headline: {
      text: 'A global comparison of the life-cycle greenhouse gas emissions of combustion engine and electric passenger cars',
      outlet: 'ICCT · July 2021',
      url: 'https://theicct.org/publication/a-global-comparison-of-the-life-cycle-greenhouse-gas-emissions-of-combustion-engine-and-electric-passenger-cars/',
    },
    claim: 'Electric cars produce zero emissions.',
    clues: [
      'Battery-electric cars have no tailpipe emissions.',
      'Over their lifetimes, including manufacturing and electricity, medium-size battery-electric cars registered in 2021 emitted 66–69% less than comparable gasoline cars in Europe.',
      'The advantage was 60–68% in the U.S., 37–45% in China and 19–34% in India.',
    ],
    hint: 'A tailpipe is one place emissions happen. Where else?',
    answers: [
      {
        text: 'Electric cars produce zero emissions.',
        right: 'Tailpipe emissions are zero.',
        far: 'Building the battery and generating the electricity both emit, and the study counts them.',
      },
      {
        text: 'Life-cycle emissions are much lower, by an amount that depends on the grid.',
        right: 'It uses the full life cycle and keeps the regional range.',
        far: 'The estimates assume grids clean up as projected. Real results vary by car and use.',
      },
      {
        text: 'Electric cars are no better than gasoline cars once batteries are counted.',
        right: 'Battery production adds substantial emissions.',
        far: 'Across all four markets studied, electric cars still came out ahead over their lifetime.',
      },
    ],
    correct: 1,
    decisive:
      'The life-cycle outcome: **66–69% lower** in Europe, **19–34% lower** in India. Tailpipe emissions are a proxy that leaves out the factory and the power plant.',
    corrected: 'Electric cars cut life-cycle emissions by 19% to 69% depending on the grid, ICCT finds',
    sources: [
      source(
        'ICCT · full report (PDF)',
        'https://theicct.org/wp-content/uploads/2021/12/Global-LCA-passenger-cars-jul2021_0.pdf',
      ),
    ],
  },
];
