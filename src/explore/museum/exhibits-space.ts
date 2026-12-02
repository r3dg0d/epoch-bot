import { source } from '../page.js';
import type { Exhibit } from './types.js';

export const SPACE: readonly Exhibit[] = [
  {
    key: 'wheel',
    art: 'wheel',
    gallery: 'space',
    title: 'A wheel above Earth',
    artifact: {
      name: '“Man Will Conquer Space Soon!” series',
      creator: 'Wernher von Braun and colleagues, illustrated by Chesley Bonestell',
      date: '1952 · Collier’s magazine',
      record: source(
        'NASA History · the Collier’s concept and the wheel',
        'https://www.nasa.gov/history/space-station-20th-historical-origins-of-iss/',
      ),
    },
    vision:
      'A 250-foot wheel would spin in orbit to give its crew artificial gravity. It would serve as an observatory, a weather station and a base for assembling ships bound for the Moon.',
    question: {
      prompt: 'How did the wheel give its crew a sense of weight?',
      options: ['By flying very low over Earth', 'By spinning around its hub'],
      answer: 1,
      explain: 'Rotation pushes everything outward against the rim, which feels like gravity underfoot.',
    },
    arrived:
      'Assembly of the International Space Station began in 1998, and crews have lived aboard continuously since November 2000.',
    different:
      'The ISS is modular and its crew works in microgravity. No artificial-gravity wheel was built, and the station is an international laboratory, not a staging port for lunar ships.',
    assumption:
      'That people could not cope with weightlessness for long. Experience showed crews can work for months in microgravity, which also turned out to be scientifically useful.',
    outcome: [
      source(
        'NASA · the ISS at the start of Expedition 1',
        'https://www.nasa.gov/image-article/looking-back-international-space-station-start-of-expedition-1/',
      ),
    ],
  },
  {
    key: 'horizon',
    gallery: 'space',
    title: 'An army base on the Moon',
    artifact: {
      name: 'Project Horizon report',
      creator: 'U.S. Army Ordnance Missile Command',
      date: '1959',
      record: source(
        'U.S. Army · Project Horizon: ABMA explores a lunar outpost',
        'https://www.army.mil/article/189129/smdc_history_project_horizon_abma_explores_a_lunar_outpost',
      ),
    },
    vision:
      'The Army planned a crewed lunar outpost by 1966, built from buried cylindrical tanks and supplied by dozens of Saturn rocket launches.',
    question: {
      prompt: 'Why did the Army want the outpost?',
      options: ['To claim strategic ground before a rival', 'To study the Moon’s geology for science'],
      answer: 0,
      explain: 'The report framed the Moon as military high ground in the Cold War.',
    },
    arrived: 'Humans reached the Moon in 1969, and the Saturn rockets the plan relied on were built.',
    different:
      'Apollo made short civilian scientific visits; the 1967 Outer Space Treaty barred military bases on the Moon. No permanent outpost was built.',
    assumption:
      'That military competition would extend onto the Moon. International law and the cost of staying made short visits the actual path.',
    outcome: [
      source(
        'UNOOSA · the Outer Space Treaty',
        'https://www.unoosa.org/oosa/en/ourwork/spacelaw/treaties/outerspacetreaty.html',
      ),
    ],
  },
  {
    key: 'panam',
    gallery: 'space',
    title: 'Boarding for the Moon',
    artifact: {
      name: '“First Moon Flights” Club membership card',
      creator: 'Pan American World Airways',
      date: '1968–1971',
      record: source(
        'Smithsonian National Air and Space Museum · Pan Am Moon flights card',
        'https://airandspace.si.edu/collection-objects/card-membership-pan-american-first-moon-flights-club/nasm_A20120290000',
      ),
    },
    vision:
      'After 2001: A Space Odyssey showed a Pan Am spaceplane, the airline took reservations for future commercial Moon flights. Tens of thousands of people signed up.',
    question: {
      prompt: 'Who did Pan Am assume would fly people to space?',
      options: ['An airline, as a regular route', 'A government space agency'],
      answer: 0,
      explain: 'The cards treated the Moon like a new destination on an airline network.',
    },
    arrived:
      'Paying private passengers have flown to space: orbital tourists to the ISS from 2001, and suborbital flights from 2021.',
    different:
      'Flights are rare, very expensive and run by space companies. Pan Am went bankrupt in 1991; no one has flown to the Moon as a tourist.',
    assumption:
      'That space travel would follow aviation’s cost curve. Rockets stayed far costlier per passenger than jets.',
    outcome: [
      source(
        'NASA · commercial space and private astronaut missions',
        'https://www.nasa.gov/humans-in-space/commercial-space/',
      ),
    ],
  },
  {
    key: 'oneill',
    gallery: 'space',
    title: 'Colonies in a cylinder',
    artifact: {
      name: 'Space Settlements: A Design Study (NASA SP-413)',
      creator: 'NASA Ames Research Center and Stanford University summer study',
      date: '1975',
      record: source(
        'NASA Technical Reports · Space Settlements: A Design Study',
        'https://ntrs.nasa.gov/citations/19770014162',
      ),
    },
    vision:
      'Inspired by Gerard O’Neill, the study designed a rotating “Stanford torus” for 10,000 people, built from lunar materials and powered by sunlight.',
    question: {
      prompt: 'Where would most of the building material come from?',
      options: ['Launched from Earth', 'Mined on the Moon'],
      answer: 1,
      explain:
        'Launching everything from Earth was too costly, so the study relied on lunar mining and a mass driver.',
    },
    arrived: 'Solar power in space became routine, and research on using lunar resources continues.',
    different:
      'No settlement was built. Mining the Moon and launching cheaply at scale have not happened; long stays are limited to a few people on the ISS.',
    assumption:
      'That launch costs would fall dramatically with the Space Shuttle. They stayed high for decades.',
    outcome: [source('NASA · Artemis and lunar resources', 'https://www.nasa.gov/humans-in-space/artemis/')],
  },
  {
    key: 'marsproject',
    gallery: 'space',
    title: 'Seventy people to Mars',
    artifact: {
      name: 'The Mars Project (Das Marsprojekt)',
      creator: 'Wernher von Braun',
      date: '1952 (English edition 1953)',
      record: source(
        'NASA History · Humans to Mars (SP-4521), on Das Marsprojekt',
        'https://www.nasa.gov/wp-content/uploads/2023/04/sp-4521.pdf',
      ),
    },
    vision:
      'Von Braun sketched a fleet of ten ships with about seventy crew, assembled in Earth orbit, that would land on Mars with winged gliders.',
    question: {
      prompt: 'How were the landers meant to come down to Mars?',
      options: ['On rockets alone', 'Gliding on wings in a thick atmosphere'],
      answer: 1,
      explain: 'Before space probes, scientists thought Mars had a much thicker atmosphere than it does.',
    },
    arrived:
      'Robotic missions have landed on Mars many times, from Viking in 1976 to rovers driving there today.',
    different:
      'No humans have gone. Mariner 4 in 1965 showed the atmosphere is about 1% of Earth’s, far too thin for winged gliders.',
    assumption:
      'That Mars was more Earth-like than it is. Early measurements from spacecraft overturned the plan’s basis.',
    outcome: [source('NASA · Mariner 4', 'https://science.nasa.gov/mission/mariner-4/')],
  },
  {
    key: 'shuttle',
    gallery: 'space',
    title: 'Routine, cheap spaceflight',
    artifact: {
      name: 'President Nixon’s statement on the Space Shuttle',
      creator: 'The White House / NASA',
      date: 'January 1972',
      record: source(
        'American Presidency Project · statement announcing the Space Shuttle',
        'https://www.presidency.ucsb.edu/documents/statement-announcing-decision-proceed-with-development-the-space-shuttle',
      ),
    },
    vision:
      'A reusable shuttle would make space travel routine, flying often and cutting launch costs by “transforming the space frontier of the 1970s into familiar territory.”',
    question: {
      prompt: 'What was supposed to make the shuttle cheap?',
      options: ['Reusing the vehicle for many flights', 'Using smaller, simpler rockets'],
      answer: 0,
      explain: 'Reuse was the promise: fly the same orbiter again and again like an airliner.',
    },
    arrived:
      'The shuttle flew 135 missions from 1981 to 2011, built the ISS and launched and repaired Hubble.',
    different:
      'Refurbishment between flights was slow and costly, flights were far fewer than planned, and two orbiters were lost with their crews.',
    assumption:
      'That reusability automatically means low cost. Turnaround work determined the cost, not reuse alone.',
    outcome: [source('NASA · Space Shuttle program overview', 'https://www.nasa.gov/space-shuttle/')],
  },
  {
    key: 'tsiolkovsky',
    gallery: 'space',
    title: 'A tower to orbit',
    artifact: {
      name: 'Speculations about Earth and Sky and on Vesta',
      creator: 'Konstantin Tsiolkovsky',
      date: '1895',
      record: source(
        'NASA SSERVI · the space elevator concept, from Tsiolkovsky’s 1895 tower',
        'https://sservi.nasa.gov/articles/the-space-elevator-concept/',
      ),
    },
    vision:
      'Tsiolkovsky imagined a tower reaching geostationary height, where a car at the top would orbit with the Earth. Later he worked out the rocket equation for reaching space.',
    question: {
      prompt: 'Which of his ideas reached orbit first?',
      options: ['The tower to orbit', 'Rockets that burn propellant'],
      answer: 1,
      explain:
        'Rocketry, which he analysed in 1903, became the route to space. The tower needs materials that do not exist.',
    },
    arrived: 'Multi-stage rockets, which follow his equation, carried the first satellite to orbit in 1957.',
    different:
      'The space elevator remains a concept; no material yet is strong and light enough to build it.',
    assumption: 'That structural materials would keep improving without limit.',
    outcome: [
      source('NASA · Sputnik and the dawn of the space age', 'https://www.nasa.gov/history/sputnik/'),
    ],
  },
  {
    key: 'skylab',
    gallery: 'space',
    title: 'A workshop from a rocket stage',
    artifact: {
      name: 'Skylab orbital workshop',
      creator: 'NASA',
      date: '1973–1979',
      record: source(
        'Smithsonian NASM · Skylab orbital workshop backup',
        'https://airandspace.si.edu/collection-objects/orbital-workshop-skylab-2/nasm_A19760772000',
      ),
    },
    vision:
      'NASA converted a spare Saturn V upper stage into America’s first space station, imagined as a step toward permanent orbital work.',
    question: {
      prompt: 'What was Skylab built from?',
      options: ['A spare rocket stage', 'Modules launched one by one'],
      answer: 0,
      explain: 'The workshop was a Saturn rocket stage fitted out as living quarters.',
    },
    arrived: 'Three crews lived aboard for up to 84 days, studying the Sun and the human body in space.',
    different:
      'Skylab was not resupplied; it fell back to Earth in 1979. Permanent stations came later, built in modules.',
    assumption:
      'That the Space Shuttle would be ready in time to boost and reuse it. Delays meant it re-entered first.',
    outcome: [source('NASA · Skylab', 'https://www.nasa.gov/skylab/')],
  },
];
