import { source } from '../page.js';
import type { Tree } from './types.js';

const nobel2009 = source(
  'Nobel Prize in Physics 2009 · Charles Kao',
  'https://www.nobelprize.org/prizes/physics/2009/kao/facts/',
);

export const COMMS_TREES: readonly Tree[] = [
  {
    key: 'fiber',
    name: 'Fibre optics',
    collection: 'comms',
    question: 'How did glass threads come to carry most of the world’s data?',
    summary:
      'Light can be guided along glass, but early glass absorbed it within metres. Purer glass, lasers and optical amplifiers turned fibre into the backbone of the internet.',
    trunk: ['guiding', 'kao', 'corning', 'laser', 'edfa'],
    nodes: {
      guiding: {
        date: '1840s',
        title: 'Light guided by water',
        account:
          'Daniel Colladon and Jacques Babinet showed light could follow a curved jet of water by total internal reflection.',
        inherited: 'Optics of refraction.',
        enabled: 'The principle behind every optical fibre.',
        links: [source('Optica · history of fibre optics', 'https://www.optica.org/history/')],
        edges: [{ to: 'kao', kind: 'influence', label: 'Same principle' }],
      },
      photophone: {
        date: '1880',
        title: 'The photophone',
        account:
          'Alexander Graham Bell transmitted speech on a beam of sunlight. Weather and obstacles made it impractical.',
        inherited: 'The telephone and selenium light sensors.',
        enabled: 'An early proof that light could carry speech, revived only with guided fibre.',
        links: [
          source(
            'Library of Congress · Bell papers, photophone',
            'https://www.loc.gov/collections/alexander-graham-bell-papers/',
          ),
        ],
        edges: [{ to: 'kao', kind: 'parallel', label: 'Guided instead' }],
        branch: 'false start',
      },
      kao: {
        date: '1966',
        title: 'Glass could be clear enough',
        account:
          'Charles Kao and George Hockham showed losses in glass came from impurities, and that purified silica could carry light for kilometres.',
        inherited: 'Total internal reflection and telecom demand.',
        enabled: 'A clear target for glassmakers: loss below 20 decibels per kilometre.',
        links: [nobel2009],
        edges: [
          { to: 'guiding', kind: 'influence', label: 'Old principle' },
          { to: 'corning', kind: 'dependency', label: 'Make the glass' },
          { to: 'photophone', kind: 'parallel', label: 'Free-space light' },
        ],
      },
      corning: {
        date: '1970',
        title: 'Low-loss fibre',
        account:
          'Robert Maurer, Donald Keck and Peter Schultz at Corning made fibre with loss below 20 dB/km.',
        inherited: 'Kao’s analysis and vapour-deposition glass chemistry.',
        enabled: 'Practical fibre links for telephone networks.',
        links: [
          source(
            'Corning · the invention of low-loss optical fibre',
            'https://www.corning.com/worldwide/en/innovation/the-glass-age/science-of-glass/how-it-works-optical-fiber.html',
          ),
        ],
        edges: [
          { to: 'kao', kind: 'dependency', label: 'Kao’s target' },
          { to: 'laser', kind: 'dependency', label: 'A light source' },
        ],
      },
      laser: {
        date: '1970s',
        title: 'Semiconductor lasers',
        account:
          'Room-temperature semiconductor lasers gave a tiny, fast-switching light source to couple into fibre.',
        inherited: 'Laser physics and III–V semiconductors.',
        enabled: 'High-speed digital signals sent as pulses of light.',
        links: [
          source(
            'Nobel Prize in Physics 2000 · heterostructures',
            'https://www.nobelprize.org/prizes/physics/2000/summary/',
          ),
        ],
        edges: [
          { to: 'corning', kind: 'dependency', label: 'Into the fibre' },
          { to: 'edfa', kind: 'dependency', label: 'Boost the light' },
        ],
      },
      edfa: {
        date: 'Late 1980s',
        title: 'Optical amplifiers',
        account:
          'Erbium-doped fibre amplifiers boosted light directly, without converting it to electricity at each repeater.',
        inherited: 'Doped fibres and pump lasers.',
        enabled: 'Many wavelengths on one fibre and cheap transoceanic cables.',
        links: [source('Optica · erbium-doped fibre amplifier', 'https://www.optica.org/history/')],
        edges: [
          { to: 'laser', kind: 'dependency', label: 'Pump lasers' },
          { to: 'tat8', kind: 'dependency', label: 'Under the ocean' },
        ],
      },
      tat8: {
        date: '1988',
        title: 'Fibre across the Atlantic',
        account: 'TAT-8 became the first transatlantic telephone cable to use optical fibre.',
        inherited: 'Low-loss fibre and undersea cable engineering.',
        enabled: 'Cheap intercontinental capacity; most internet traffic now travels on undersea fibre.',
        links: [
          source(
            'IEEE ETHW · TAT-8 milestone',
            'https://ethw.org/Milestone-Proposal:Trans-Atlantic_Telephone_Fiber-optic_Submarine_Cable_%28TAT-8%29_-_1988',
          ),
        ],
        edges: [
          { to: 'edfa', kind: 'parallel', label: 'Later cables amplify' },
          { to: 'packet-switching_internet', kind: 'dependency', label: 'Carries the internet' },
        ],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'web',
    name: 'The World Wide Web',
    collection: 'comms',
    question: 'How did a physicist’s document system become the way most people use the internet?',
    summary:
      'Hypertext ideas met the internet at CERN. A free, simple standard and a graphical browser let anyone publish and read.',
    trunk: ['hypertext', 'proposal', 'www', 'mosaic', 'free'],
    nodes: {
      hypertext: {
        date: '1945–1965',
        title: 'Hypertext ideas',
        account: 'Vannevar Bush imagined linked documents in 1945; Ted Nelson coined “hypertext” in 1965.',
        inherited: 'Library science and early computing.',
        enabled: 'The idea of navigating information by links.',
        links: [source('Nelson · ACM conference paper (1965)', 'https://doi.org/10.1145/800197.806036')],
        edges: [
          { to: 'proposal', kind: 'influence', label: 'Links between pages' },
          { to: 'gopher', kind: 'parallel', label: 'A menu rival' },
        ],
      },
      proposal: {
        date: '1989',
        title: '“Information Management: A Proposal”',
        account:
          'Tim Berners-Lee proposed a linked information system for CERN’s scattered documentation. His manager wrote “vague but exciting”.',
        inherited: 'Hypertext concepts and the internet already linking labs.',
        enabled: 'URLs, HTTP and HTML as simple shared standards.',
        links: [source('W3C · the original proposal', 'https://www.w3.org/History/1989/proposal.html')],
        edges: [
          { to: 'hypertext', kind: 'influence', label: 'Hypertext roots' },
          { to: 'www', kind: 'dependency', label: 'Build it' },
          { to: 'packet-switching_internet', kind: 'dependency', label: 'Runs on the internet' },
        ],
      },
      www: {
        date: '1990–1991',
        title: 'The first website',
        account:
          'Berners-Lee wrote the first web server and browser at CERN and put the first website online.',
        inherited: 'The proposal and a NeXT computer.',
        enabled: 'A working system other labs could copy.',
        links: [
          source(
            'CERN · the birth of the Web',
            'https://home.cern/science/computing/the-birth-of-the-web/where-web-was-born/',
          ),
        ],
        edges: [
          { to: 'proposal', kind: 'dependency', label: 'From the proposal' },
          { to: 'mosaic', kind: 'dependency', label: 'Add images' },
        ],
      },
      gopher: {
        date: '1991',
        title: 'Gopher',
        account:
          'The University of Minnesota’s Gopher offered menu-based browsing of internet documents and was briefly more popular than the web.',
        inherited: 'Campus information systems.',
        enabled: 'Little lasting use after licensing fees were floated in 1993; the web’s free status won.',
        links: [
          source(
            'University of Minnesota · Gopher history',
            'https://www.minnpost.com/business/2016/08/rise-and-fall-gopher-protocol/',
          ),
        ],
        edges: [{ to: 'free', kind: 'parallel', label: 'Lost to the web' }],
        branch: 'false start',
      },
      mosaic: {
        date: '1993',
        title: 'Mosaic',
        account:
          'NCSA Mosaic displayed images inline with text and ran on popular computers, sparking public interest.',
        inherited: 'The web protocols.',
        enabled: 'Netscape, commercial browsers and the dot-com boom.',
        links: [
          source('NCSA · Mosaic', 'https://www.ncsa.illinois.edu/research/project-highlights/ncsa-mosaic/'),
        ],
        edges: [
          { to: 'www', kind: 'dependency', label: 'Same protocols' },
          { to: 'gui_mac', kind: 'influence', label: 'Point and click' },
          { to: 'free', kind: 'parallel', label: 'Open standards' },
        ],
      },
      free: {
        date: '1993',
        title: 'Released royalty-free',
        account: 'CERN put the web software into the public domain, so anyone could use it without fees.',
        inherited: 'A working system at CERN.',
        enabled: 'Unrestricted growth; W3C followed in 1994 to coordinate standards.',
        links: [
          source('CERN Document Server · the web goes public domain', 'https://cds.cern.ch/record/1164399'),
        ],
        edges: [
          { to: 'gopher', kind: 'parallel', label: 'Why Gopher faded' },
          { to: 'public-key_tls', kind: 'dependency', label: 'Secure pages' },
        ],
      },
      browserwars: {
        date: '1995–2001',
        title: 'The browser wars',
        account:
          'Netscape and Microsoft competed with proprietary features, fragmenting how pages displayed.',
        inherited: 'Mosaic and commercial competition.',
        enabled: 'A push for web standards and, later, open-source browsers.',
        links: [source('W3C · about W3C history', 'https://www.w3.org/about/history/')],
        edges: [{ to: 'mosaic', kind: 'dependency', label: 'Descendants of Mosaic' }],
        branch: 'side branch',
      },
    },
  },
  {
    key: 'wifi',
    name: 'Wi-Fi',
    collection: 'comms',
    question: 'How did unlicensed radio become the default way devices get online?',
    summary:
      'Regulators opened junk radio bands for anyone to use. Spread-spectrum techniques let devices share them, and a common standard and logo made it universal.',
    trunk: ['aloha', 'ism', 'standard', 'ofdm', 'mimo'],
    nodes: {
      aloha: {
        date: '1971',
        title: 'ALOHAnet',
        account:
          'The University of Hawaii linked campuses by radio packets, using a simple rule: send, and retry later if packets collide.',
        inherited: 'Packet switching.',
        enabled: 'Random-access protocols, later used in Ethernet and Wi-Fi.',
        links: [
          source(
            'IEEE ETHW · ALOHAnet milestone',
            'https://ieeemilestones.ethw.org/Milestone-Proposal:ALOHANET_%28aka_ALOHA_System%29',
          ),
        ],
        edges: [
          { to: 'packet-switching_arpanet', kind: 'influence', label: 'Packets by radio' },
          { to: 'ism', kind: 'influence', label: 'Shared airwaves' },
        ],
      },
      ism: {
        date: '1985',
        title: 'Junk bands opened',
        account:
          'The U.S. FCC allowed unlicensed spread-spectrum communications in bands shared with microwave ovens and industrial equipment.',
        inherited: 'Spread-spectrum techniques from military radio.',
        enabled: 'Wireless products without a licence for every user.',
        links: [
          source(
            'eCFR · FCC Part 15 rules for unlicensed devices',
            'https://www.ecfr.gov/current/title-47/chapter-I/subchapter-A/part-15',
          ),
        ],
        edges: [
          { to: 'spread', kind: 'dependency', label: 'Spread spectrum' },
          { to: 'standard', kind: 'dependency', label: 'One standard' },
        ],
      },
      spread: {
        date: '1942',
        title: 'Frequency hopping',
        account:
          'Hedy Lamarr and George Antheil patented a frequency-hopping scheme to keep torpedo guidance from being jammed.',
        inherited: 'Radio control and piano-roll timing.',
        enabled: 'A widely cited early form of spread spectrum; later systems developed it independently.',
        links: [source('Google Patents · US2292387', 'https://patents.google.com/patent/US2292387A')],
        edges: [{ to: 'ism', kind: 'influence', label: 'Spread spectrum' }],
        branch: 'side branch',
      },
      standard: {
        date: '1997–1999',
        title: 'IEEE 802.11 and the Wi-Fi brand',
        account:
          'IEEE published the 802.11 wireless LAN standard. Its 1999 802.11b version and the Wi-Fi certification brand made products interoperable.',
        inherited: 'Unlicensed bands and Ethernet-style networking.',
        enabled: 'Laptops that connect to any certified access point.',
        links: [source('IEEE · 802.11 working group', 'https://www.ieee802.org/11/')],
        edges: [
          { to: 'ism', kind: 'dependency', label: 'Uses ISM bands' },
          { to: 'ofdm', kind: 'dependency', label: 'Go faster' },
          { to: 'hiperlan', kind: 'parallel', label: 'European rival' },
        ],
      },
      hiperlan: {
        date: '1990s',
        title: 'HiperLAN',
        account:
          'Europe developed HiperLAN as a competing wireless LAN standard. It saw little adoption next to 802.11.',
        inherited: 'Similar radio research.',
        enabled: 'Ideas that fed into later 802.11a work in the 5 GHz band.',
        links: [source('IEEE · 802.11 working group (the standard that won)', 'https://www.ieee802.org/11/')],
        edges: [{ to: 'standard', kind: 'parallel', label: 'Lost to 802.11' }],
        branch: 'false start',
      },
      ofdm: {
        date: '1999–2003',
        title: 'OFDM',
        account:
          'Orthogonal frequency-division multiplexing split data across many narrow subcarriers, resisting echoes indoors. It powered 802.11a and g.',
        inherited: 'Signal-processing research, including CSIRO’s wireless LAN work.',
        enabled: 'Tens of megabits per second wirelessly.',
        links: [
          source(
            'CSIRO · the invention of fast Wi-Fi',
            'https://www.csiro.au/en/research/technology-space/it/wireless-lan',
          ),
        ],
        edges: [
          { to: 'standard', kind: 'dependency', label: 'Same standard family' },
          { to: 'mimo', kind: 'dependency', label: 'Add antennas' },
        ],
      },
      mimo: {
        date: '2009 onward',
        title: 'Multiple antennas',
        account:
          'MIMO used several antennas to send parallel streams. Later versions served multiple devices at once.',
        inherited: 'OFDM and cheap radio chips.',
        enabled: 'Gigabit home Wi-Fi.',
        links: [source('Wi-Fi Alliance · Wi-Fi generations', 'https://www.wi-fi.org/discover-wi-fi')],
        edges: [{ to: 'ofdm', kind: 'dependency', label: 'Built on OFDM' }],
      },
    },
  },
  {
    key: 'digital-audio',
    name: 'Digital audio',
    collection: 'comms',
    question: 'How did sound become numbers, and then small enough to stream?',
    summary:
      'Sampling theory showed how to turn a wave into numbers without losing it. Pulse-code modulation, the CD and perceptual compression made digital sound cheap, then portable.',
    trunk: ['sampling', 'pcm', 'cd', 'mp3', 'stream'],
    nodes: {
      sampling: {
        date: '1928–1949',
        title: 'The sampling theorem',
        account:
          'Harry Nyquist and later Claude Shannon showed a signal can be rebuilt from samples taken at more than twice its highest frequency.',
        inherited: 'Telegraph and telephone engineering.',
        enabled: 'A rule for how often to measure sound.',
        links: [
          source(
            'Shannon · Communication in the presence of noise (1949)',
            'https://doi.org/10.1109/JRPROC.1949.232969',
          ),
        ],
        edges: [{ to: 'pcm', kind: 'dependency', label: 'Encode samples' }],
      },
      pcm: {
        date: '1937 onward',
        title: 'Pulse-code modulation',
        account:
          'Alec Reeves patented sending speech as coded pulses. Telephone networks later used PCM to carry calls digitally.',
        inherited: 'Sampling theory and pulse circuits.',
        enabled: 'Digital telephony and noise-free copies.',
        links: [source('IEEE ETHW · pulse-code modulation', 'https://ethw.org/Pulse_Code_Modulation')],
        edges: [
          { to: 'sampling', kind: 'dependency', label: 'Uses sampling' },
          { to: 'cd', kind: 'dependency', label: 'Store it' },
        ],
      },
      cd: {
        date: '1982',
        title: 'The compact disc',
        account: 'Philips and Sony launched the CD: 16-bit samples at 44.1 kHz, read by a laser.',
        inherited: 'PCM, laser optics and error-correcting codes.',
        enabled: 'Digital music at home, and a standard format later ripped to computers.',
        links: [
          source(
            'IEEE ETHW · compact disc milestone',
            'https://ethw.org/Milestones:Compact_Disc_Audio_Player,_1979',
          ),
        ],
        edges: [
          { to: 'pcm', kind: 'dependency', label: 'PCM audio' },
          { to: 'mp3', kind: 'dependency', label: 'Shrink it' },
          { to: 'dcc', kind: 'parallel', label: 'Rival formats' },
        ],
      },
      dcc: {
        date: '1992',
        title: 'DCC and MiniDisc',
        account:
          'Philips’ Digital Compact Cassette and Sony’s MiniDisc offered recordable digital formats. DCC was dropped by 1996.',
        inherited: 'Early perceptual compression.',
        enabled: 'Little lasting mass use; computer files overtook them.',
        links: [source('Philips · company history', 'https://www.philips.com/a-w/about/our-history.html')],
        edges: [{ to: 'cd', kind: 'parallel', label: 'Alongside CDs' }],
        branch: 'false start',
      },
      mp3: {
        date: '1991–1995',
        title: 'MP3',
        account:
          'Researchers at Fraunhofer and partners developed MP3, which drops sounds the ear is unlikely to notice. Files shrank roughly tenfold.',
        inherited: 'Psychoacoustics and digital signal processing.',
        enabled: 'Music over modems, portable players and file sharing.',
        links: [
          source(
            'Fraunhofer IIS · the story of MP3',
            'https://www.iis.fraunhofer.de/en/ff/amm/consumer-electronics/mp3.html',
          ),
        ],
        edges: [
          { to: 'cd', kind: 'dependency', label: 'Ripped from CDs' },
          { to: 'stream', kind: 'dependency', label: 'Then streaming' },
          { to: 'napster', kind: 'influence', label: 'File sharing' },
        ],
      },
      napster: {
        date: '1999–2001',
        title: 'Napster',
        account: 'Napster let millions swap MP3 files peer to peer before courts shut it down.',
        inherited: 'MP3 and home internet.',
        enabled: 'Pressure for legal digital music stores and services.',
        links: [
          source(
            'U.S. Courts · A&M Records v. Napster (9th Cir. 2001)',
            'https://law.justia.com/cases/federal/appellate-courts/F3/239/1004/636215/',
          ),
        ],
        edges: [{ to: 'stream', kind: 'influence', label: 'Pushed legal services' }],
        branch: 'side branch',
      },
      stream: {
        date: '2000s onward',
        title: 'Streaming',
        account:
          'Broadband and efficient codecs let services stream music on demand instead of selling files.',
        inherited: 'Compression and fast networks.',
        enabled: 'Streaming as the dominant way recorded music is heard.',
        links: [source('IFPI · Global Music Report', 'https://www.ifpi.org/resources/')],
        edges: [
          { to: 'mp3', kind: 'dependency', label: 'Compression' },
          { to: 'fiber_edfa', kind: 'dependency', label: 'Fast networks' },
        ],
      },
    },
  },
  {
    key: 'packet-switching',
    name: 'Packet switching',
    collection: 'comms',
    question: 'How did chopping messages into packets build the internet?',
    summary:
      'Telephone networks reserved a circuit for each call. Packet switching broke data into labelled pieces that share links, and TCP/IP let different networks join into one.',
    trunk: ['baran', 'davies', 'arpanet', 'tcpip', 'internet'],
    nodes: {
      baran: {
        date: '1960–1964',
        title: 'Distributed networks',
        account:
          'Paul Baran at RAND described a distributed network passing “message blocks”, designed to survive damage.',
        inherited: 'Cold War concerns about fragile phone networks.',
        enabled: 'The idea of routing small blocks around failures.',
        links: [
          source(
            'RAND · On Distributed Communications',
            'https://www.rand.org/pubs/research_memoranda/RM3420.html',
          ),
        ],
        edges: [
          { to: 'davies', kind: 'parallel', label: 'Independent idea' },
          { to: 'arpanet', kind: 'influence', label: 'Shaped ARPANET' },
        ],
      },
      davies: {
        date: '1965',
        title: 'Packets at NPL',
        account:
          'Donald Davies at Britain’s National Physical Laboratory independently proposed packet switching and coined the word “packet”.',
        inherited: 'Time-sharing computers and interactive use.',
        enabled: 'The NPL network and the name the field still uses.',
        links: [
          source(
            'National Physical Laboratory · packet switching',
            'https://www.npl.co.uk/about-us/history/famous/donald-davies',
          ),
        ],
        edges: [
          { to: 'baran', kind: 'parallel', label: 'Parallel invention' },
          { to: 'arpanet', kind: 'influence', label: 'Informed ARPANET' },
        ],
      },
      arpanet: {
        date: '1969',
        title: 'ARPANET',
        account:
          'The first ARPANET message went from UCLA to SRI in October 1969, between packet switches called IMPs.',
        inherited: 'Packet-switching designs and ARPA funding.',
        enabled: 'A working network and its email, file transfer and research community.',
        links: [source('UCLA · the first message', 'https://www.lk.cs.ucla.edu/internet_first_words.html')],
        edges: [
          { to: 'baran', kind: 'influence', label: 'Baran’s ideas' },
          { to: 'tcpip', kind: 'dependency', label: 'Join networks' },
          { to: 'cyclades', kind: 'parallel', label: 'French network' },
        ],
      },
      cyclades: {
        date: '1972–1981',
        title: 'CYCLADES',
        account:
          'Louis Pouzin’s French network made hosts responsible for reliable delivery, a design that influenced TCP. Funding ended in 1981.',
        inherited: 'Packet switching.',
        enabled: 'The end-to-end principle adopted by the internet.',
        links: [
          source(
            'Inria · Louis Pouzin and Cyclades',
            'https://www.inria.fr/en/louis-pouzin-cyclades-internet',
          ),
        ],
        edges: [{ to: 'tcpip', kind: 'influence', label: 'End-to-end design' }],
        branch: 'parallel',
      },
      tcpip: {
        date: '1974–1983',
        title: 'TCP/IP',
        account:
          'Vint Cerf and Bob Kahn designed TCP to connect different networks. ARPANET switched to TCP/IP on January 1, 1983.',
        inherited: 'ARPANET experience and CYCLADES ideas.',
        enabled: 'An internet of networks that anyone could join.',
        links: [
          source(
            'Cerf & Kahn · IEEE Trans. Communications (1974)',
            'https://doi.org/10.1109/TCOM.1974.1092259',
          ),
        ],
        edges: [
          { to: 'arpanet', kind: 'dependency', label: 'From ARPANET' },
          { to: 'internet', kind: 'dependency', label: 'Go public' },
          { to: 'osi', kind: 'parallel', label: 'The rival stack' },
        ],
      },
      osi: {
        date: '1980s',
        title: 'The OSI protocols',
        account:
          'International standards bodies backed the OSI protocol suite. TCP/IP, already running, won in practice.',
        inherited: 'Telecom standards processes.',
        enabled: 'The seven-layer model still used in teaching.',
        links: [
          source('ISO/IEC 7498-1 · the OSI reference model', 'https://www.iso.org/standard/20269.html'),
        ],
        edges: [{ to: 'tcpip', kind: 'parallel', label: 'Lost to TCP/IP' }],
        branch: 'false start',
      },
      internet: {
        date: '1990s',
        title: 'The public internet',
        account:
          'NSFNET carried academic traffic, then restrictions on commercial use were lifted and it was retired in 1995.',
        inherited: 'TCP/IP and university networks.',
        enabled: 'Commercial internet service, the web and everything built on it.',
        links: [
          source('NSF · NSFNET history', 'https://www.nsf.gov/about/history/nsf0050/internet/launch.htm'),
        ],
        edges: [
          { to: 'tcpip', kind: 'dependency', label: 'Runs on TCP/IP' },
          { to: 'web_www', kind: 'dependency', label: 'The web on top' },
        ],
      },
    },
  },
];
