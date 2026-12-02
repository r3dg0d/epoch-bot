import { source } from '../page.js';
import type { Tree } from './types.js';

const cdcWater = source(
  'CDC MMWR · achievements in public health: control of infectious diseases',
  'https://www.cdc.gov/mmwr/preview/mmwrhtml/mm4829a1.htm',
);

export const INFRASTRUCTURE_TREES: readonly Tree[] = [
  {
    key: 'water-filtration',
    name: 'Drinking-water treatment',
    collection: 'infrastructure',
    question: 'How did cities learn to make tap water safe to drink?',
    summary:
      'Filtering water improved its look long before anyone knew about germs. Linking disease to water, then adding chlorine, turned treatment into public health.',
    trunk: ['slowsand', 'snow', 'germ', 'chlorine', 'standards'],
    nodes: {
      slowsand: {
        date: '1804–1829',
        title: 'Slow sand filters',
        account:
          'Paisley in Scotland and then London’s Chelsea Waterworks filtered river water through beds of sand.',
        inherited: 'Ancient settling and straining methods.',
        enabled: 'Clearer water; the biological layer in sand also removed germs, though no one knew it yet.',
        links: [cdcWater],
        edges: [
          { to: 'snow', kind: 'influence', label: 'Why water matters' },
          { to: 'rapidsand', kind: 'parallel', label: 'A faster filter' },
        ],
      },
      snow: {
        date: '1854',
        title: 'Cholera and the Broad Street pump',
        account:
          'John Snow mapped cholera deaths in London around one water pump and argued the disease spread through water.',
        inherited: 'Epidemiological mapping and contaminated water supplies.',
        enabled: 'The case for protecting and treating water sources.',
        links: [
          source(
            'UCLA Epidemiology · the Broad Street outbreak',
            'https://epi-snow.ph.ucla.edu/Stream2_BSPoutbreak_f.html',
          ),
        ],
        edges: [
          { to: 'slowsand', kind: 'influence', label: 'Filters protected some' },
          { to: 'germ', kind: 'dependency', label: 'Find the cause' },
        ],
      },
      germ: {
        date: '1880s',
        title: 'Germ theory',
        account:
          'Robert Koch identified the cholera bacterium in 1883–1884 and showed that sand filtration protected Hamburg’s neighbour Altona in 1892.',
        inherited: 'Microscopy and bacteriology.',
        enabled: 'Water treatment designed and tested against specific germs.',
        links: [
          source(
            'Nobel Prize in Physiology or Medicine 1905 · Koch',
            'https://www.nobelprize.org/prizes/medicine/1905/koch/biographical/',
          ),
        ],
        edges: [
          { to: 'snow', kind: 'dependency', label: 'Proved Snow right' },
          { to: 'chlorine', kind: 'dependency', label: 'Kill the germs' },
        ],
      },
      rapidsand: {
        date: '1880s–1900s',
        title: 'Rapid sand filters',
        account:
          'American engineers added chemical coagulants and backwashing, filtering water many times faster than slow sand.',
        inherited: 'Slow sand filters and industrial chemistry.',
        enabled: 'Treatment for large, muddy rivers in growing U.S. cities.',
        links: [cdcWater],
        edges: [
          { to: 'slowsand', kind: 'parallel', label: 'Faster cousin' },
          { to: 'chlorine', kind: 'dependency', label: 'Paired with chlorine' },
        ],
        branch: 'parallel',
      },
      chlorine: {
        date: '1908',
        title: 'Continuous chlorination',
        account:
          'Jersey City began continuously chlorinating its water supply, the first U.S. city to do so. Typhoid deaths fell sharply as others followed.',
        inherited: 'Germ theory and industrial chlorine.',
        enabled: 'One of the major public-health advances of the twentieth century.',
        links: [
          source(
            'CDC MMWR · achievements in public health: control of infectious diseases',
            'https://www.cdc.gov/mmwr/preview/mmwrhtml/mm4829a1.htm',
          ),
        ],
        edges: [
          { to: 'germ', kind: 'dependency', label: 'Targets germs' },
          { to: 'byproducts', kind: 'dependency', label: 'Side effects' },
          { to: 'standards', kind: 'dependency', label: 'Regulate it' },
        ],
      },
      byproducts: {
        date: '1970s',
        title: 'Disinfection by-products',
        account:
          'Researchers found chlorine reacts with organic matter to form chemicals such as trihalomethanes, prompting limits and alternative methods.',
        inherited: 'Chlorination and better chemical analysis.',
        enabled: 'Regulation of by-products and wider use of ozone, UV and chloramine.',
        links: [
          source(
            'U.S. EPA · disinfectants and disinfection by-products rules',
            'https://www.epa.gov/dwreginfo/stage-1-and-stage-2-disinfectants-and-disinfection-byproducts-rules',
          ),
        ],
        edges: [{ to: 'chlorine', kind: 'dependency', label: 'From chlorination' }],
        branch: 'side branch',
      },
      standards: {
        date: '1974',
        title: 'Safe Drinking Water Act',
        account:
          'The U.S. Safe Drinking Water Act set national standards for contaminants in public water systems.',
        inherited: 'Decades of treatment practice and new pollution concerns.',
        enabled: 'Enforceable limits, monitoring and later rules on lead and other chemicals.',
        links: [source('U.S. EPA · Safe Drinking Water Act', 'https://www.epa.gov/sdwa')],
        edges: [{ to: 'chlorine', kind: 'dependency', label: 'Codifies treatment' }],
      },
    },
  },
  {
    key: 'refrigeration',
    name: 'Refrigeration',
    collection: 'infrastructure',
    question: 'How did keeping food cold go from harvesting ice to a machine in every kitchen?',
    summary:
      'Natural ice was shipped worldwide before machines could make cold. Vapour-compression cycles, electric motors and safer refrigerants put a fridge in nearly every home.',
    trunk: ['ice', 'vapour', 'domestic', 'cfc', 'montreal'],
    nodes: {
      ice: {
        date: '1806 onward',
        title: 'The ice trade',
        account:
          'Frederic Tudor shipped New England pond ice to the Caribbean and beyond, building a global business in natural ice.',
        inherited: 'Ice houses and insulated storage.',
        enabled: 'Cold storage habits and demand that machines later met.',
        links: [
          source(
            'Library of Congress blog · the business of ice',
            'https://blogs.loc.gov/inside_adams/2024/04/business-of-ice/',
          ),
        ],
        edges: [{ to: 'vapour', kind: 'dependency', label: 'Machine-made cold' }],
      },
      coldchain: {
        date: '1940s',
        title: 'Refrigerated trucks',
        account:
          'Frederick McKinley Jones designed a roof-mounted refrigeration unit for trucks, patented in 1942, and co-founded Thermo King.',
        inherited: 'Compact vapour-compression machines.',
        enabled: 'A cold chain for food and medicine moving by road.',
        links: [source('Google Patents · Jones, US2303857', 'https://patents.google.com/patent/US2303857A')],
        edges: [
          { to: 'domestic', kind: 'parallel', label: 'Cold on the move' },
          { to: 'containers_supply', kind: 'influence', label: 'Global cold chain' },
        ],
        branch: 'side branch',
      },
      vapour: {
        date: '1834',
        title: 'The vapour-compression machine',
        account:
          'Jacob Perkins patented a machine that compressed and evaporated a volatile fluid in a closed cycle to make cold.',
        inherited: 'Thermodynamics of evaporation and compression.',
        enabled: 'The cycle still used in fridges, air-conditioners and heat pumps.',
        links: [
          source(
            'Science Museum Group · Perkins’ refrigeration machine',
            'https://collection.sciencemuseumgroup.org.uk/search?q=perkins%20refrigeration',
          ),
        ],
        edges: [
          { to: 'ice', kind: 'dependency', label: 'Replaces ice' },
          { to: 'domestic', kind: 'dependency', label: 'Into homes' },
          { to: 'heat-pumps_compression', kind: 'dependency', label: 'Reversed: heat pumps' },
        ],
      },
      absorption: {
        date: '1920s',
        title: 'Absorption fridges',
        account:
          'Baltzar von Platen and Carl Munters’ absorption fridge, famously refined with input from Einstein and Szilard, ran on heat with no moving parts.',
        inherited: 'Absorption chemistry.',
        enabled: 'Silent fridges for caravans and hotel rooms; compression won in kitchens.',
        links: [
          source(
            'Google Patents · Einstein–Szilard refrigerator US1781541',
            'https://patents.google.com/patent/US1781541A',
          ),
        ],
        edges: [{ to: 'domestic', kind: 'parallel', label: 'Rival design' }],
        branch: 'parallel',
      },
      domestic: {
        date: '1910s–1930s',
        title: 'The home refrigerator',
        account:
          'Electric home refrigerators appeared in the 1910s; by the 1930s sealed units such as GE’s Monitor Top made them reliable and affordable.',
        inherited: 'Vapour compression and electric motors.',
        enabled: 'Fresh food at home and new supply chains.',
        links: [
          source(
            'Smithsonian · GE Monitor Top refrigerator',
            'https://americanhistory.si.edu/collections/search?edan_q=monitor%20top%20refrigerator',
          ),
        ],
        edges: [
          { to: 'vapour', kind: 'dependency', label: 'Same cycle' },
          { to: 'cfc', kind: 'dependency', label: 'Safer fluid' },
          { to: 'absorption', kind: 'parallel', label: 'Absorption rival' },
          { to: 'coldchain', kind: 'parallel', label: 'On the road' },
        ],
      },
      cfc: {
        date: '1928–1930',
        title: 'Freon',
        account:
          'Thomas Midgley Jr. and colleagues developed chlorofluorocarbons as non-toxic, non-flammable refrigerants, replacing ammonia and sulphur dioxide in homes.',
        inherited: 'Organic fluorine chemistry.',
        enabled: 'Safe home fridges, and later, damage to the ozone layer.',
        links: [
          source(
            'American Chemical Society · Freon',
            'https://www.acs.org/education/whatischemistry/landmarks.html',
          ),
        ],
        edges: [
          { to: 'domestic', kind: 'dependency', label: 'Safer homes' },
          { to: 'montreal', kind: 'dependency', label: 'Ozone damage' },
        ],
      },
      montreal: {
        date: '1987',
        title: 'The Montreal Protocol',
        account:
          'After scientists linked CFCs to ozone loss, nations agreed to phase them out. The ozone layer is projected to recover by mid-century.',
        inherited: 'Ozone research recognised by the 1995 Nobel Prize in Chemistry.',
        enabled: 'Replacement refrigerants, and later the Kigali Amendment on HFCs.',
        links: [
          source(
            'UNEP Ozone Secretariat · the Montreal Protocol',
            'https://ozone.unep.org/treaties/montreal-protocol',
          ),
        ],
        edges: [
          { to: 'cfc', kind: 'dependency', label: 'Phases out CFCs' },
          { to: 'heat-pumps_refrigerants', kind: 'influence', label: 'Shapes heat pumps' },
        ],
      },
    },
  },
  {
    key: 'elevators',
    name: 'Elevators',
    collection: 'infrastructure',
    question: 'How did elevators become safe enough to build skyscrapers around?',
    summary:
      'Hoists were old; trusting them with people was new. A safety brake, electric drives and automatic controls made tall buildings practical to live and work in.',
    trunk: ['otis', 'electric', 'traction', 'automatic', 'destination'],
    nodes: {
      hydraulic: {
        date: '1870s',
        title: 'Hydraulic lifts',
        account:
          'Water-pressure lifts were common in early tall buildings but needed long pistons and pumps.',
        inherited: 'Industrial hydraulics.',
        enabled: 'Lifts for mid-rise buildings; electric traction later went higher.',
        links: [source('Otis · our history', 'https://www.otis.com/en/us/our-company/history')],
        edges: [{ to: 'electric', kind: 'parallel', label: 'Electric rival' }],
        branch: 'parallel',
      },
      otis: {
        date: '1853–1857',
        title: 'The safety brake',
        account:
          'Elisha Otis demonstrated a brake that stopped a falling platform if the rope broke. The first passenger safety elevator opened in a New York store in 1857.',
        inherited: 'Freight hoists and spring mechanisms.',
        enabled: 'Public trust in riding elevators.',
        links: [source('Otis · our history', 'https://www.otis.com/en/us/our-company/history')],
        edges: [
          { to: 'electric', kind: 'dependency', label: 'Electric drive' },
          { to: 'hydraulic', kind: 'parallel', label: 'Water power' },
        ],
      },
      electric: {
        date: '1880',
        title: 'The electric elevator',
        account: 'Werner von Siemens built the first electric elevator in Mannheim.',
        inherited: 'Electric motors.',
        enabled: 'Quieter, more flexible drives than steam or water.',
        links: [source('Siemens · history', 'https://www.siemens.com/global/en/company/about/history.html')],
        edges: [
          { to: 'otis', kind: 'dependency', label: 'Safety brake' },
          { to: 'traction', kind: 'dependency', label: 'Go higher' },
          { to: 'electric-rail_berlin', kind: 'parallel', label: 'Same inventor' },
        ],
      },
      traction: {
        date: '1903',
        title: 'Gearless traction',
        account:
          'Otis introduced gearless traction elevators, where ropes over a motor-driven sheave lift the car against a counterweight.',
        inherited: 'Electric motors and steel cable.',
        enabled: 'Fast elevators for buildings of almost any height.',
        links: [source('Otis · our history', 'https://www.otis.com/en/us/our-company/history')],
        edges: [
          { to: 'electric', kind: 'dependency', label: 'Electric power' },
          { to: 'automatic', kind: 'dependency', label: 'No operator' },
        ],
      },
      automatic: {
        date: '1950s',
        title: 'No more operators',
        account:
          'Automatic controls let passengers press buttons themselves. A 1945 elevator operators’ strike in New York sped adoption.',
        inherited: 'Relay logic and safety interlocks.',
        enabled: 'Lower operating costs and 24-hour service.',
        links: [
          source(
            'Smithsonian Magazine · when elevator operators went on strike',
            'https://www.smithsonianmag.com/innovation/history-elevator-operators-180971446/',
          ),
        ],
        edges: [
          { to: 'traction', kind: 'dependency', label: 'Traction lifts' },
          { to: 'destination', kind: 'dependency', label: 'Smarter dispatch' },
        ],
      },
      destination: {
        date: '1990s onward',
        title: 'Destination dispatch',
        account:
          'Passengers choose a floor in the lobby, and software groups riders going to nearby floors into the same car.',
        inherited: 'Computers and building management systems.',
        enabled: 'Fewer stops and more capacity per shaft in tall towers.',
        links: [source('Otis · our history', 'https://www.otis.com/en/us/our-company/history')],
        edges: [
          { to: 'automatic', kind: 'dependency', label: 'Automatic cars' },
          { to: 'ropeless', kind: 'parallel', label: 'Rope-free ideas' },
        ],
      },
      ropeless: {
        date: '2017',
        title: 'Ropeless elevators',
        account:
          'Thyssenkrupp tested MULTI, a linear-motor system moving several cars in one shaft, sideways as well as up. It has not entered mass use.',
        inherited: 'Maglev linear motors.',
        enabled: 'An experiment in using shafts more efficiently.',
        links: [
          source('TK Elevator · MULTI', 'https://www.tkelevator.com/global-en/products/elevators/multi/'),
        ],
        edges: [{ to: 'destination', kind: 'parallel', label: 'A different answer' }],
        branch: 'false start',
      },
    },
  },
  {
    key: 'barcodes',
    name: 'Barcodes',
    collection: 'infrastructure',
    question: 'How did a pattern drawn in sand become the checkout beep?',
    summary:
      'A barcode needs three things: a code, a reader and an industry that agrees to print it. Lasers and the grocery industry’s UPC deal made it work.',
    trunk: ['sand', 'patent', 'upc', 'scanner', 'qr'],
    nodes: {
      sand: {
        date: '1948–1949',
        title: 'Morse code in the sand',
        account:
          'Joseph Woodland, thinking about grocery checkout, extended Morse dots and dashes into lines drawn in the sand, then into a bullseye.',
        inherited: 'Morse code and film soundtrack readers.',
        enabled: 'The concept of a printed, machine-readable code.',
        links: [
          source(
            'Smithsonian · Woodland and the barcode',
            'https://www.smithsonianmag.com/innovation/history-bar-code-180956704/',
          ),
        ],
        edges: [{ to: 'patent', kind: 'dependency', label: 'Patent it' }],
      },
      patent: {
        date: '1952',
        title: 'The bullseye patent',
        account:
          'Woodland and Bernard Silver received a patent for a circular barcode. Readers of the time were too bulky and costly.',
        inherited: 'Woodland’s sketch.',
        enabled: 'A design waiting for cheap lasers and computers.',
        links: [source('Google Patents · US2612994', 'https://patents.google.com/patent/US2612994A')],
        edges: [
          { to: 'sand', kind: 'dependency', label: 'From the sketch' },
          { to: 'railcar', kind: 'parallel', label: 'Railways tried too' },
          { to: 'upc', kind: 'dependency', label: 'An industry standard' },
        ],
      },
      railcar: {
        date: '1967–1970s',
        title: 'Coloured labels on railcars',
        account:
          'U.S. railways adopted KarTrak coloured-stripe labels to identify freight cars. Labels got dirty and the system was abandoned.',
        inherited: 'Optical scanning.',
        enabled: 'Experience showing reading must survive real-world dirt.',
        links: [
          source(
            'Smithsonian Magazine · history of the bar code',
            'https://www.smithsonianmag.com/innovation/history-bar-code-180956704/',
          ),
        ],
        edges: [{ to: 'patent', kind: 'parallel', label: 'Another code' }],
        branch: 'false start',
      },
      upc: {
        date: '1973',
        title: 'The Universal Product Code',
        account:
          'A U.S. grocery committee chose IBM’s rectangular UPC design by George Laurer, rather than the bullseye.',
        inherited: 'Barcode research and the industry’s need for faster checkout.',
        enabled: 'One code on every product, readable at any store.',
        links: [
          source(
            'Smithsonian Magazine · history of the bar code',
            'https://www.smithsonianmag.com/innovation/history-bar-code-180956704/',
          ),
        ],
        edges: [
          { to: 'patent', kind: 'dependency', label: 'Bullseye lost' },
          { to: 'scanner', kind: 'dependency', label: 'Scan it' },
          { to: 'containers_iso', kind: 'parallel', label: 'Another standard' },
        ],
      },
      scanner: {
        date: '1974',
        title: 'The first scan',
        account:
          'On June 26, 1974, a pack of Wrigley’s gum became the first UPC item scanned at a supermarket checkout in Troy, Ohio.',
        inherited: 'Helium-neon lasers and store computers.',
        enabled: 'Inventory tracking by the item, later used across supply chains.',
        links: [
          source(
            'Smithsonian NMAH · first scanned gum pack',
            'https://americanhistory.si.edu/collections/search?edan_q=wrigley%20gum%20barcode',
          ),
        ],
        edges: [
          { to: 'upc', kind: 'dependency', label: 'Reads the UPC' },
          { to: 'qr', kind: 'dependency', label: '2D codes' },
          { to: 'containers_supply', kind: 'influence', label: 'Supply chains' },
        ],
      },
      rfid: {
        date: '2000s',
        title: 'RFID tags',
        account:
          'Radio tags can be read without line of sight. They spread in logistics but did not replace printed barcodes on most products.',
        inherited: 'Radio identification from wartime IFF systems.',
        enabled: 'Pallet and inventory tracking alongside barcodes.',
        links: [source('GS1 · EPC/RFID standards', 'https://www.gs1.org/standards/rfid')],
        edges: [{ to: 'scanner', kind: 'parallel', label: 'Radio alternative' }],
        branch: 'parallel',
      },
      qr: {
        date: '1994',
        title: 'QR codes',
        account:
          'Denso Wave developed the QR code to track car parts, storing far more data in two dimensions.',
        inherited: 'Barcodes and image sensors.',
        enabled: 'Phone cameras reading links, tickets and payments.',
        links: [source('Denso Wave · history of QR code', 'https://www.qrcode.com/en/history/')],
        edges: [
          { to: 'scanner', kind: 'dependency', label: 'After 1D codes' },
          { to: 'digital-photo_phone', kind: 'dependency', label: 'Phone cameras' },
        ],
      },
    },
  },
  {
    key: 'insulation',
    name: 'Building insulation',
    collection: 'infrastructure',
    question: 'How did keeping heat in become a building requirement?',
    summary:
      'Builders long used whatever was at hand. Factory insulation, energy crises and codes made it standard, and better walls now make heat pumps practical.',
    trunk: ['mineral', 'fibreglass', 'crisis', 'codes', 'passive'],
    nodes: {
      mineral: {
        date: '1870s',
        title: 'Mineral wool',
        account: 'Mineral wool, spun from slag or rock, became an early manufactured insulation.',
        inherited: 'Iron-making by-products.',
        enabled: 'Fire-resistant insulation for industry and buildings.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (insulation)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'fibreglass', kind: 'dependency', label: 'Glass fibres' },
          { to: 'asbestos', kind: 'parallel', label: 'A dangerous rival' },
        ],
      },
      asbestos: {
        date: '1900s–1970s',
        title: 'Asbestos',
        account: 'Asbestos was widely used for insulation until its health risks led to bans and abatement.',
        inherited: 'A naturally fibrous mineral.',
        enabled: 'A costly lesson in material safety.',
        links: [
          source('U.S. EPA · learn about asbestos', 'https://www.epa.gov/asbestos/learn-about-asbestos'),
        ],
        edges: [{ to: 'mineral', kind: 'parallel', label: 'Safer fibres' }],
        branch: 'false start',
      },
      fibreglass: {
        date: '1930s',
        title: 'Fibreglass batts',
        account:
          'Owens-Corning commercialised glass fibre insulation, which became the most common home insulation in North America.',
        inherited: 'Glass-fibre manufacturing.',
        enabled: 'Cheap insulation in walls and attics.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (insulation)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [
          { to: 'mineral', kind: 'dependency', label: 'Similar fibres' },
          { to: 'crisis', kind: 'dependency', label: 'Then: prices rise' },
          { to: 'foam', kind: 'parallel', label: 'Foam boards' },
        ],
      },
      foam: {
        date: '1940s onward',
        title: 'Foam insulation',
        account:
          'Foam plastics such as expanded polystyrene and polyurethane insulate well per thickness and seal gaps.',
        inherited: 'Polymer chemistry.',
        enabled: 'Thinner high-performance walls and roofs.',
        links: [
          source(
            'U.S. DOE · Energy Saver guide (insulation)',
            'https://www.energy.gov/sites/default/files/2022-08/energy-saver-guide-2022.pdf',
          ),
        ],
        edges: [{ to: 'fibreglass', kind: 'parallel', label: 'Alternative material' }],
        branch: 'parallel',
      },
      crisis: {
        date: '1973',
        title: 'The oil crisis',
        account:
          'Soaring oil prices made heat loss expensive. Governments launched efficiency programmes and research.',
        inherited: 'Cheap-energy buildings with little insulation.',
        enabled: 'Energy codes and building science research.',
        links: [
          source('U.S. DOE · history of building energy codes', 'https://www.energycodes.gov/about/history'),
        ],
        edges: [
          { to: 'fibreglass', kind: 'dependency', label: 'Insulate more' },
          { to: 'codes', kind: 'dependency', label: 'Make it law' },
          { to: 'low-e-glass_coating', kind: 'influence', label: 'Better windows' },
        ],
      },
      codes: {
        date: '1975 onward',
        title: 'Energy codes',
        account:
          'Building energy codes set minimum insulation levels for new construction and tightened them over decades.',
        inherited: 'Efficiency research after the oil crisis.',
        enabled: 'Steady improvement in new-building performance.',
        links: [
          source('U.S. DOE · Building Energy Codes Program', 'https://www.energycodes.gov/about/history'),
        ],
        edges: [
          { to: 'crisis', kind: 'dependency', label: 'After the crisis' },
          { to: 'passive', kind: 'influence', label: 'Go further' },
          { to: 'heat-pumps_cold', kind: 'influence', label: 'Pairs with heat pumps' },
        ],
      },
      passive: {
        date: '1991',
        title: 'Passive House',
        account:
          'The first Passive House was built in Darmstadt, Germany, using super-insulation and airtightness to cut heating needs dramatically.',
        inherited: 'Building science and high-performance windows.',
        enabled: 'A voluntary standard for very low-energy buildings.',
        links: [
          source(
            'Passive House Institute · the first Passive House',
            'https://passivehouse.com/02_informations/02_passive-house-requirements/02_passive-house-requirements.htm',
          ),
        ],
        edges: [
          { to: 'codes', kind: 'influence', label: 'Beyond codes' },
          { to: 'low-e-glass_triple', kind: 'dependency', label: 'Triple glazing' },
        ],
      },
    },
  },
];
