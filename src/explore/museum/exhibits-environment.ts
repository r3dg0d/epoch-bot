import { source } from '../page.js';
import type { Exhibit } from './types.js';

export const ENVIRONMENT: readonly Exhibit[] = [
  {
    key: 'sunhouse',
    gallery: 'environment',
    title: 'The sun-heated house',
    artifact: {
      name: 'Dover Sun House',
      creator: 'Mária Telkes, Eleanor Raymond and Amelia Peabody',
      date: '1948 · Dover, Massachusetts',
      record: source(
        'Smithsonian Magazine · Mária Telkes, the Sun Queen',
        'https://www.smithsonianmag.com/innovation/sun-queen-whose-solar-heated-house-was-1948-sensation-180981813/',
      ),
    },
    vision:
      'Collectors on the south wall heated air that warmed bins of Glauber’s salt, which melted and stored the heat for cloudy days. Solar homes would end heating bills.',
    question: {
      prompt: 'How did the house store heat for cloudy days?',
      options: ['In salt that melted and later re-solidified', 'In large batteries'],
      answer: 0,
      explain: 'The salt absorbed heat as it melted and released it as it froze again.',
    },
    arrived: 'Solar energy did reach homes widely, as rooftop photovoltaic panels and solar water heaters.',
    different:
      'The salt separated after a few winters and the system failed. Solar homes today mostly make electricity and use heat pumps and batteries.',
    assumption:
      'That the storage material would stay stable over many cycles. Long-term reliability, not collecting sunlight, was the hard part.',
    outcome: [
      source(
        'U.S. DOE · solar achievements timeline',
        'https://www.energy.gov/cmei/systems/solar-achievements-timeline',
      ),
    ],
  },
  {
    key: 'toocheap',
    gallery: 'environment',
    title: 'Too cheap to meter',
    artifact: {
      name: 'Speech to the National Association of Science Writers',
      creator: 'Lewis Strauss, chair of the U.S. Atomic Energy Commission',
      date: 'September 1954',
      record: source(
        'U.S. NRC · “too cheap to meter” and its context',
        'https://www.nrc.gov/education-regulatory-research/history-101/too-cheap-to-meter-a-history-of-the-phrase',
      ),
    },
    vision:
      'Strauss told reporters that their children would enjoy electrical energy “too cheap to meter” in their homes.',
    question: {
      prompt: 'Did Strauss name nuclear fission as the source?',
      options: ['Yes, explicitly', 'No, he did not specify a source'],
      answer: 1,
      explain:
        'The speech did not name a technology. Historians suggest he may have had fusion in mind, but the line was read as a promise about fission.',
    },
    arrived: 'Nuclear power plants were built worldwide and supply a large share of low-carbon electricity.',
    different: 'Nuclear electricity was never free or unmetered; plants proved expensive to build.',
    assumption:
      'That the fuel’s tiny cost would dominate. Construction, safety systems and financing set the price.',
    outcome: [source('IAEA · nuclear power in the world', 'https://www.iaea.org/topics/nuclear-power')],
  },
  {
    key: 'sealab',
    gallery: 'environment',
    title: 'Living on the sea floor',
    artifact: {
      name: 'SEALAB I',
      creator: 'U.S. Navy',
      date: '1964',
      record: source(
        'Naval History and Heritage Command · aquanauts and Sealabs',
        'https://www.history.navy.mil/content/history/museums/nmusn/education/educational-resources/to-the-ends-of-the-earth/undersea-exploration/aquanauts-and-sealabs.html',
      ),
    },
    vision:
      'Divers lived for days in pressurised habitats on the sea floor, breathing helium mixtures. Futurists pictured undersea farms, mines and towns.',
    question: {
      prompt: 'Why did divers breathe a helium mixture?',
      options: ['To avoid problems breathing ordinary air at depth', 'To keep the habitat afloat'],
      answer: 0,
      explain: 'Under high pressure, nitrogen causes narcosis; helium avoids it.',
    },
    arrived: 'Saturation diving became a standard commercial technique for offshore oil and gas work.',
    different: 'No undersea towns appeared. The research habitat Aquarius remains one of the few in use.',
    assumption:
      'That living underwater would be worth its cost. Remote robots now do much of the work that divers did.',
    outcome: [source('NOAA · Aquarius Reef Base', 'https://floridakeys.noaa.gov/scisummaries/aquarius.html')],
  },
  {
    key: 'dome',
    art: 'dome',
    gallery: 'environment',
    title: 'A dome over Manhattan',
    artifact: {
      name: 'Dome over Manhattan proposal',
      creator: 'R. Buckminster Fuller and Shoji Sadao',
      date: '1960',
      record: source(
        'Stanford Libraries · R. Buckminster Fuller papers',
        'https://searchworks.stanford.edu/view/4085072',
      ),
    },
    vision:
      'A geodesic dome two miles wide would cover midtown Manhattan, keeping out snow and rain and cutting the energy needed to heat and cool the buildings beneath.',
    question: {
      prompt: 'What was the dome mainly meant to save?',
      options: ['Heating and cooling energy', 'Land for new buildings'],
      answer: 0,
      explain: 'Fuller argued the dome would pay for itself in energy and snow-removal savings.',
    },
    arrived:
      'Geodesic domes and enclosed climates did arrive, from radar domes to greenhouses such as the Eden Project.',
    different:
      'Cities cut energy use building by building with insulation, efficient windows and heat pumps instead.',
    assumption:
      'That one giant structure could manage a whole city’s climate. Individual buildings proved far easier to change.',
    outcome: [
      source('Eden Project · the biomes', 'https://www.edenproject.com/visit/things-to-do/rainforest-biome'),
    ],
  },
  {
    key: 'biosphere2',
    gallery: 'environment',
    title: 'A sealed world',
    artifact: {
      name: 'Biosphere 2',
      creator: 'Space Biospheres Ventures',
      date: '1991–1993 · Oracle, Arizona',
      record: source('University of Arizona · Biosphere 2 history', 'https://biosphere2.org/'),
    },
    vision:
      'Eight people sealed themselves inside a glass ecosystem of rainforest, ocean, desert and farm for two years to show humans could live in a closed world, as on Mars.',
    question: {
      prompt: 'What ran short inside the sealed building?',
      options: ['Oxygen', 'Fresh water'],
      answer: 0,
      explain: 'Oxygen fell enough that air had to be pumped in.',
    },
    arrived:
      'The crew completed the two years, and the facility became a major research site for climate and ecosystems.',
    different:
      'Oxygen dropped as soil microbes consumed it and the new concrete absorbed CO₂. Food was scarce. The closed world needed outside help.',
    assumption:
      'That a small ecosystem could be balanced by design. Hidden processes in soil and concrete upset it.',
    outcome: [source('University of Arizona · Biosphere 2 research', 'https://biosphere2.org/')],
  },
  {
    key: 'smithputnam',
    gallery: 'environment',
    title: 'The first megawatt turbine',
    artifact: {
      name: 'Smith–Putnam wind turbine',
      creator: 'Palmer Putnam and S. Morgan Smith Company',
      date: '1941 · Grandpa’s Knob, Vermont',
      record: source(
        'ASME · Smith–Putnam wind turbine landmark',
        'https://www.asme.org/about-asme/engineering-history/landmarks/99-smith-putnam-wind-turbine',
      ),
    },
    vision:
      'A 1.25-megawatt turbine with blades 53 metres across fed power into the Vermont grid, showing wind could supply utilities.',
    question: {
      prompt: 'What ended the turbine’s run in 1945?',
      options: ['A blade broke off', 'The wind faded'],
      answer: 0,
      explain: 'A blade failed from fatigue, and wartime materials shortages had delayed repairs.',
    },
    arrived: 'Utility-scale wind power arrived worldwide, with turbines many times larger.',
    different: 'It took decades, new materials and policy support. Oil and coal were cheaper after the war.',
    assumption:
      'That one prototype could prove the economics. Materials and fatigue needed decades of engineering.',
    outcome: [
      source('U.S. DOE · history of wind energy', 'https://www.energy.gov/eere/wind/history-us-wind-energy'),
    ],
  },
  {
    key: 'stormfury',
    gallery: 'environment',
    title: 'Taming hurricanes',
    artifact: {
      name: 'Project Stormfury',
      creator: 'U.S. Navy and U.S. Weather Bureau / NOAA',
      date: '1962–1983',
      record: source(
        'NOAA NWS Heritage · hurricane modification and Project Stormfury',
        'https://vlab.noaa.gov/web/nws-heritage/-/almost-science-fiction-hurricane-modification-and-project-stormfury',
      ),
    },
    vision:
      'Aircraft seeded hurricane clouds with silver iodide, hoping to weaken the eyewall and reduce wind speeds before storms reached land.',
    question: {
      prompt: 'How did the project hope to weaken hurricanes?',
      options: ['Seeding clouds with silver iodide', 'Cooling the ocean surface'],
      answer: 0,
      explain: 'The theory was that seeding would make the eyewall re-form farther out, lowering peak winds.',
    },
    arrived:
      'Hurricane science advanced: reconnaissance flights and better models greatly improved track forecasts.',
    different:
      'The project ended without proof of control. Hurricanes contain too little supercooled water for seeding to matter, and natural eyewall cycles mimic the hoped-for effect.',
    assumption: 'That a small human input could steer a vast storm. The physics did not support it.',
    outcome: [
      source(
        'NOAA AOML · 30 years since the Stormfury evaluation',
        'https://www.aoml.noaa.gov/hurricane_blog/30th-anniversary-of-project-stormfury-evaluation-article/',
      ),
    ],
  },
  {
    key: 'shuman',
    gallery: 'environment',
    title: 'Solar power for the desert',
    artifact: {
      name: 'Shuman solar irrigation plant',
      creator: 'Frank Shuman',
      date: '1913 · Maadi, Egypt',
      record: source(
        'Smithsonian Magazine · Frank Shuman’s solar engine',
        'https://www.smithsonianmag.com/history/frank-shuman-solar-engine-180969540/',
      ),
    },
    vision:
      'Long curved mirrors focused sunlight on pipes to raise steam and drive pumps for irrigation on the Nile. Shuman argued deserts could power the world.',
    question: {
      prompt: 'What did the plant use the sunlight to make?',
      options: ['Steam to drive pumps', 'Electricity from solar cells'],
      answer: 0,
      explain: 'It was a solar thermal engine; useful solar cells were still four decades away.',
    },
    arrived:
      'Large solar plants now operate in deserts, including concentrating solar plants that raise steam much as Shuman’s did.',
    different:
      'Most desert solar today uses photovoltaic panels, which became far cheaper than mirrors and steam.',
    assumption:
      'That cheap oil would not undercut it. The First World War and oil discoveries ended the project.',
    outcome: [
      source(
        'U.S. DOE · concentrating solar-thermal power',
        'https://www.energy.gov/cmei/systems/concentrating-solar-thermal-power',
      ),
    ],
  },
];
