import { source } from '../page.js';
import type { Tree } from './types.js';

const solarTimeline = source(
  'U.S. DOE · solar achievements timeline',
  'https://www.energy.gov/cmei/systems/solar-achievements-timeline',
);
const nobelLiIon = source(
  'Nobel Prize in Chemistry 2019 · popular information',
  'https://www.nobelprize.org/prizes/chemistry/2019/popular-information/',
);
const nobelLed = source(
  'Nobel Prize in Physics 2014 · popular information',
  'https://www.nobelprize.org/prizes/physics/2014/popular-information/',
);
const iea = (label: string, url: string) => source(`IEA · ${label}`, url);

export const ENERGY_TREES: readonly Tree[] = [
  {
    key: 'solar-panels',
    name: 'Solar panels',
    collection: 'energy',
    question: 'How did a laboratory curiosity become some of the cheapest electricity ever built?',
    summary:
      'Light-to-electricity physics met semiconductor manufacturing. Spacecraft gave an expensive device its first real job, and mass production did the rest.',
    trunk: ['effect', 'junction', 'orbit', 'ground', 'scale'],
    nodes: {
      effect: {
        date: '1839',
        title: 'Light makes a voltage',
        account:
          'Edmond Becquerel saw an electrical response when light struck electrodes in a conducting solution.',
        inherited: 'Early nineteenth-century electrochemistry and the new ability to measure small currents.',
        enabled: 'Proof that light could produce electricity directly, with no heat engine in between.',
        links: [solarTimeline],
        edges: [
          { to: 'selenium', kind: 'dependency', label: 'First solid cells' },
          { to: 'junction', kind: 'influence', label: 'Same effect, new material' },
        ],
      },
      selenium: {
        date: '1876–1883',
        title: 'Selenium cells',
        account:
          'William Adams and Richard Day showed illuminated selenium produced current. Charles Fritts built thin selenium cells that converted under 1% of light to power.',
        inherited: 'Becquerel’s effect and selenium’s known sensitivity to light.',
        enabled:
          'Light meters and photo sensors, but never practical power. Silicon replaced it for electricity.',
        links: [solarTimeline],
        edges: [
          { to: 'effect', kind: 'dependency', label: 'Back to the effect' },
          { to: 'junction', kind: 'parallel', label: 'Silicon overtakes it' },
        ],
        branch: 'false start',
      },
      junction: {
        date: '1954',
        title: 'A practical silicon cell',
        account:
          'Daryl Chapin, Calvin Fuller and Gerald Pearson at Bell Labs built a silicon p–n junction cell converting about 6% of sunlight to electricity.',
        inherited: 'Bell Labs’ work on purifying and doping silicon for transistors.',
        enabled: 'A cell efficient enough to power real equipment, if cost was no object.',
        links: [
          source('Chapin, Fuller & Pearson · J. Appl. Phys. (1954)', 'https://doi.org/10.1063/1.1721711'),
          solarTimeline,
        ],
        edges: [
          { to: 'microprocessors_transistor', kind: 'dependency', label: 'Borrowed from transistors' },
          { to: 'orbit', kind: 'dependency', label: 'First job: orbit' },
          { to: 'selenium', kind: 'parallel', label: 'What it replaced' },
        ],
      },
      orbit: {
        date: '1958',
        title: 'A first job in orbit',
        account:
          'Vanguard 1 became the first satellite powered by solar cells. Its small array ran a radio transmitter for years.',
        inherited: 'The Bell silicon cell, at a price only a space programme would pay.',
        enabled: 'Steady demand and funding that improved cells for decades of satellites.',
        links: [
          source(
            'NASA · Vanguard 1',
            'https://nssdc.gsfc.nasa.gov/nmc/spacecraft/display.action?id=1958-002B',
          ),
          solarTimeline,
        ],
        edges: [
          { to: 'junction', kind: 'dependency', label: 'Ran on Bell’s cell' },
          { to: 'ground', kind: 'dependency', label: 'Down to Earth' },
        ],
      },
      ground: {
        date: '1970s',
        title: 'Coming down to Earth',
        account:
          'After the 1973 oil crisis, governments funded terrestrial photovoltaics. Early markets were remote sites: buoys, telecom repeaters and off-grid homes.',
        inherited: 'Space-proven cells and a new political push for energy independence.',
        enabled: 'Factories, standards and the first grid-connected systems.',
        links: [solarTimeline],
        edges: [
          { to: 'orbit', kind: 'dependency', label: 'Space-proven cells' },
          { to: 'cdte', kind: 'parallel', label: 'A thin-film rival' },
          { to: 'scale', kind: 'dependency', label: 'Then: scale' },
        ],
      },
      cdte: {
        date: '1990s–2000s',
        title: 'Thin-film cadmium telluride',
        account:
          'Instead of slicing silicon wafers, manufacturers deposited micron-thin semiconductor layers on glass. Cadmium telluride became the leading thin-film technology.',
        inherited: 'Decades of materials research on compound semiconductors.',
        enabled: 'A low-cost alternative that competes with silicon in large solar farms.',
        links: [
          source(
            'U.S. DOE · cadmium telluride solar cells',
            'https://www.energy.gov/cmei/systems/cadmium-telluride',
          ),
        ],
        edges: [
          { to: 'ground', kind: 'parallel', label: 'Rival to silicon' },
          { to: 'scale', kind: 'parallel', label: 'Competes at scale' },
        ],
        branch: 'parallel',
      },
      scale: {
        date: '2010–2023',
        title: 'The price collapses',
        account:
          'Mass production, larger factories and better cells cut the global average cost of electricity from new utility-scale solar by about 90% between 2010 and 2023.',
        inherited: 'Decades of cell research plus manufacturing at enormous scale.',
        enabled: 'Solar became the largest source of new generating capacity in many countries.',
        links: [
          source(
            'IRENA · Renewable power generation costs in 2023',
            'https://www.irena.org/Publications/2024/Sep/Renewable-Power-Generation-Costs-in-2023',
          ),
        ],
        edges: [
          { to: 'ground', kind: 'dependency', label: 'Built on early markets' },
          { to: 'li-ion_scale', kind: 'parallel', label: 'Batteries fell too' },
        ],
      },
    },
  },
  {
    key: 'li-ion',
    name: 'Lithium-ion batteries',
    collection: 'energy',
    question: 'How did a lightweight rechargeable cell move from phones to cars and grids?',
    summary:
      'Three chemists solved three different problems: a cathode that takes in lithium, a higher-voltage cathode, and a safe anode. Consumer electronics paid for the scale-up.',
    trunk: ['intercalation', 'cobalt', 'carbon', 'sony', 'scale'],
    nodes: {
      intercalation: {
        date: '1970s',
        title: 'Lithium slides into layers',
        account:
          'M. Stanley Whittingham built a rechargeable battery with a titanium disulfide cathode that stored lithium ions between its layers, paired with a lithium-metal anode.',
        inherited: 'Research into layered materials and the 1970s oil-crisis push for new energy storage.',
        enabled: 'The basic idea of ions shuttling into and out of host materials.',
        links: [nobelLiIon],
        edges: [
          { to: 'metal', kind: 'dependency', label: 'Lithium-metal problem' },
          { to: 'cobalt', kind: 'dependency', label: 'A better cathode' },
        ],
      },
      metal: {
        date: '1980s',
        title: 'The lithium-metal dead end',
        account:
          'Lithium-metal anodes grew needle-like dendrites as they cycled, which could short the cell and cause fires.',
        inherited: 'Whittingham’s high-energy but reactive anode.',
        enabled: 'A clear demand for an anode that held lithium safely, solved later with carbon.',
        links: [nobelLiIon],
        edges: [
          { to: 'intercalation', kind: 'dependency', label: 'Where it came from' },
          { to: 'carbon', kind: 'influence', label: 'The fix: carbon' },
        ],
        branch: 'false start',
      },
      cobalt: {
        date: '1980',
        title: 'A four-volt cathode',
        account:
          'John Goodenough’s group showed lithium cobalt oxide could release lithium at about 4 volts, roughly double earlier cathodes.',
        inherited: 'Whittingham’s intercalation concept and a search for oxide hosts.',
        enabled: 'Enough voltage, and therefore energy, for portable electronics.',
        links: [
          source(
            'Mizushima et al. · Materials Research Bulletin (1980)',
            'https://doi.org/10.1016/0025-5408%2880%2990012-4',
          ),
          nobelLiIon,
        ],
        edges: [
          { to: 'intercalation', kind: 'dependency', label: 'Built on layers' },
          { to: 'carbon', kind: 'dependency', label: 'Paired with carbon' },
          { to: 'lfp', kind: 'parallel', label: 'A cobalt-free cousin' },
        ],
      },
      carbon: {
        date: '1985',
        title: 'A safe carbon anode',
        account:
          'Akira Yoshino built a cell with Goodenough’s cathode and a petroleum-coke carbon anode that held lithium ions, with no lithium metal.',
        inherited: 'Goodenough’s cathode and research on carbon materials.',
        enabled: 'The first commercially viable lithium-ion design.',
        links: [nobelLiIon],
        edges: [
          { to: 'cobalt', kind: 'dependency', label: 'Uses the cathode' },
          { to: 'metal', kind: 'influence', label: 'Avoids metal’s risk' },
          { to: 'sony', kind: 'dependency', label: 'To market' },
        ],
      },
      sony: {
        date: '1991',
        title: 'Into the camcorder',
        account: 'Sony began selling lithium-ion cells for consumer electronics, starting with camcorders.',
        inherited: 'Yoshino’s design and the electronics industry’s hunger for light batteries.',
        enabled: 'Laptops and phones, and the factories that drove costs down for decades.',
        links: [nobelLiIon],
        edges: [
          { to: 'carbon', kind: 'dependency', label: 'Commercialised design' },
          { to: 'scale', kind: 'dependency', label: 'On to cars' },
        ],
      },
      lfp: {
        date: '1997',
        title: 'Iron phosphate',
        account:
          'Goodenough’s group introduced lithium iron phosphate: lower voltage than cobalt oxide but cheaper, more stable and free of cobalt.',
        inherited: 'The intercalation approach applied to a different crystal structure.',
        enabled: 'Long-lasting, safer cells now common in buses, many EVs and grid storage.',
        links: [source('Padhi et al. · J. Electrochem. Soc. (1997)', 'https://doi.org/10.1149/1.1837571')],
        edges: [
          { to: 'cobalt', kind: 'parallel', label: 'Rival cathode' },
          { to: 'scale', kind: 'dependency', label: 'Grid and EV use' },
        ],
        branch: 'parallel',
      },
      scale: {
        date: '2010s–2020s',
        title: 'Cars and grids',
        account:
          'Electric-vehicle demand drove gigafactories. Battery pack prices fell steeply over the decade, and stationary batteries began storing solar power for the evening.',
        inherited: 'Thirty years of electronics manufacturing and improved chemistries.',
        enabled: 'Mass-market EVs and grid batteries that shift power by hours.',
        links: [
          iea(
            'Global EV Outlook 2024 · batteries',
            'https://www.iea.org/reports/global-ev-outlook-2024/trends-in-electric-vehicle-batteries',
          ),
        ],
        edges: [
          { to: 'sony', kind: 'dependency', label: 'Electronics scale-up' },
          { to: 'lfp', kind: 'dependency', label: 'Cheaper chemistry' },
          { to: 'solar-panels_scale', kind: 'parallel', label: 'Solar fell too' },
        ],
      },
    },
  },
  {
    key: 'heat-pumps',
    name: 'Heat pumps',
    collection: 'energy',
    question: 'How did running a refrigerator backwards become a way to heat homes efficiently?',
    summary:
      'Thermodynamics said moving heat could beat making it. Refrigeration supplied the machinery. Variable-speed compressors and better refrigerants made it work in cold climates.',
    trunk: ['kelvin', 'compression', 'zurich', 'inverter', 'cold'],
    nodes: {
      kelvin: {
        date: '1852',
        title: 'A heat multiplier on paper',
        account:
          'William Thomson (Lord Kelvin) described a machine that could warm a building using less work than the heat it delivered, by pumping heat from outside air.',
        inherited: 'Carnot’s and Joule’s work on heat engines and energy.',
        enabled: 'The principle that moving heat can be more efficient than burning fuel for it.',
        links: [
          source(
            'International Institute of Refrigeration · reappraisal of Kelvin’s original heat pump',
            'https://iifiir.org/en/fridoc/lessons-learned-from-a-reappraisal-of-the-original-heatpump-32384',
          ),
        ],
        edges: [{ to: 'compression', kind: 'influence', label: 'Theory to machine' }],
      },
      compression: {
        date: '1870s–1900s',
        title: 'Vapour-compression machines',
        account:
          'Commercial refrigeration machines compressed and expanded a working fluid to pump heat out of cold stores and breweries.',
        inherited: 'Thermodynamics and industrial compressor engineering.',
        enabled: 'The hardware a heat pump needs. Turned around, the hot side heats a building.',
        links: [
          source(
            'Science Museum Group · Perkins’ refrigeration machine',
            'https://collection.sciencemuseumgroup.org.uk/search?q=perkins%20refrigeration',
          ),
        ],
        edges: [
          { to: 'refrigeration_vapour', kind: 'dependency', label: 'From refrigeration' },
          { to: 'zurich', kind: 'dependency', label: 'Used for heating' },
        ],
      },
      zurich: {
        date: '1938',
        title: 'A city hall heated by a river',
        account:
          'Zurich’s city hall installed a heat pump drawing heat from the Limmat river, one of the first large buildings heated this way.',
        inherited: 'Refrigeration compressors and Switzerland’s scarce coal and plentiful hydropower.',
        enabled: 'A working demonstration that heat pumps could heat whole buildings.',
        links: [
          source('IEA · The Future of Heat Pumps', 'https://www.iea.org/reports/the-future-of-heat-pumps'),
        ],
        edges: [
          { to: 'compression', kind: 'dependency', label: 'Same machine' },
          { to: 'ground', kind: 'parallel', label: 'Heat from the ground' },
          { to: 'inverter', kind: 'dependency', label: 'Make it efficient' },
        ],
      },
      ground: {
        date: '1940s–1970s',
        title: 'Ground-source systems',
        account:
          'Engineers buried pipes to draw heat from the ground, which stays at a steadier temperature than winter air.',
        inherited: 'Heat-pump machinery plus well-drilling and pipe know-how.',
        enabled: 'High efficiency in cold climates, at the cost of digging.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (heat pumps)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'zurich', kind: 'parallel', label: 'River vs ground' },
          { to: 'cold', kind: 'parallel', label: 'Another cold answer' },
        ],
        branch: 'parallel',
      },
      inverter: {
        date: '1980s',
        title: 'Variable-speed compressors',
        account:
          'Inverter drives let compressors run at variable speed instead of switching fully on and off, matching output to demand.',
        inherited: 'Power electronics developed for motors and industry.',
        enabled: 'Higher seasonal efficiency and quieter, steadier heating.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (heat pumps)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'zurich', kind: 'dependency', label: 'Same cycle, smarter' },
          { to: 'cold', kind: 'dependency', label: 'Push into the cold' },
        ],
      },
      cold: {
        date: '2010s–2020s',
        title: 'Cold-climate heat pumps',
        account:
          'Improved compressors, refrigerants and controls let air-source heat pumps keep heating efficiently well below freezing.',
        inherited: 'Variable-speed drives and decades of refrigerant research.',
        enabled: 'Heat pumps as a mainstream replacement for gas and oil boilers.',
        links: [
          source(
            'U.S. DOE · cold climate heat pump challenge',
            'https://www.energy.gov/cmei/buildings/residential-cold-climate-heat-pump-challenge',
          ),
          iea('The Future of Heat Pumps', 'https://www.iea.org/reports/the-future-of-heat-pumps'),
        ],
        edges: [
          { to: 'inverter', kind: 'dependency', label: 'Built on inverters' },
          { to: 'ground', kind: 'parallel', label: 'Or dig instead' },
          { to: 'insulation_codes', kind: 'influence', label: 'Works best insulated' },
          { to: 'refrigerants', kind: 'dependency', label: 'Which fluid inside?' },
        ],
      },
      refrigerants: {
        date: '1987 onward',
        title: 'Changing the working fluid',
        account:
          'The Montreal Protocol phased out ozone-depleting refrigerants. Its 2016 Kigali Amendment began phasing down HFCs with high warming potential.',
        inherited: 'Refrigerant chemistry from the refrigeration industry, including CFCs.',
        enabled: 'Today’s shift to lower-impact fluids such as propane and CO₂ in heat pumps.',
        links: [
          source(
            'UNEP Ozone Secretariat · the Montreal Protocol',
            'https://ozone.unep.org/treaties/montreal-protocol',
          ),
        ],
        edges: [
          { to: 'cold', kind: 'influence', label: 'Shapes new designs' },
          { to: 'refrigeration_cfc', kind: 'dependency', label: 'The CFC story' },
        ],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'leds',
    name: 'LED lighting',
    collection: 'energy',
    question: 'Why did white LED light have to wait for a blue diode?',
    summary:
      'Red and green LEDs came early. White light needed an efficient blue LED, which took decades of materials work on gallium nitride.',
    trunk: ['round', 'red', 'gan', 'blue', 'white'],
    nodes: {
      round: {
        date: '1907',
        title: 'A glowing crystal',
        account: 'Henry Round reported that silicon carbide gave off light when a current passed through it.',
        inherited: 'Early radio detectors made from crystals.',
        enabled: 'The first record of electroluminescence in a solid, though it went largely unnoticed.',
        links: [
          source(
            'Nobel Prize 2014 · scientific background on LEDs',
            'https://www.nobelprize.org/uploads/2018/06/advanced-physicsprize2014.pdf',
          ),
        ],
        edges: [{ to: 'red', kind: 'influence', label: 'Rediscovered later' }],
      },
      red: {
        date: '1962',
        title: 'The visible red LED',
        account:
          'Nick Holonyak Jr. at General Electric built a gallium arsenide phosphide diode that emitted visible red light.',
        inherited: 'Semiconductor junction research and III–V compound crystals.',
        enabled: 'Indicator lights and calculator displays, but not lighting.',
        links: [
          source(
            'University of Illinois · Holonyak and the LED',
            'https://ece.illinois.edu/about/history/hall-of-fame/leds',
          ),
        ],
        edges: [
          { to: 'round', kind: 'influence', label: 'Earlier glow' },
          { to: 'gan', kind: 'influence', label: 'The missing colour' },
        ],
      },
      gan: {
        date: '1986–1989',
        title: 'Growing good gallium nitride',
        account:
          'Isamu Akasaki and Hiroshi Amano grew high-quality gallium nitride on a buffer layer and achieved p-type doping.',
        inherited: 'Decades of failed attempts with a material many had abandoned.',
        enabled: 'Blue-emitting junctions became possible.',
        links: [nobelLed],
        edges: [
          { to: 'red', kind: 'influence', label: 'Red came first' },
          { to: 'blue', kind: 'dependency', label: 'Efficient blue' },
          { to: 'znse', kind: 'parallel', label: 'The rival material' },
        ],
      },
      znse: {
        date: '1980s–1990s',
        title: 'The zinc selenide race',
        account: 'Many labs bet on zinc selenide for blue light. Devices worked but degraded quickly.',
        inherited: 'The same search for a blue emitter.',
        enabled: 'Little in lighting. Gallium nitride won on lifetime.',
        links: [nobelLed],
        edges: [{ to: 'gan', kind: 'parallel', label: 'Lost to GaN' }],
        branch: 'false start',
      },
      blue: {
        date: '1993',
        title: 'A bright blue LED',
        account:
          'Shuji Nakamura at Nichia developed bright, efficient blue LEDs using indium gallium nitride.',
        inherited: 'Akasaki and Amano’s crystal growth and doping advances, plus his own growth methods.',
        enabled: 'Full-colour displays and a route to white light.',
        links: [nobelLed],
        edges: [
          { to: 'gan', kind: 'dependency', label: 'Built on GaN' },
          { to: 'white', kind: 'dependency', label: 'Add a phosphor' },
        ],
      },
      white: {
        date: 'Late 1990s onward',
        title: 'White light for lighting',
        account:
          'A blue LED coated with a yellow phosphor gives white light. Efficiency rose until LEDs replaced most lamp types.',
        inherited: 'The blue LED and phosphors from fluorescent lighting.',
        enabled: 'Lighting that uses a fraction of an incandescent bulb’s electricity.',
        links: [
          nobelLed,
          source(
            'U.S. DOE · Energy Saver guide (lighting)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'blue', kind: 'dependency', label: 'Needs blue' },
          { to: 'phosphor', kind: 'dependency', label: 'Phosphor heritage' },
        ],
      },
      phosphor: {
        date: '1930s',
        title: 'Fluorescent phosphors',
        account: 'Fluorescent lamps used phosphor coatings to turn ultraviolet light into visible light.',
        inherited: 'Gas-discharge lamps and luminescent materials research.',
        enabled: 'The colour-conversion trick later used to make white LEDs.',
        links: [
          source(
            'Smithsonian · fluorescent lamp history',
            'https://americanhistory.si.edu/lighting/20thcent/invent20.htm',
          ),
        ],
        edges: [{ to: 'white', kind: 'dependency', label: 'Reused in white LEDs' }],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'low-e-glass',
    name: 'Low-emissivity glass',
    collection: 'energy',
    question: 'How did windows learn to let light in while keeping heat where you want it?',
    summary:
      'Coatings thinner than a wavelength reflect long-wave heat while passing visible light. Pair them with double glazing and gas fills and a window insulates far better.',
    trunk: ['float', 'double', 'coating', 'sputter', 'spectral'],
    nodes: {
      float: {
        date: '1950s',
        title: 'Float glass',
        account:
          'Pilkington developed float glass: molten glass poured onto molten tin to form flat, uniform sheets.',
        inherited: 'Centuries of plate-glass grinding and polishing.',
        enabled: 'Cheap, optically flat glass that coatings could be applied to evenly.',
        links: [
          source(
            'Pilkington · the float process',
            'https://www.pilkington.com/en/global/about/education/the-float-process',
          ),
        ],
        edges: [{ to: 'double', kind: 'dependency', label: 'Flat glass to pair' }],
      },
      double: {
        date: 'Mid-20th century',
        title: 'Sealed double glazing',
        account: 'Two panes sealed around a gap of still air or gas cut heat conduction through windows.',
        inherited: 'Flat glass and sealants.',
        enabled: 'Better insulation, though radiation still carried heat across the gap.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (windows)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'float', kind: 'dependency', label: 'Needs flat glass' },
          { to: 'coating', kind: 'dependency', label: 'Block radiation' },
        ],
      },
      coating: {
        date: '1970s',
        title: 'Low-e coatings',
        account:
          'After the oil crises, researchers developed thin coatings that reflect infrared heat radiation while transmitting most visible light.',
        inherited: 'Thin-film optics and the physics of emissivity.',
        enabled: 'Windows that lose much less heat by radiation.',
        links: [source('Berkeley Lab · windows and daylighting history', 'https://windows.lbl.gov/')],
        edges: [
          { to: 'double', kind: 'dependency', label: 'Inside the gap' },
          { to: 'pyrolytic', kind: 'parallel', label: 'A hard-coat route' },
          { to: 'sputter', kind: 'dependency', label: 'Make it cheap' },
        ],
      },
      pyrolytic: {
        date: '1980s',
        title: 'Hard coats on the float line',
        account:
          'Pyrolytic coatings are applied to hot glass as it is made, giving a durable but less selective layer.',
        inherited: 'The float process and tin-oxide chemistry.',
        enabled: 'Durable low-e glass that can be handled like ordinary glass.',
        links: [
          source('Efficient Windows Collaborative · low-e coatings', 'https://www.efficientwindows.org/'),
        ],
        edges: [{ to: 'coating', kind: 'parallel', label: 'Rival process' }],
        branch: 'parallel',
      },
      triple: {
        date: '1990s onward',
        title: 'Triple panes and gas fills',
        account:
          'Adding a third pane and filling gaps with argon or krypton cuts conduction further, at the cost of weight.',
        inherited: 'Sealed double glazing and low-e coatings.',
        enabled: 'Very low heat loss windows used in passive-house designs.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (windows)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'double', kind: 'dependency', label: 'One more pane' },
          { to: 'spectral', kind: 'parallel', label: 'Coatings vs panes' },
        ],
        branch: 'side branch',
      },
      sputter: {
        date: '1980s',
        title: 'Sputtered silver layers',
        account:
          'Magnetron sputtering deposits nanometre-thin silver and oxide layers on large glass sheets.',
        inherited: 'Vacuum coating methods from electronics and optics.',
        enabled: 'Highly selective coatings at building scale.',
        links: [
          source('Efficient Windows Collaborative · low-e coatings', 'https://www.efficientwindows.org/'),
        ],
        edges: [
          { to: 'coating', kind: 'dependency', label: 'Same idea, mass-made' },
          { to: 'spectral', kind: 'dependency', label: 'Tune the spectrum' },
        ],
      },
      spectral: {
        date: '1990s onward',
        title: 'Spectrally selective windows',
        account:
          'Multi-layer coatings tuned for climate either keep heat in or keep solar heat out, while passing daylight.',
        inherited: 'Sputtered layers and better models of window performance.',
        enabled: 'Window ratings and codes that factor in coatings and climate.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (windows)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'sputter', kind: 'dependency', label: 'Multi-layer coatings' },
          { to: 'insulation_codes', kind: 'influence', label: 'Part of building codes' },
        ],
      },
    },
  },
];
