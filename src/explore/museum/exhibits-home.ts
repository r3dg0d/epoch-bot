import { source } from '../page.js';
import type { Exhibit } from './types.js';

export const HOME: readonly Exhibit[] = [
  {
    key: 'kitchen',
    art: 'kitchen',
    gallery: 'home',
    title: 'The kitchen of tomorrow',
    artifact: {
      name: 'Design for Dreaming (sponsored film)',
      creator: 'General Motors / Frigidaire, directed by Victor D. Solow',
      date: '1956 · GM Motorama',
      record: source(
        'Internet Archive · Design for Dreaming (1956)',
        'https://archive.org/details/Designfo1956',
      ),
    },
    vision:
      'A dancer tours a push-button “kitchen of the future”: ovens that cook at a touch, a dishwasher in the counter, cupboards that glide open, all so the housewife can be free to dance.',
    question: {
      prompt: 'In the film, who is the kitchen designed to free?',
      options: ['Everyone in the household equally', 'The wife, who still does the cooking'],
      answer: 1,
      explain:
        'The automation makes the same person’s chores faster. It does not imagine anyone else sharing them.',
    },
    arrived:
      'Dishwashers, microwave ovens, fridge-freezers and programmable appliances became ordinary in wealthy countries.',
    different:
      'Appliances saved time on each task, but standards rose and housework did not disappear. Time-use surveys still show large gaps in who does it.',
    assumption:
      'That machines, not changes in who does the work, would transform domestic life. The film automated chores while keeping roles fixed.',
    outcome: [source('U.S. BLS · American Time Use Survey', 'https://www.bls.gov/tus/')],
  },
  {
    key: 'houseoftomorrow',
    gallery: 'home',
    title: 'A house with a hangar',
    artifact: {
      name: 'House of Tomorrow',
      creator: 'George Fred Keck',
      date: '1933 · Century of Progress Exposition, Chicago',
      record: source(
        'National Park Service · House of Tomorrow',
        'https://www.nps.gov/indu/learn/historyculture/house-of-tomorrow.htm',
      ),
    },
    vision:
      'A twelve-sided glass house with central air-conditioning, a dishwasher and, on the ground floor, a garage and a hangar for the family aeroplane.',
    question: {
      prompt: 'What did the ground floor assume the family would own?',
      options: ['A car and a private aeroplane', 'Bicycles and a shared electric car'],
      answer: 0,
      explain: 'The hangar shows the designers expected private flying to become as normal as driving.',
    },
    arrived:
      'Glass walls, central air-conditioning and built-in appliances became standard features in modern homes.',
    different:
      'The glass walls overheated the house in sun, an early lesson for glazing. Private aeroplanes stayed rare and the hangar became a curiosity.',
    assumption:
      'That personal flight would follow the car into every household. Cost, skill and safety kept flying a specialist activity.',
    outcome: [
      source(
        'National Trust for Historic Preservation · House of Tomorrow',
        'https://savingplaces.org/places/house-of-tomorrow',
      ),
    ],
  },
  {
    key: 'monsanto',
    gallery: 'home',
    title: 'The all-plastic house',
    artifact: {
      name: 'Monsanto House of the Future',
      creator: 'Monsanto with MIT architects Marvin Goody and Richard Hamilton',
      date: '1957–1967 · Disneyland',
      record: source(
        'MIT Technology Review · the house of the future that wasn’t',
        'https://www.technologyreview.com/2005/01/01/231834/the-house-of-the-future-that-wasnt/',
      ),
    },
    vision:
      'Four plastic wings cantilevered from a central core. Inside were plastic furniture, a microwave oven, picture-phone-style intercoms and ultrasonic dishwashing.',
    question: {
      prompt: 'Which material did the designers bet would build the homes of the future?',
      options: ['Moulded plastic panels', 'Factory-made steel frames'],
      answer: 0,
      explain:
        'The whole structure was moulded fibreglass-reinforced plastic, sponsored by a chemicals company.',
    },
    arrived:
      'Plastics did move into every home: pipes, insulation, window frames, laminate surfaces and furniture. The microwave oven arrived too.',
    different:
      'Plastic became a component, not the structure. When the house was removed in 1967, the wrecking ball reportedly bounced off its tough shell.',
    assumption:
      'That a strong new material would replace whole building systems. Housing changed through cheaper parts slotting into familiar construction.',
    outcome: [
      source(
        'Pacific Coast Architecture Database · Monsanto House of the Future',
        'https://pcad.lib.washington.edu/building/11149/',
      ),
    ],
  },
  {
    key: 'paperless',
    gallery: 'home',
    title: 'The paperless office',
    artifact: {
      name: 'Xerox Alto personal computer',
      creator: 'Xerox PARC',
      date: '1973',
      record: source(
        'Computer History Museum · Xerox Alto',
        'https://www.computerhistory.org/revolution/input-output/14/347',
      ),
    },
    vision:
      'Researchers built a desk-sized personal computer with a mouse, windows, networking and a laser printer. Commentators predicted electronic documents would empty filing cabinets.',
    question: {
      prompt: 'The Alto was networked to which other new device?',
      options: ['A laser printer', 'A mainframe card reader'],
      answer: 0,
      explain: 'PARC paired the Alto with the laser printer, which made printing easy and cheap.',
    },
    arrived: 'Personal computers, graphical interfaces, email and networked offices became universal.',
    different:
      'Office paper use rose for decades as printing became easier, before falling as screens, cloud documents and e-signatures matured.',
    assumption:
      'That a new medium would simply replace an old one. Paper stayed useful for reading, annotating and trust long after documents went digital.',
    outcome: [
      source(
        'MIT Press · The Myth of the Paperless Office',
        'https://mitpress.mit.edu/9780262692830/the-myth-of-the-paperless-office/',
      ),
    ],
  },
  {
    key: 'telecommute',
    gallery: 'home',
    title: 'The commute that vanished',
    artifact: {
      name: 'The Telecommunications-Transportation Tradeoff',
      creator: 'Jack Nilles and colleagues, University of Southern California',
      date: '1976',
      record: source(
        'Internet Archive · The Telecommunications-Transportation Tradeoff',
        'https://trid.trb.org/view/28689',
      ),
    },
    vision:
      'Nilles coined “telecommuting” in the 1970s oil crisis and studied moving work to the workers through terminals and telephone lines, saving fuel and traffic.',
    question: {
      prompt: 'What did Nilles mainly hope telecommuting would save?',
      options: ['Fuel and commuting traffic', 'Office rent for start-ups'],
      answer: 0,
      explain: 'The study framed it as an energy and transport trade-off during an oil crisis.',
    },
    arrived:
      'The technology arrived well before the practice did. In 2021, the number of Americans primarily working from home tripled from 2019 to about 27.6 million.',
    different:
      'Adoption came in a sudden jump forced by a pandemic, not gradual substitution, and settled into hybrid patterns rather than the end of offices.',
    assumption:
      'That technical feasibility would drive adoption. Managers’ habits and trust held remote work back until a crisis forced the experiment.',
    outcome: [
      source(
        'U.S. Census Bureau · people working from home tripled',
        'https://www.census.gov/newsroom/press-releases/2022/people-working-from-home.html',
      ),
    ],
  },
  {
    key: 'elektro',
    gallery: 'home',
    title: 'The mechanical man',
    artifact: {
      name: 'Elektro the Moto-Man',
      creator: 'Westinghouse Electric, Mansfield, Ohio',
      date: '1939 · New York World’s Fair',
      record: source(
        'IEEE Spectrum · Elektro at the 1939 World’s Fair',
        'https://spectrum.ieee.org/elektro-the-motoman-had-the-biggest-brain-at-the-1939-worlds-fair',
      ),
    },
    vision:
      'A seven-foot humanoid robot walked, spoke prerecorded phrases and responded to voice commands for crowds, suggesting a future of mechanical household helpers.',
    question: {
      prompt: 'How did Elektro respond to commands?',
      options: [
        'By matching the rhythm of spoken words to stored routines',
        'By understanding the meaning of sentences',
      ],
      answer: 0,
      explain:
        'Elektro reacted to the pattern of syllables spoken into a phone, triggering relays and record players. It understood nothing.',
    },
    arrived:
      'Robots arrived in homes in specialised forms: vacuum robots, dishwashers and voice assistants that answer spoken requests.',
    different:
      'Household automation took the shape of each task, not of a person. Humanoid helpers remain experimental.',
    assumption:
      'That a robot would look and act like a human servant. Designing for one task at a time proved far cheaper and more reliable.',
    outcome: [
      source(
        'NPR · America’s first celebrity robot',
        'https://www.npr.org/2012/04/02/149850779/americas-first-celebrity-robot-is-staging-a-comeback',
      ),
    ],
  },
  {
    key: 'keynes',
    gallery: 'home',
    title: 'The fifteen-hour week',
    artifact: {
      name: 'Economic Possibilities for our Grandchildren (essay)',
      creator: 'John Maynard Keynes',
      date: '1930',
      record: source(
        'Economics Network · full text of the essay',
        'https://www.economicsnetwork.ac.uk/archive/keynes_persuasion/Economic_Possibilities_for_our_Grandchildren.htm',
      ),
    },
    vision:
      'In the Depression, Keynes predicted that a century of growth would make people several times richer, and that three-hour shifts or a fifteen-hour week might be enough work.',
    question: {
      prompt: 'Keynes expected his grandchildren to be richer. What did he expect them to do with it?',
      options: ['Work far fewer hours', 'Buy far more goods'],
      answer: 0,
      explain:
        'He assumed that once basic needs were met, people would choose leisure over more consumption.',
    },
    arrived:
      'Living standards in rich countries rose roughly as Keynes forecast, and average annual working hours fell substantially over the century.',
    different:
      'Hours stopped falling far short of fifteen a week. Much of the extra income went into more and better goods and services.',
    assumption:
      'That wants would be satisfied. In practice, rising incomes created new wants, and work also supplied status and meaning.',
    outcome: [
      source(
        'OECD · average annual hours actually worked',
        'https://www.oecd.org/en/data/indicators/hours-worked.html',
      ),
    ],
  },
  {
    key: 'ad1999',
    gallery: 'home',
    title: 'The home computer of 1999',
    artifact: {
      name: '1999 A.D. (sponsored film)',
      creator: 'Philco-Ford, directed by Lee Madden',
      date: '1967',
      record: source(
        'Public Domain Review · 1999 A.D. (1967)',
        'https://publicdomainreview.org/collection/1999-ad/',
      ),
    },
    vision:
      'A family of 1999 lives around a central home computer: the mother shops from a screen, the father checks accounts and the family video-calls a distant doctor.',
    question: {
      prompt: 'Where does the family’s computing happen?',
      options: ['On personal pocket devices for each person', 'In consoles built into the house'],
      answer: 1,
      explain:
        'The film imagines fixed consoles in rooms, wired to one household system, not devices people carry.',
    },
    arrived: 'Online shopping, online banking and video calls with doctors all became everyday services.',
    different:
      'Computing became personal and portable, with each family member carrying a phone rather than sharing a built-in console.',
    assumption:
      'That computers would stay large, expensive furniture. Miniaturisation turned the household system into many cheap personal devices.',
    outcome: [
      source(
        'U.S. Census Bureau · quarterly e-commerce sales',
        'https://www.census.gov/retail/ecommerce.html',
      ),
    ],
  },
];
