import { source } from '../page.js';
import type { Tree } from './types.js';

const nist = (label: string, url: string) => source(`NIST · ${label}`, url);

export const INSTRUMENT_TREES: readonly Tree[] = [
  {
    key: 'digital-photo',
    name: 'Digital photography',
    collection: 'instruments',
    question: 'How did film give way to a chip that counts light?',
    summary:
      'A charge-coupled device turned light into a grid of stored charges. Astronomers adopted it first; cheaper CMOS sensors and flash storage put it in every phone.',
    trunk: ['ccd', 'kodak', 'astronomy', 'cmos', 'phone'],
    nodes: {
      ccd: {
        date: '1969',
        title: 'The charge-coupled device',
        account:
          'Willard Boyle and George Smith at Bell Labs invented the CCD, which shifts packets of charge across a chip and reads them out.',
        inherited: 'MOS semiconductor technology and memory research.',
        enabled: 'Electronic image sensors made with chip-manufacturing methods.',
        links: [
          source(
            'Nobel Prize in Physics 2009 · Boyle and Smith',
            'https://www.nobelprize.org/prizes/physics/2009/summary/',
          ),
        ],
        edges: [
          { to: 'microprocessors_planar', kind: 'dependency', label: 'Chip manufacturing' },
          { to: 'kodak', kind: 'dependency', label: 'First camera' },
          { to: 'astronomy', kind: 'dependency', label: 'Telescopes first' },
        ],
      },
      kodak: {
        date: '1975',
        title: 'The first digital camera',
        account:
          'Steven Sasson at Kodak built a prototype that recorded a 0.01-megapixel image to cassette tape in 23 seconds.',
        inherited: 'A CCD sensor and parts from Kodak’s shelves.',
        enabled: 'Proof of concept; Kodak stayed focused on film.',
        links: [
          source(
            'IEEE ETHW · first digital camera',
            'https://ethw.org/Milestones:Handheld_Digital_Camera,_1975',
          ),
        ],
        edges: [
          { to: 'ccd', kind: 'dependency', label: 'Uses a CCD' },
          { to: 'film', kind: 'parallel', label: 'The incumbent' },
        ],
      },
      film: {
        date: '1880s–2000s',
        title: 'The film business',
        account:
          'Roll film made photography popular and profitable. Its makers were slow to move to digital, and Kodak filed for bankruptcy in 2012.',
        inherited: 'Silver-halide chemistry.',
        enabled: 'A century of photography and a cautionary business story.',
        links: [
          source(
            'Library of Congress · Eastman and the Kodak camera',
            'https://www.loc.gov/item/today-in-history/september-04/',
          ),
        ],
        edges: [{ to: 'kodak', kind: 'parallel', label: 'Digital rival' }],
        branch: 'parallel',
      },
      astronomy: {
        date: '1976 onward',
        title: 'CCDs in astronomy',
        account:
          'Astronomers adopted CCDs because they record most incoming photons, far more than film. Hubble’s cameras used them.',
        inherited: 'Early CCD sensors.',
        enabled: 'Faint-object astronomy and investment in better sensors.',
        links: [
          source(
            'NASA · Hubble’s instruments',
            'https://science.nasa.gov/mission/hubble/observatory/design/instruments/',
          ),
        ],
        edges: [
          { to: 'ccd', kind: 'dependency', label: 'Same sensor' },
          { to: 'cmos', kind: 'parallel', label: 'Cheaper rival' },
        ],
      },
      cmos: {
        date: '1990s',
        title: 'CMOS active-pixel sensors',
        account:
          'Eric Fossum’s team at NASA’s Jet Propulsion Laboratory developed CMOS sensors with an amplifier in each pixel, built on standard chip processes.',
        inherited: 'CCD imaging and mainstream CMOS manufacturing.',
        enabled: 'Low-power, cheap cameras on a single chip.',
        links: [
          source('NASA Spinoff · CMOS image sensors', 'https://spinoff.nasa.gov/Spinoff2017/cg_1.html'),
        ],
        edges: [
          { to: 'astronomy', kind: 'parallel', label: 'CCD’s successor' },
          { to: 'phone', kind: 'dependency', label: 'Into phones' },
        ],
      },
      card: {
        date: '1990s',
        title: 'Flash memory cards',
        account: 'Flash cards replaced tape and floppy disks in cameras, storing hundreds of images.',
        inherited: 'NAND flash memory.',
        enabled: 'Instant review, deletion and transfer of photos.',
        links: [
          source(
            'Computer History Museum · flash memory',
            'https://www.computerhistory.org/siliconengine/timeline/',
          ),
        ],
        edges: [
          { to: 'ssd_nand', kind: 'dependency', label: 'NAND flash' },
          { to: 'phone', kind: 'dependency', label: 'Storage in phones' },
        ],
        branch: 'side branch',
      },
      phone: {
        date: '2000s onward',
        title: 'Cameras in every phone',
        account:
          'Camera phones appeared around 2000. Within a decade, most photos were taken on phones, processed by software.',
        inherited: 'CMOS sensors, flash storage and mobile processors.',
        enabled: 'Billions of cameras and computational photography.',
        links: [
          source(
            'Science Museum Group · camera phone',
            'https://collection.sciencemuseumgroup.org.uk/search?q=camera%20phone',
          ),
        ],
        edges: [
          { to: 'cmos', kind: 'dependency', label: 'CMOS sensor' },
          { to: 'card', kind: 'dependency', label: 'Flash storage' },
        ],
      },
    },
  },
  {
    key: 'atomic-clocks',
    name: 'Atomic clocks',
    collection: 'instruments',
    question: 'How did atoms replace the Earth’s spin as the world’s timekeeper?',
    summary:
      'Atoms absorb radiation at exact frequencies that never wear out. Locking an oscillator to them created clocks stable enough to redefine the second and run GPS.',
    trunk: ['ammonia', 'cesium', 'second', 'fountain', 'optical'],
    nodes: {
      quartz: {
        date: '1927',
        title: 'Quartz clocks',
        account:
          'Bell Labs’ Warren Marrison built a clock controlled by a vibrating quartz crystal, far steadier than pendulums.',
        inherited: 'Piezoelectric quartz oscillators from radio.',
        enabled: 'Precise oscillators that atomic clocks would correct.',
        links: [
          nist(
            'a walk through time: quartz clocks',
            'https://www.nist.gov/pml/time-and-frequency-division/popular-links/walk-through-time/walk-through-time-revolution',
          ),
        ],
        edges: [{ to: 'ammonia', kind: 'dependency', label: 'Atoms to steer it' }],
        branch: 'side branch',
      },
      ammonia: {
        date: '1949',
        title: 'The ammonia clock',
        account:
          'The U.S. National Bureau of Standards built the first atomic clock, using a microwave absorption line of ammonia.',
        inherited: 'Microwave spectroscopy and wartime radar electronics.',
        enabled: 'Proof that atoms could regulate a clock.',
        links: [
          nist(
            'the first atomic clock',
            'https://www.nist.gov/pml/time-and-frequency-division/time-services/brief-history-atomic-clocks-nist',
          ),
        ],
        edges: [
          { to: 'quartz', kind: 'dependency', label: 'Steers quartz' },
          { to: 'cesium', kind: 'dependency', label: 'Better atom' },
        ],
      },
      cesium: {
        date: '1955',
        title: 'The caesium standard',
        account:
          'Louis Essen and Jack Parry at Britain’s National Physical Laboratory built the first accurate caesium-beam clock.',
        inherited: 'Atomic-beam methods from Isidor Rabi’s lab.',
        enabled: 'Timekeeping more stable than the Earth’s rotation.',
        links: [
          source(
            'National Physical Laboratory · the first caesium clock',
            'https://www.npl.co.uk/about-us/history/timeline',
          ),
        ],
        edges: [
          { to: 'ammonia', kind: 'dependency', label: 'After ammonia' },
          { to: 'second', kind: 'dependency', label: 'Redefine the second' },
          { to: 'gps_clocks', kind: 'dependency', label: 'Into satellites' },
        ],
      },
      second: {
        date: '1967',
        title: 'The second redefined',
        account:
          'The General Conference on Weights and Measures defined the second as 9,192,631,770 cycles of caesium radiation.',
        inherited: 'Caesium clocks.',
        enabled: 'International Atomic Time and coordinated time signals.',
        links: [source('BIPM · the second', 'https://www.bipm.org/en/si-base-units/second')],
        edges: [
          { to: 'cesium', kind: 'dependency', label: 'Caesium definition' },
          { to: 'leap', kind: 'influence', label: 'Leap seconds' },
          { to: 'fountain', kind: 'dependency', label: 'More precise' },
        ],
      },
      leap: {
        date: '1972 onward',
        title: 'Leap seconds',
        account:
          'Atomic time drifts from the Earth’s irregular rotation, so leap seconds were added to UTC. In 2022, standards bodies voted to stop them by 2035.',
        inherited: 'Two timescales: atoms and astronomy.',
        enabled: 'Headaches for computer systems that led to the decision to drop them.',
        links: [source('BIPM · resolution on UTC (2022)', 'https://www.bipm.org/en/cgpm-2022/resolution-4')],
        edges: [{ to: 'second', kind: 'influence', label: 'Atomic vs Earth time' }],
        branch: 'side branch',
      },
      fountain: {
        date: '1990s',
        title: 'Laser-cooled fountains',
        account:
          'Laser cooling slowed atoms so they could be tossed upward and observed longer. Caesium fountain clocks now realise the second.',
        inherited: 'Laser cooling, recognised by the 1997 Nobel Prize.',
        enabled: 'Errors around a second in hundreds of millions of years.',
        links: [
          nist(
            'NIST-F2 atomic clock',
            'https://www.nist.gov/pml/time-and-frequency-division/time-services/brief-history-atomic-clocks-nist',
          ),
        ],
        edges: [
          { to: 'second', kind: 'dependency', label: 'Realises the second' },
          { to: 'optical', kind: 'dependency', label: 'Light, not microwaves' },
        ],
      },
      optical: {
        date: '2000s onward',
        title: 'Optical clocks',
        account:
          'Optical clocks use atoms that tick at light frequencies. Frequency combs made it possible to count those ticks.',
        inherited: 'Laser cooling and the optical frequency comb (Nobel Prize 2005).',
        enabled:
          'Clocks precise enough to sense height differences through relativity, and a likely future redefinition of the second.',
        links: [
          nist(
            'optical atomic clocks',
            'https://www.nist.gov/news-events/news/2014/02/new-era-atomic-clocks',
          ),
        ],
        edges: [
          { to: 'fountain', kind: 'dependency', label: 'After fountains' },
          { to: 'gps_timing', kind: 'influence', label: 'Future timing' },
        ],
      },
    },
  },
  {
    key: 'electron-microscopes',
    name: 'Electron microscopes',
    collection: 'instruments',
    question: 'How did scientists learn to see things smaller than light can show?',
    summary:
      'Light microscopes cannot resolve detail much finer than its wavelength. Electrons have far shorter wavelengths, and magnetic lenses can focus them.',
    trunk: ['wave', 'tem', 'commercial', 'sem', 'cryo'],
    nodes: {
      wave: {
        date: '1924–1927',
        title: 'Electrons as waves',
        account:
          'Louis de Broglie proposed that particles have wavelengths; experiments in 1927 confirmed electrons diffract like waves.',
        inherited: 'Quantum theory.',
        enabled: 'The idea of imaging with electron waves far shorter than light.',
        links: [
          source(
            'Nobel Prize in Physics 1929 · de Broglie',
            'https://www.nobelprize.org/prizes/physics/1929/summary/',
          ),
        ],
        edges: [{ to: 'tem', kind: 'dependency', label: 'Image with electrons' }],
      },
      tem: {
        date: '1931–1933',
        title: 'The first electron microscope',
        account:
          'Ernst Ruska and Max Knoll built a transmission electron microscope with magnetic lenses; by 1933 it beat light microscopes.',
        inherited: 'Electron optics and magnetic lens research.',
        enabled: 'Images of viruses, cells and materials at new scales.',
        links: [
          source(
            'Nobel Prize in Physics 1986 · Ruska',
            'https://www.nobelprize.org/prizes/physics/1986/ruska/facts/',
          ),
        ],
        edges: [
          { to: 'wave', kind: 'dependency', label: 'Electron waves' },
          { to: 'commercial', kind: 'dependency', label: 'Sell it' },
        ],
      },
      commercial: {
        date: '1939',
        title: 'Commercial instruments',
        account: 'Siemens began selling transmission electron microscopes, bringing them to laboratories.',
        inherited: 'Ruska’s design.',
        enabled: 'Virus imaging and materials science across many labs.',
        links: [
          source(
            'Nobel Prize in Physics 1986 · Ruska',
            'https://www.nobelprize.org/prizes/physics/1986/ruska/facts/',
          ),
        ],
        edges: [
          { to: 'tem', kind: 'dependency', label: 'Ruska’s design' },
          { to: 'sem', kind: 'parallel', label: 'Scan the surface' },
        ],
      },
      sem: {
        date: '1965',
        title: 'Scanning electron microscopes',
        account:
          'The first commercial SEM, Cambridge Instrument’s Stereoscan, scanned a beam over a surface to build 3D-looking images.',
        inherited: 'Research at Cambridge University by Charles Oatley’s group.',
        enabled: 'Surface imaging for biology, industry and chip inspection.',
        links: [
          source(
            'Microscopy Today · the commercial SEM at 50 (2015)',
            'https://doi.org/10.1017/S1551929515000899',
          ),
        ],
        edges: [
          { to: 'commercial', kind: 'parallel', label: 'Another approach' },
          { to: 'microprocessors_scaling', kind: 'influence', label: 'Inspecting chips' },
          { to: 'cryo', kind: 'dependency', label: 'Next: proteins' },
        ],
      },
      stm: {
        date: '1981',
        title: 'Scanning tunnelling microscope',
        account:
          'Gerd Binnig and Heinrich Rohrer at IBM imaged individual atoms by measuring a tunnelling current from a sharp tip.',
        inherited: 'Quantum tunnelling and precise piezo positioning.',
        enabled: 'Atomic-scale surface imaging and the atomic force microscope.',
        links: [
          source(
            'Nobel Prize in Physics 1986 · Binnig and Rohrer',
            'https://www.nobelprize.org/prizes/physics/1986/summary/',
          ),
        ],
        edges: [{ to: 'sem', kind: 'parallel', label: 'No electron beam' }],
        branch: 'parallel',
      },
      xray: {
        date: '1950s onward',
        title: 'X-ray crystallography',
        account:
          'For decades, protein structures came mainly from crystals scattering X-rays. Many proteins would not crystallise.',
        inherited: 'X-ray diffraction.',
        enabled: 'Thousands of structures, and a gap cryo-EM later filled.',
        links: [
          source(
            'Nobel Prize in Chemistry 1962 · Perutz and Kendrew',
            'https://www.nobelprize.org/prizes/chemistry/1962/summary/',
          ),
        ],
        edges: [{ to: 'cryo', kind: 'parallel', label: 'Rival method' }],
        branch: 'parallel',
      },
      cryo: {
        date: '1975–2013',
        title: 'Cryo-electron microscopy',
        account:
          'Freezing samples in glass-like ice and averaging many images let electron microscopes resolve proteins near atomic detail.',
        inherited: 'Transmission microscopes, image processing and new electron detectors.',
        enabled: 'Structures of molecules that would not crystallise, recognised by the 2017 Nobel Prize.',
        links: [
          source(
            'Nobel Prize in Chemistry 2017',
            'https://www.nobelprize.org/prizes/chemistry/2017/summary/',
          ),
        ],
        edges: [
          { to: 'sem', kind: 'dependency', label: 'Electron imaging' },
          { to: 'xray', kind: 'parallel', label: 'Versus crystals' },
          { to: 'stm', kind: 'parallel', label: 'Atom imaging' },
        ],
      },
    },
  },
  {
    key: 'grav-waves',
    name: 'Gravitational-wave detectors',
    collection: 'instruments',
    question: 'How did physicists learn to measure a change smaller than a proton?',
    summary:
      'Einstein predicted ripples in spacetime but thought them too faint to detect. Indirect evidence came from a pulsar; laser interferometers four kilometres long finally caught one.',
    trunk: ['einstein', 'binary', 'interferometer', 'ligo', 'gw150914'],
    nodes: {
      einstein: {
        date: '1916',
        title: 'A prediction',
        account:
          'Albert Einstein derived gravitational waves from general relativity, while doubting they could ever be measured.',
        inherited: 'General relativity.',
        enabled: 'A target that took a century to reach.',
        links: [
          source('LIGO · what are gravitational waves?', 'https://www.ligo.caltech.edu/page/what-are-gw'),
        ],
        edges: [
          { to: 'binary', kind: 'dependency', label: 'Indirect evidence' },
          { to: 'weber', kind: 'dependency', label: 'First attempt' },
        ],
      },
      weber: {
        date: '1969',
        title: 'Weber bars',
        account:
          'Joseph Weber reported signals in aluminium bar detectors. Other groups could not reproduce them.',
        inherited: 'Resonant-mass detection.',
        enabled: 'A field of experimental gravitational-wave physics, and a lesson in replication.',
        links: [
          source(
            'American Physical Society · Weber’s claim',
            'https://www.aps.org/archives/publications/apsnews/201608/physicshistory.cfm',
          ),
        ],
        edges: [
          { to: 'einstein', kind: 'dependency', label: 'Testing the prediction' },
          { to: 'interferometer', kind: 'parallel', label: 'Better approach' },
        ],
        branch: 'false start',
      },
      binary: {
        date: '1974',
        title: 'The binary pulsar',
        account:
          'Russell Hulse and Joseph Taylor found a pulsar in a binary system whose orbit shrinks exactly as gravitational-wave emission predicts.',
        inherited: 'Radio astronomy and pulsar timing.',
        enabled: 'Indirect proof that gravitational waves exist, recognised with the 1993 Nobel Prize.',
        links: [
          source('Nobel Prize in Physics 1993', 'https://www.nobelprize.org/prizes/physics/1993/summary/'),
        ],
        edges: [
          { to: 'einstein', kind: 'dependency', label: 'Confirms prediction' },
          { to: 'interferometer', kind: 'influence', label: 'Worth the effort' },
        ],
      },
      interferometer: {
        date: '1970s',
        title: 'Laser interferometer designs',
        account:
          'Rainer Weiss analysed a laser interferometer that could detect tiny changes in arm length and the noise sources it must beat.',
        inherited: 'Michelson’s interferometer and the laser.',
        enabled: 'The blueprint for LIGO.',
        links: [
          source('Nobel Prize in Physics 2017', 'https://www.nobelprize.org/prizes/physics/2017/summary/'),
        ],
        edges: [
          { to: 'weber', kind: 'parallel', label: 'Replaces bars' },
          { to: 'ligo', kind: 'dependency', label: 'Build it' },
        ],
      },
      ligo: {
        date: '1990s–2015',
        title: 'LIGO and Advanced LIGO',
        account:
          'Two 4-kilometre detectors were built in Washington and Louisiana. Upgrades installed for 2015 made them sensitive enough.',
        inherited: 'Interferometer designs and NSF funding.',
        enabled: 'Detection of signals that change arm lengths by far less than a proton’s width.',
        links: [source('LIGO · about the detectors', 'https://www.ligo.caltech.edu/page/ligo-detectors')],
        edges: [
          { to: 'interferometer', kind: 'dependency', label: 'The blueprint' },
          { to: 'gw150914', kind: 'dependency', label: 'First detection' },
          { to: 'atomic-clocks_optical', kind: 'parallel', label: 'Precision sibling' },
        ],
      },
      gw150914: {
        date: '2015',
        title: 'First detection',
        account:
          'On September 14, 2015, both LIGO detectors recorded waves from two black holes merging about 1.3 billion light-years away.',
        inherited: 'Advanced LIGO sensitivity.',
        enabled: 'Gravitational-wave astronomy, including neutron-star mergers seen with telescopes in 2017.',
        links: [
          source(
            'Abbott et al. · Physical Review Letters (2016)',
            'https://doi.org/10.1103/PhysRevLett.116.061102',
          ),
        ],
        edges: [
          { to: 'ligo', kind: 'dependency', label: 'Two detectors' },
          { to: 'multi', kind: 'dependency', label: 'Light and waves' },
        ],
      },
      multi: {
        date: '2017',
        title: 'Multi-messenger astronomy',
        account:
          'GW170817, a neutron-star merger, was detected in gravitational waves and then observed by telescopes across the spectrum.',
        inherited: 'LIGO, Virgo and global telescope networks.',
        enabled: 'Evidence that such mergers forge heavy elements like gold.',
        links: [
          source(
            'NSF · LIGO and Virgo detect neutron-star smash-up',
            'https://www.ligo.caltech.edu/news/ligo20171016',
          ),
        ],
        edges: [{ to: 'gw150914', kind: 'dependency', label: 'After the first' }],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'weather-radar',
    name: 'Weather radar',
    collection: 'instruments',
    question: 'How did a wartime nuisance become the forecaster’s best tool for storms?',
    summary:
      'Rain cluttered wartime radar screens. Meteorologists turned that clutter into data, and Doppler radar let them see the wind inside storms.',
    trunk: ['wartime', 'wsr57', 'doppler', 'nexrad', 'dualpol'],
    nodes: {
      wartime: {
        date: '1940s',
        title: 'Rain on the radar screen',
        account:
          'Wartime radar operators found that rain produced echoes, obscuring aircraft. Some saw an opportunity to track weather.',
        inherited: 'Military microwave radar.',
        enabled: 'The first radar meteorology.',
        links: [source('NOAA NSSL · history of weather radar', 'https://www.nssl.noaa.gov/tools/radar/')],
        edges: [{ to: 'wsr57', kind: 'dependency', label: 'Purpose-built radar' }],
      },
      wsr57: {
        date: '1957',
        title: 'A national radar network',
        account:
          'The Weather Bureau installed WSR-57 radars across the U.S., mainly for hurricanes and severe storms.',
        inherited: 'Surplus military radar experience.',
        enabled: 'Routine storm tracking, but not the winds within them.',
        links: [source('NOAA · history of the National Weather Service', 'https://www.weather.gov/timeline')],
        edges: [
          { to: 'wartime', kind: 'dependency', label: 'Radar heritage' },
          { to: 'doppler', kind: 'dependency', label: 'Add motion' },
          { to: 'aviation-weather_radar', kind: 'parallel', label: 'For pilots too' },
        ],
      },
      doppler: {
        date: '1970s',
        title: 'Doppler radar research',
        account:
          'Researchers at the National Severe Storms Laboratory used Doppler radar to measure air moving toward or away from the antenna and saw tornado rotation.',
        inherited: 'Radar and the Doppler effect.',
        enabled: 'Detecting rotation and wind shear inside storms.',
        links: [source('NOAA NSSL · Doppler radar', 'https://www.nssl.noaa.gov/tools/radar/')],
        edges: [
          { to: 'wsr57', kind: 'dependency', label: 'Upgrade radar' },
          { to: 'nexrad', kind: 'dependency', label: 'Nationwide' },
          { to: 'aviation-weather_microburst', kind: 'dependency', label: 'Spotted microbursts' },
        ],
      },
      nexrad: {
        date: '1990s',
        title: 'NEXRAD',
        account:
          'About 160 WSR-88D Doppler radars were installed across the U.S., the backbone of today’s warnings.',
        inherited: 'Doppler research and computing.',
        enabled: 'Longer tornado warning lead times and public radar maps.',
        links: [
          source(
            'NOAA NCEI · NEXRAD',
            'https://www.ncei.noaa.gov/products/radar/next-generation-weather-radar',
          ),
        ],
        edges: [
          { to: 'doppler', kind: 'dependency', label: 'Doppler network' },
          { to: 'dualpol', kind: 'dependency', label: 'Upgrade' },
        ],
      },
      dualpol: {
        date: '2011–2013',
        title: 'Dual polarisation',
        account:
          'NEXRAD radars were upgraded to send horizontal and vertical pulses, revealing the shape of what they hit.',
        inherited: 'NEXRAD and polarimetric research.',
        enabled: 'Telling rain from hail and snow, and spotting tornado debris.',
        links: [source('NOAA NWS · dual-polarization radar', 'https://www.weather.gov/news/130425-dualpol')],
        edges: [{ to: 'nexrad', kind: 'dependency', label: 'Upgraded NEXRAD' }],
      },
      satellite: {
        date: '1960 onward',
        title: 'Weather satellites',
        account: 'TIROS-1 began imaging clouds from orbit in 1960, covering oceans radar cannot reach.',
        inherited: 'Rockets and television cameras.',
        enabled: 'A global view that complements local radar.',
        links: [source('NASA · TIROS', 'https://science.nasa.gov/mission/tiros/')],
        edges: [{ to: 'nexrad', kind: 'parallel', label: 'View from above' }],
        branch: 'parallel',
      },
      phased: {
        date: '2000s onward',
        title: 'Phased-array radar',
        account: 'Researchers are testing electronically steered radars that scan storms in under a minute.',
        inherited: 'Military phased-array radar.',
        enabled: 'Potentially faster warnings than rotating dishes.',
        links: [source('NOAA NSSL · phased array radar', 'https://www.nssl.noaa.gov/tools/radar/mpar/')],
        edges: [{ to: 'dualpol', kind: 'parallel', label: 'Next generation' }],
        branch: 'side branch',
      },
    },
  },
];
