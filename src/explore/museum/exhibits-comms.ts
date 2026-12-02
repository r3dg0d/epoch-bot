import { source } from '../page.js';
import type { Exhibit } from './types.js';

export const COMMS: readonly Exhibit[] = [
  {
    key: 'picturephone',
    gallery: 'comms',
    title: 'A face on the telephone',
    artifact: {
      name: 'Picturephone Mod I',
      creator: 'Bell Telephone Laboratories / AT&T',
      date: '1964 · New York World’s Fair',
      record: source(
        'Smithsonian · Bell Picturephone unit',
        'https://americanhistory.si.edu/collections/object/nmah_1347015',
      ),
    },
    vision:
      'Fairgoers tried a telephone with a small screen and camera, linked to callers at Disneyland. Bell expected seeing the person on a call to become as normal as hearing them.',
    question: {
      prompt: 'What would a family need to make a Picturephone call?',
      options: ['A dedicated video set and a special service', 'Software on a device they already owned'],
      answer: 0,
      explain:
        'Picturephone was a separate appliance on a separate, expensive service, bought for one purpose.',
    },
    arrived:
      'Video calling is ordinary: browsers and apps on phones and laptops make face-to-face calls, standardised for the web by WebRTC.',
    different:
      'It arrived as software riding on general-purpose computers and the internet, not as a dedicated telephone appliance.',
    assumption:
      'That people would buy a single-purpose device and a costly service to see each other. Video took off once it was a free feature of screens people already had.',
    outcome: [source('IETF · WebRTC overview (RFC 8825)', 'https://www.rfc-editor.org/rfc/rfc8825')],
  },
  {
    key: 'memex',
    art: 'memex',
    gallery: 'comms',
    title: 'The memex desk',
    artifact: {
      name: 'As We May Think (essay)',
      creator: 'Vannevar Bush',
      date: 'July 1945 · The Atlantic',
      record: source(
        'The Atlantic · As We May Think (1945)',
        'https://www.theatlantic.com/magazine/archive/1945/07/as-we-may-think/303881/',
      ),
    },
    vision:
      'Bush imagined a desk storing a library on microfilm, where a reader could link any two documents into “trails” and share them with others.',
    question: {
      prompt: 'What storage technology did the memex rely on?',
      options: ['Microfilm inside the desk', 'Magnetic disks on a network'],
      answer: 0,
      explain:
        'Bush extrapolated from the best storage he knew: dense microfilm, viewed through screens on the desk.',
    },
    arrived:
      'Linked documents, personal libraries and shared trails of references arrived as hypertext and the World Wide Web.',
    different:
      'The library lives on networked servers, not in a desk, and links are made by authors rather than each reader.',
    assumption:
      'That information would stay physical and local. Digital storage and networks made the library shared and remote.',
    outcome: [
      source(
        'CERN · the birth of the Web',
        'https://home.cern/science/computing/the-birth-of-the-web/where-web-was-born/',
      ),
    ],
  },
  {
    key: 'mundaneum',
    gallery: 'comms',
    title: 'A catalogue of everything',
    artifact: {
      name: 'Mundaneum card catalogue (Universal Bibliographic Repertory)',
      creator: 'Paul Otlet and Henri La Fontaine',
      date: '1895 onward',
      record: source('Mundaneum archives centre', 'https://www.mundaneum.org/en/'),
    },
    vision:
      'Two Belgian lawyers set out to index all published knowledge on standard index cards. Otlet later imagined people consulting it from home through screens and telephones.',
    question: {
      prompt: 'How did someone far away search the catalogue?',
      options: [
        'They sent a query; staff searched the cards and replied',
        'They searched it themselves on a screen',
      ],
      answer: 0,
      explain:
        'Remote queries arrived by post and telegraph; staff looked up the cards and posted answers back.',
    },
    arrived:
      'Search engines and online catalogues now let anyone query vast indexes, close to Otlet’s dream of remote access.',
    different:
      'The index was built automatically by software crawling the documents, not by people writing millions of cards by hand.',
    assumption:
      'That human classification could keep up with all knowledge. Automated indexing scaled where manual cataloguing could not.',
    outcome: [
      source(
        'UNESCO Memory of the World · Universal Bibliographic Repertory',
        'https://www.unesco.org/en/memory-world',
      ),
    ],
  },
  {
    key: 'xanadu',
    gallery: 'comms',
    title: 'Two-way links',
    artifact: {
      name: '“Complex information processing” (conference paper)',
      creator: 'Ted Nelson',
      date: '1965 · ACM national conference',
      record: source('ACM Digital Library · Nelson (1965)', 'https://doi.org/10.1145/800197.806036'),
    },
    vision:
      'Nelson coined “hypertext” and later described Project Xanadu: a universal library where links ran both ways, quoted passages stayed connected to their sources and authors were paid automatically.',
    question: {
      prompt: 'In Nelson’s design, what happens to a link if the target document changes?',
      options: ['The link is tracked so it cannot break', 'The link may simply break'],
      answer: 0,
      explain: 'Xanadu was designed so links and quotations stayed connected to stable, versioned sources.',
    },
    arrived: 'Hypertext arrived at global scale with the World Wide Web.',
    different:
      'Web links are one-way and can break; there is no built-in payment for quoted material. Simpler links let the web grow fast.',
    assumption:
      'That a complete, carefully engineered system would win. A simpler, “good-enough” design spread faster and became the standard.',
    outcome: [
      source('W3C · Tim Berners-Lee’s 1989 proposal', 'https://www.w3.org/History/1989/proposal.html'),
    ],
  },
  {
    key: 'engelbart',
    gallery: 'comms',
    title: 'The mother of all demos',
    artifact: {
      name: 'NLS demonstration, Fall Joint Computer Conference',
      creator: 'Douglas Engelbart, Stanford Research Institute',
      date: 'December 1968',
      record: source(
        'Doug Engelbart Institute · the 1968 demo and its footage',
        'https://www.dougengelbart.org/firsts/dougs-1968-demo.html',
      ),
    },
    vision:
      'Engelbart showed a mouse, hypertext, shared screens and live video linking colleagues 30 miles apart, to augment how groups think and work together.',
    question: {
      prompt: 'What was Engelbart’s stated goal?',
      options: ['Augmenting how groups solve problems', 'Making computers easy for beginners'],
      answer: 0,
      explain: 'His system was powerful but demanding; the aim was augmenting skilled teams, not simplicity.',
    },
    arrived: 'The mouse, windows, hyperlinks, collaborative editing and video meetings all became standard.',
    different:
      'They arrived as consumer products designed for ease of learning, years later and in different hands.',
    assumption:
      'That users would invest heavily in learning powerful tools. Commercial success went to simpler designs.',
    outcome: [
      source(
        'Computer History Museum · Xerox Alto',
        'https://www.computerhistory.org/revolution/input-output/14/347',
      ),
    ],
  },
  {
    key: 'minitel',
    gallery: 'comms',
    title: 'A terminal in every home',
    artifact: {
      name: 'Minitel terminal',
      creator: 'France Télécom (PTT)',
      date: '1982–2012',
      record: source('Musée des arts et métiers · Minitel', 'https://www.arts-et-metiers.net/'),
    },
    vision:
      'France gave households free terminals for an electronic phone directory, then thousands of services: train tickets, banking, news and chat, years before the web.',
    question: {
      prompt: 'How did France get terminals into millions of homes?',
      options: ['It handed them out free in place of phone books', 'People bought them in shops'],
      answer: 0,
      explain: 'Free terminals replaced printed directories, which gave services a ready audience.',
    },
    arrived:
      'A national online marketplace for tickets, banking and messaging worked for millions in the 1980s.',
    different:
      'A closed national network lost to the open, global internet. Minitel was switched off in 2012.',
    assumption:
      'That a centrally planned network would stay ahead. The open internet grew faster because anyone could add to it.',
    outcome: [
      source(
        'AFP via Phys.org · France pulls plug on Minitel',
        'https://phys.org/news/2012-06-france-internet-forerunner-minitel.html',
      ),
    ],
  },
  {
    key: 'clarke',
    gallery: 'comms',
    title: 'Relays in the sky',
    artifact: {
      name: '“Extra-Terrestrial Relays” (magazine article)',
      creator: 'Arthur C. Clarke',
      date: 'October 1945 · Wireless World',
      record: source('Clarke Foundation · Extra-Terrestrial Relays', 'https://clarkefoundation.org/'),
    },
    vision:
      'Clarke proposed three stations in geostationary orbit, each seeming to hover over one spot, to relay radio and television worldwide. He assumed they would be crewed.',
    question: {
      prompt: 'Who did Clarke expect to keep the relays running?',
      options: ['Crews living on the stations', 'Automatic electronics with no one aboard'],
      answer: 0,
      explain: 'Vacuum-tube electronics failed often, so Clarke assumed people aboard would replace parts.',
    },
    arrived:
      'Syncom 3 reached geostationary orbit in 1964, and geostationary satellites now relay TV, weather and communications.',
    different:
      'The satellites are uncrewed. Transistors made electronics reliable enough to run unattended for years.',
    assumption:
      'That electronics would need constant human repair. Solid-state reliability removed the crew from the design.',
    outcome: [
      source(
        'NASA History · Syncom 3 and the first stationary orbit (SP-4217)',
        'https://www.hq.nasa.gov/pao/History/SP-4217/ch6.htm',
      ),
    ],
  },
  {
    key: 'hirmondo',
    gallery: 'comms',
    title: 'The telephone newspaper',
    artifact: {
      name: 'Telefon Hírmondó',
      creator: 'Tivadar Puskás',
      date: '1893 · Budapest',
      record: source(
        'Early Radio History · 1907 account of the telephone newspaper',
        'https://earlyradiohistory.us/telenew1.htm',
      ),
    },
    vision:
      'Subscribers in Budapest listened through telephone receivers to a daily schedule of news, stock reports, music and lectures read by professional announcers.',
    question: {
      prompt: 'How did the news reach subscribers?',
      options: ['Over telephone wires on a fixed schedule', 'Through printed bulletins delivered by hand'],
      answer: 0,
      explain: 'It was a wired service: one studio, many listeners, a published daily schedule.',
    },
    arrived: 'Scheduled broadcasting with news, music and announcers became radio, then television.',
    different:
      'Broadcasting went wireless, reaching anyone with a receiver instead of homes wired to one exchange.',
    assumption:
      'That the telephone network was the natural route into the home. Radio made the wire unnecessary for one-to-many listening.',
    outcome: [
      source(
        'Early Radio History · telephone newspapers and broadcasting',
        'https://earlyradiohistory.us/sec003.htm',
      ),
    ],
  },
];
