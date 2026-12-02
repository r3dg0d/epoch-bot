import { source } from '../page.js';
import type { Tree } from './types.js';

const gpsHistory = source(
  'NASA · GPS history',
  'https://www.nasa.gov/general/global-positioning-system-history/',
);
const gpsGov = (label: string, path: string) => source(`GPS.gov · ${label}`, `https://www.gps.gov/${path}`);

export const TRANSPORT_TREES: readonly Tree[] = [
  {
    key: 'gps',
    name: 'GPS',
    collection: 'transport',
    question: 'How did atomic clocks in orbit turn into a blue dot on every phone?',
    summary:
      'Tracking Sputnik taught engineers to find a position from radio. Atomic clocks and a purpose-built constellation turned that into continuous positioning, and a policy change opened it to everyone.',
    trunk: ['doppler', 'clocks', 'constellation', 'geometry', 'civil'],
    nodes: {
      doppler: {
        date: '1957–1964',
        title: 'Navigation by Doppler shift',
        account:
          'Researchers tracked Sputnik from the changing pitch of its radio signal. The Navy’s Transit system reversed the problem: known satellite orbits located a receiver.',
        inherited: 'Radio engineering and orbital mechanics from the first satellites.',
        enabled: 'Proof that satellites could navigate ships, though fixes came only every hour or so.',
        links: [gpsHistory],
        edges: [
          { to: 'constellation', kind: 'influence', label: 'Lessons for GPS' },
          { to: 'clocks', kind: 'parallel', label: 'Timing, not pitch' },
        ],
      },
      clocks: {
        date: '1960s–1970s',
        title: 'Accurate clocks in orbit',
        account:
          'Ranging by signal travel time needs extraordinarily stable clocks. Atomic clocks were adapted for space, and relativistic effects had to be corrected.',
        inherited: 'Ground-based atomic clocks and decades of time-standard research.',
        enabled: 'Time-stamped signals: a one-microsecond error would mean about 300 metres of range error.',
        links: [
          gpsGov('GPS and telling time', 'gps-and-telling-time'),
          source(
            'NIST · GPS, relativity and navigation',
            'https://www.nist.gov/publications/global-positioning-system-relativity-and-extraterrestrial-navigation',
          ),
        ],
        edges: [
          { to: 'atomic-clocks_cesium', kind: 'dependency', label: 'Needs atomic clocks' },
          { to: 'constellation', kind: 'dependency', label: 'Put them in orbit' },
        ],
      },
      constellation: {
        date: '1978–1995',
        title: 'Building the constellation',
        account:
          'The first NAVSTAR GPS satellite launched in 1978. With a full constellation in several orbital planes, GPS reached full operational capability in 1995.',
        inherited: 'Transit’s experience, atomic clocks and military funding.',
        enabled: 'Four or more satellites in view almost anywhere, at any time.',
        links: [gpsHistory, gpsGov('space segment', 'space-segment')],
        edges: [
          { to: 'clocks', kind: 'dependency', label: 'Carries the clocks' },
          { to: 'geometry', kind: 'dependency', label: 'Solve the fix' },
          { to: 'gnss', kind: 'parallel', label: 'Other constellations' },
        ],
      },
      geometry: {
        date: 'Receiver design',
        title: 'Solving for position and time',
        account:
          'A receiver measures ranges to at least four satellites and solves for three coordinates plus its own clock error.',
        inherited: 'Accurate clocks, known orbits and cheap computing.',
        enabled: 'Inexpensive receivers that need no atomic clock of their own.',
        links: [gpsGov('trilateration', 'trilateration'), gpsGov('accuracy', 'gps-accuracy')],
        edges: [
          { to: 'constellation', kind: 'dependency', label: 'Needs 4 in view' },
          { to: 'microprocessors_i4004', kind: 'dependency', label: 'Cheap computing' },
          { to: 'civil', kind: 'dependency', label: 'Open to all' },
        ],
      },
      civil: {
        date: '2000',
        title: 'Full accuracy for everyone',
        account:
          'On May 1, 2000, the U.S. switched off Selective Availability, the deliberate degradation of the civilian signal. Accuracy for ordinary receivers improved roughly tenfold.',
        inherited: 'A mature system and growing civilian dependence on it.',
        enabled: 'Turn-by-turn navigation, precision agriculture and location on every phone.',
        links: [gpsGov('Selective Availability', 'selective-availability')],
        edges: [
          { to: 'geometry', kind: 'dependency', label: 'Same receivers' },
          { to: 'gnss', kind: 'parallel', label: 'Multi-system phones' },
        ],
      },
      gnss: {
        date: '1982 onward',
        title: 'Other constellations',
        account:
          'Russia’s GLONASS, Europe’s Galileo and China’s BeiDou were built as independent systems. Modern receivers combine them.',
        inherited: 'The same principles of clocks, orbits and ranging.',
        enabled: 'More satellites in view, better fixes in cities and resilience if one system fails.',
        links: [
          source(
            'ESA · what is Galileo?',
            'https://www.esa.int/Applications/Satellite_navigation/Galileo/What_is_Galileo',
          ),
        ],
        edges: [
          { to: 'constellation', kind: 'parallel', label: 'Built independently' },
          { to: 'civil', kind: 'parallel', label: 'Combined in phones' },
        ],
        branch: 'parallel',
      },
      timing: {
        date: '1990s onward',
        title: 'GPS as a clock',
        account:
          'Beyond position, GPS distributes precise time used by telecom networks, power grids and financial systems.',
        inherited: 'The atomic clocks every satellite already carries.',
        enabled: 'Synchronised networks, and a dependence that makes GPS outages costly.',
        links: [gpsGov('timing applications', 'gps-and-telling-time')],
        edges: [
          { to: 'clocks', kind: 'dependency', label: 'Same clocks' },
          { to: 'atomic-clocks_optical', kind: 'influence', label: 'Future clocks' },
        ],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'electric-rail',
    name: 'Electric rail',
    collection: 'transport',
    question: 'How did electric motors take over the world’s fastest and busiest railways?',
    summary:
      'Electric traction began as a fairground demo and city streetcars. Underground lines needed it to avoid smoke. High-voltage AC made long-distance electrification affordable.',
    trunk: ['berlin', 'richmond', 'tube', 'ac', 'shinkansen'],
    nodes: {
      berlin: {
        date: '1879',
        title: 'A train at a trade fair',
        account:
          'Werner von Siemens ran a small electric locomotive pulling passengers around a loop at the Berlin trade exhibition.',
        inherited: 'The dynamo, which made practical electric power possible.',
        enabled: 'Proof that a train could take power from a rail while moving.',
        links: [
          source(
            'Siemens · company history 1865–1896 (PDF)',
            'https://assets.new.siemens.com/siemens/assets/api/uuid:9df15ce1-ab4b-434d-bd4f-91de6a1739a5/background-1865-1896-e.pdf',
          ),
        ],
        edges: [
          { to: 'richmond', kind: 'influence', label: 'To city streets' },
          { to: 'atmospheric', kind: 'parallel', label: 'An earlier rival idea' },
        ],
      },
      atmospheric: {
        date: '1847–1848',
        title: 'The atmospheric railway',
        account:
          'Brunel’s South Devon Railway pushed trains with air pressure through a slotted pipe. Leather seals failed and the system closed within a year.',
        inherited: 'Stationary steam pumps and a wish to remove locomotives from trains.',
        enabled: 'A lesson that stationary power needed a reliable way to reach the train.',
        links: [
          source(
            'Science Museum Group · atmospheric railway pipe',
            'https://collection.sciencemuseumgroup.org.uk/search?q=atmospheric%20railway',
          ),
        ],
        edges: [{ to: 'berlin', kind: 'parallel', label: 'Electricity solved it' }],
        branch: 'false start',
      },
      richmond: {
        date: '1888',
        title: 'Streetcars at scale',
        account:
          'Frank Sprague electrified the Richmond, Virginia, streetcar system with dozens of cars drawing current from overhead wires.',
        inherited: 'Siemens’ demonstration and better motors and trolley poles.',
        enabled: 'A model copied by cities worldwide within a few years.',
        links: [
          source(
            'IEEE ETHW · Richmond Union Passenger Railway milestone',
            'https://ethw.org/Milestones:Richmond_Union_Passenger_Railway,_1888',
          ),
        ],
        edges: [
          { to: 'berlin', kind: 'influence', label: 'After the demo' },
          { to: 'tube', kind: 'dependency', label: 'Go underground' },
        ],
      },
      tube: {
        date: '1890',
        title: 'The first electric tube',
        account:
          'London’s City and South London Railway opened as the first deep-level underground line worked by electric locomotives.',
        inherited: 'Electric traction and tunnelling shields.',
        enabled: 'Deep metros without smoke, the template for subways everywhere.',
        links: [source('London Transport Museum · collections', 'https://www.ltmuseum.co.uk/collections')],
        edges: [
          { to: 'richmond', kind: 'dependency', label: 'Same traction' },
          { to: 'ac', kind: 'dependency', label: 'Longer distances' },
        ],
      },
      ac: {
        date: '1950s',
        title: 'High-voltage AC at mains frequency',
        account:
          'French railways showed that 25 kV at the standard 50 Hz grid frequency could power main lines, with fewer substations than low-voltage DC.',
        inherited: 'AC power transmission and rectifier technology.',
        enabled: 'Affordable electrification of long main lines, now standard worldwide.',
        links: [source('IEA · The Future of Rail', 'https://www.iea.org/reports/the-future-of-rail')],
        edges: [
          { to: 'tube', kind: 'dependency', label: 'After DC lines' },
          { to: 'shinkansen', kind: 'dependency', label: 'Powers high speed' },
          { to: 'battery', kind: 'parallel', label: 'Or carry the power' },
        ],
      },
      battery: {
        date: '2010s onward',
        title: 'Battery trains',
        account: 'Battery-electric multiple units charge under wires and run on unelectrified branch lines.',
        inherited: 'Lithium-ion cells and existing electric train designs.',
        enabled: 'Electric service without wiring every kilometre.',
        links: [
          source('IEA · rail and the future of transport', 'https://www.iea.org/reports/the-future-of-rail'),
        ],
        edges: [
          { to: 'ac', kind: 'parallel', label: 'Fewer wires' },
          { to: 'li-ion_scale', kind: 'dependency', label: 'Needs cheap batteries' },
        ],
        branch: 'parallel',
      },
      shinkansen: {
        date: '1964',
        title: 'The bullet train',
        account:
          'Japan’s Tokaido Shinkansen opened between Tokyo and Osaka, running at up to 210 km/h on dedicated track.',
        inherited: 'AC electrification, distributed motors along the train and new track standards.',
        enabled: 'Modern high-speed rail, followed by France’s TGV and many others.',
        links: [
          source('JR Central · about the Shinkansen', 'https://global.jr-central.co.jp/en/company/about/'),
        ],
        edges: [{ to: 'ac', kind: 'dependency', label: 'AC power' }],
      },
    },
  },
  {
    key: 'containers',
    name: 'Container shipping',
    collection: 'transport',
    question: 'How did a standard steel box make world trade cheap?',
    summary:
      'Loading cargo piece by piece was slow and costly. A box that moved unopened between ship, truck and train cut handling, but only once everyone agreed on sizes and fittings.',
    trunk: ['breakbulk', 'idealx', 'cranes', 'iso', 'megaships'],
    nodes: {
      breakbulk: {
        date: 'Before 1956',
        title: 'Break-bulk cargo',
        account:
          'Ships were loaded sack by sack and crate by crate. Ships could spend days in port, and theft and damage were common.',
        inherited: 'Centuries of dockside labour.',
        enabled: 'The problem containers solved: handling, not sailing, dominated cost.',
        links: [
          source(
            'U.S. MARAD · history of containerization',
            'https://www.maritime.dot.gov/outreach/history/maritime-administration-history-program',
          ),
        ],
        edges: [{ to: 'idealx', kind: 'influence', label: 'The bottleneck' }],
      },
      idealx: {
        date: '1956',
        title: 'The Ideal X',
        account:
          'Trucking owner Malcom McLean shipped 58 trailer-sized boxes from Newark to Houston on the converted tanker Ideal X.',
        inherited: 'Truck trailers and war-surplus ships.',
        enabled: 'A proof that boxes could move unopened from truck to ship.',
        links: [
          source(
            'Smithsonian · On the Water: containers',
            'https://americanhistory.si.edu/on-the-water/maritime-nation/enduring-coastal-trades/containerization',
          ),
        ],
        edges: [
          { to: 'breakbulk', kind: 'dependency', label: 'What it replaced' },
          { to: 'cranes', kind: 'dependency', label: 'Lift faster' },
          { to: 'lash', kind: 'parallel', label: 'Barges instead' },
        ],
      },
      cranes: {
        date: '1959',
        title: 'The container crane',
        account:
          'Matson and Paceco developed a dockside gantry crane designed for containers, sharply cutting loading time.',
        inherited: 'Port cranes and the container’s standard lifting points.',
        enabled: 'Ships turned around in hours instead of days.',
        links: [
          source(
            'ASME · Matson container crane landmark',
            'https://www.asme.org/about-asme/engineering-history/landmarks/207-matson-container-crane',
          ),
        ],
        edges: [
          { to: 'idealx', kind: 'dependency', label: 'Lifts McLean’s boxes' },
          { to: 'iso', kind: 'dependency', label: 'Standardise' },
        ],
      },
      iso: {
        date: '1968',
        title: 'International standards',
        account:
          'ISO adopted standard container sizes and corner fittings, letting boxes from any line fit any ship, crane, truck or train.',
        inherited: 'Competing company sizes that could not interchange.',
        enabled: 'A global network rather than separate company systems.',
        links: [source('ISO 668 · series 1 freight containers', 'https://www.iso.org/standard/76912.html')],
        edges: [
          { to: 'cranes', kind: 'dependency', label: 'One box for all cranes' },
          { to: 'megaships', kind: 'dependency', label: 'Scale up' },
          { to: 'barcodes_upc', kind: 'parallel', label: 'Another standard' },
        ],
      },
      lash: {
        date: '1969',
        title: 'Lighter-aboard ships',
        account:
          'LASH ships carried floating barges that could be lowered into rivers, avoiding ports entirely.',
        inherited: 'The same push to cut port handling.',
        enabled: 'A niche that faded as container ports spread.',
        links: [
          source(
            'U.S. MARAD · maritime history',
            'https://www.maritime.dot.gov/outreach/history/maritime-administration-history-program',
          ),
        ],
        edges: [{ to: 'idealx', kind: 'parallel', label: 'Rival to boxes' }],
        branch: 'false start',
      },
      megaships: {
        date: '2000s onward',
        title: 'Ships of 20,000 boxes',
        account:
          'Container ships grew to carry more than 20,000 twenty-foot equivalent units, served by automated terminals.',
        inherited: 'Standard boxes, bigger cranes and deeper ports.',
        enabled: 'Very low cost per box, and new risks when one ship blocks a canal.',
        links: [
          source(
            'UNCTAD · Review of Maritime Transport',
            'https://unctad.org/topic/transport-and-trade-logistics/review-of-maritime-transport',
          ),
        ],
        edges: [
          { to: 'iso', kind: 'dependency', label: 'Standard boxes' },
          { to: 'supply', kind: 'influence', label: 'Just-in-time trade' },
        ],
      },
      supply: {
        date: '1980s onward',
        title: 'Just-in-time supply chains',
        account:
          'Cheap, predictable shipping let manufacturers keep small inventories and source parts across oceans.',
        inherited: 'Containers plus computerised tracking.',
        enabled: 'Global supply chains, efficient in calm times and fragile in shocks.',
        links: [
          source(
            'UNCTAD · Review of Maritime Transport',
            'https://unctad.org/topic/transport-and-trade-logistics/review-of-maritime-transport',
          ),
        ],
        edges: [
          { to: 'megaships', kind: 'influence', label: 'Rides on big ships' },
          { to: 'barcodes_scanner', kind: 'dependency', label: 'Tracking parts' },
        ],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'e-bikes',
    name: 'Electric bicycles',
    collection: 'transport',
    question:
      'How did the electric bicycle go from patent curiosity to the world’s best-selling electric vehicle?',
    summary:
      'Inventors patented electric bikes in the 1890s, but heavy batteries kept them marginal. Pedal assist, light lithium cells and clear rules made them practical.',
    trunk: ['bolton', 'pedelec', 'lithium', 'rules', 'share'],
    nodes: {
      bolton: {
        date: '1895',
        title: 'An early patent',
        account:
          'Ogden Bolton Jr. patented an electric bicycle with a motor in the rear hub powered by a battery.',
        inherited: 'The safety bicycle and early DC motors.',
        enabled: 'The basic layout, but no battery light enough to make it practical.',
        links: [source('Google Patents · US552271A', 'https://patents.google.com/patent/US552271A')],
        edges: [
          { to: 'leadacid', kind: 'dependency', label: 'Battery problem' },
          { to: 'pedelec', kind: 'influence', label: 'A century later' },
        ],
      },
      leadacid: {
        date: '1900s–1980s',
        title: 'Too heavy to ride',
        account:
          'Lead-acid batteries made early e-bikes heavy and short-ranged. Most attempts stayed novelties.',
        inherited: 'The only rechargeable battery widely available.',
        enabled: 'Little beyond niches, showing the battery was the bottleneck.',
        links: [
          source(
            'U.S. DOE · batteries for electric vehicles',
            'https://afdc.energy.gov/vehicles/electric-batteries',
          ),
        ],
        edges: [
          { to: 'bolton', kind: 'dependency', label: 'Same layout' },
          { to: 'lithium', kind: 'influence', label: 'Waiting for lithium' },
        ],
        branch: 'false start',
      },
      pedelec: {
        date: '1993',
        title: 'Pedal assist',
        account:
          'Yamaha launched the PAS, which added motor power in proportion to the rider’s own pedalling force, measured by a sensor.',
        inherited: 'Small motors, electronic control and torque sensing.',
        enabled: 'Bikes that feel like ordinary bikes, only easier on hills.',
        links: [
          source(
            'Yamaha Motor · e-bike systems and the PAS',
            'https://global.yamaha-motor.com/business/e-bike-systems/',
          ),
        ],
        edges: [
          { to: 'lithium', kind: 'dependency', label: 'Lighter cells' },
          { to: 'hub', kind: 'parallel', label: 'Where the motor goes' },
        ],
      },
      hub: {
        date: '2000s onward',
        title: 'Hub motors vs mid-drives',
        account:
          'Cheaper hub motors sit in a wheel. Mid-drive motors drive the cranks and use the bike’s gears, which helps on hills.',
        inherited: 'Motor designs from scooters and industry.',
        enabled: 'A range of e-bikes from cheap commuters to cargo bikes.',
        links: [
          source('Yamaha Motor · e-bike systems', 'https://global.yamaha-motor.com/business/e-bike-systems/'),
        ],
        edges: [{ to: 'pedelec', kind: 'parallel', label: 'Two motor layouts' }],
        branch: 'parallel',
      },
      lithium: {
        date: '2000s',
        title: 'Lithium packs',
        account:
          'Lithium-ion packs offered several times the energy per kilogram of lead-acid, making long range light enough to pedal.',
        inherited: 'Lithium-ion cells made at scale for laptops.',
        enabled: 'Practical commuting range in a bike that weighs about 20–25 kg.',
        links: [
          source(
            'Nobel Prize in Chemistry 2019',
            'https://www.nobelprize.org/prizes/chemistry/2019/popular-information/',
          ),
        ],
        edges: [
          { to: 'li-ion_sony', kind: 'dependency', label: 'Laptop cells' },
          { to: 'rules', kind: 'dependency', label: 'Write the rules' },
        ],
      },
      rules: {
        date: '2000s–2010s',
        title: 'Rules that define a bicycle',
        account:
          'The EU treats pedal-assist bikes with motors up to 250 W that stop assisting at 25 km/h as bicycles. Many U.S. states adopted a three-class system.',
        inherited: 'Growing sales and safety concerns.',
        enabled: 'E-bikes on bike lanes without a licence, which opened mass markets.',
        links: [
          source('EUR-Lex · Regulation (EU) No 168/2013', 'https://eur-lex.europa.eu/eli/reg/2013/168/oj'),
        ],
        edges: [
          { to: 'lithium', kind: 'dependency', label: 'Light, fast bikes' },
          { to: 'share', kind: 'dependency', label: 'Fleets follow' },
        ],
      },
      share: {
        date: '2010s onward',
        title: 'Shared e-bike fleets',
        account:
          'City bike-share systems added electric bikes, which riders use for longer trips than pedal bikes.',
        inherited: 'Docked bike share and mobile apps.',
        enabled: 'E-bikes for people who never bought one.',
        links: [
          source(
            'NACTO · shared micromobility report',
            'https://nacto.org/publication/shared-micromobility-report-2022/',
          ),
        ],
        edges: [{ to: 'rules', kind: 'dependency', label: 'Legal as bicycles' }],
      },
    },
  },
  {
    key: 'aviation-weather',
    name: 'Aviation weather',
    collection: 'transport',
    question: 'How did pilots learn to avoid weather they cannot see?',
    summary:
      'Telegraphs let forecasters see storms coming. Airmail made aviation forecasts a public service. Radar, and the hard lesson of microbursts, made airports watch the wind itself.',
    trunk: ['telegraph', 'airmail', 'radar', 'microburst', 'tdwr'],
    nodes: {
      telegraph: {
        date: '1870',
        title: 'Weather by telegraph',
        account:
          'The U.S. Army Signal Service began collecting simultaneous weather observations by telegraph and issuing storm warnings.',
        inherited: 'The telegraph and networks of volunteer observers.',
        enabled: 'Maps of weather as it happened, the basis of forecasting.',
        links: [source('NOAA · history of the National Weather Service', 'https://www.weather.gov/timeline')],
        edges: [{ to: 'airmail', kind: 'dependency', label: 'Forecasts for flying' }],
      },
      airmail: {
        date: '1918–1926',
        title: 'Forecasts for airmail pilots',
        account:
          'Airmail flights made weather a safety issue. The Air Commerce Act of 1926 charged the Weather Bureau with aviation forecasts.',
        inherited: 'The national observing network.',
        enabled: 'Routine forecasts and reports along air routes.',
        links: [source('NOAA · history of the National Weather Service', 'https://www.weather.gov/timeline')],
        edges: [
          { to: 'telegraph', kind: 'dependency', label: 'Same network' },
          { to: 'radar', kind: 'dependency', label: 'See the storm' },
        ],
      },
      radar: {
        date: '1940s–1950s',
        title: 'Weather radar',
        account:
          'Wartime radar operators noticed rain echoes. After the war, weather radars were built to track storms.',
        inherited: 'Military radar.',
        enabled: 'Storms seen in real time, not just reported.',
        links: [source('NOAA NSSL · history of weather radar', 'https://www.nssl.noaa.gov/tools/radar/')],
        edges: [
          { to: 'weather-radar_wartime', kind: 'dependency', label: 'From wartime radar' },
          { to: 'microburst', kind: 'dependency', label: 'A hidden hazard' },
          { to: 'satellite', kind: 'parallel', label: 'View from above' },
        ],
      },
      satellite: {
        date: '1960',
        title: 'Weather satellites',
        account: 'TIROS-1, the first successful weather satellite, sent back television images of clouds.',
        inherited: 'Rockets and television cameras.',
        enabled: 'Storms seen over oceans where there were no stations.',
        links: [source('NASA · TIROS', 'https://science.nasa.gov/mission/tiros/')],
        edges: [{ to: 'radar', kind: 'parallel', label: 'Radar from the ground' }],
        branch: 'parallel',
      },
      microburst: {
        date: '1970s–1980s',
        title: 'Discovering microbursts',
        account:
          'Ted Fujita identified microbursts, intense downdrafts that spread out near the ground. They caused several airliner crashes on approach and take-off.',
        inherited: 'Crash investigations and Doppler research radars.',
        enabled: 'A target hazard for new detection systems and pilot training.',
        links: [
          source(
            'NTSB · Delta 191 and wind shear (accident report)',
            'https://www.ntsb.gov/investigations/AccidentReports/Pages/AAR8605.aspx',
          ),
        ],
        edges: [
          { to: 'radar', kind: 'dependency', label: 'Seen by Doppler' },
          { to: 'delta', kind: 'influence', label: 'A turning point' },
          { to: 'tdwr', kind: 'dependency', label: 'Watch airports' },
        ],
      },
      delta: {
        date: '1985',
        title: 'Delta Flight 191',
        account:
          'A microburst caused the crash of Delta Air Lines Flight 191 on approach to Dallas/Fort Worth.',
        inherited: 'The still-incomplete warning systems of the time.',
        enabled: 'Pressure to deploy airport wind-shear detection and on-board alerts.',
        links: [
          source(
            'NTSB · accident report AAR-86/05',
            'https://www.ntsb.gov/investigations/AccidentReports/Pages/AAR8605.aspx',
          ),
        ],
        edges: [{ to: 'microburst', kind: 'dependency', label: 'The hazard' }],
        branch: 'side branch',
      },
      tdwr: {
        date: '1990s',
        title: 'Terminal Doppler Weather Radar',
        account: 'The FAA installed Doppler radars near major airports to detect wind shear and microbursts.',
        inherited: 'Doppler radar research and the microburst model.',
        enabled: 'Automatic wind-shear alerts to controllers and pilots.',
        links: [
          source('FAA · Terminal Doppler Weather Radar', 'https://www.faa.gov/air_traffic/weather/tdwr'),
        ],
        edges: [
          { to: 'microburst', kind: 'dependency', label: 'Detects microbursts' },
          { to: 'weather-radar_nexrad', kind: 'parallel', label: 'Sister network' },
        ],
      },
    },
  },
];
