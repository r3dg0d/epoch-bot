import { source } from '../page.js';
import type { Exhibit } from './types.js';

export const TRANSPORT: readonly Exhibit[] = [
  {
    key: 'prt',
    art: 'pods',
    gallery: 'transport',
    title: 'Your own little train',
    artifact: {
      name: 'Morgantown Personal Rapid Transit',
      creator: 'U.S. Department of Transportation, West Virginia University and Boeing',
      date: '1975',
      record: source('West Virginia University · PRT history', 'https://prt.wvu.edu/about-the-prt'),
    },
    vision:
      'Small driverless cars on a dedicated guideway would carry a few passengers straight to their chosen station, skipping every stop in between. Planners hoped it would spread to cities nationwide.',
    question: {
      prompt: 'What made the system “personal”?',
      options: ['Each car went directly to the rider’s chosen stop', 'Riders drove the cars themselves'],
      answer: 0,
      explain: 'Off-line stations let a car bypass other stops, so it behaved like a taxi on rails.',
    },
    arrived:
      'Morgantown’s system still carries students between campuses, and automated people movers became common at airports.',
    different: 'PRT never spread to city networks. Cost overruns and the expense of guideways kept it rare.',
    assumption:
      'That a dedicated guideway could be built cheaply enough to reach everywhere. Building and maintaining the track dominated cost.',
    outcome: [source('U.S. DOT · Morgantown PRT evaluation', 'https://rosap.ntl.bts.gov/')],
  },
  {
    key: 'nucleon',
    gallery: 'transport',
    title: 'The atomic car',
    artifact: {
      name: 'Ford Nucleon concept model',
      creator: 'Ford Motor Company',
      date: '1958',
      record: source(
        'The Henry Ford · Ford Nucleon scale model',
        'https://www.thehenryford.org/collections/explore/artifact/278186',
      ),
    },
    vision:
      'A scale model showed a car powered by a small nuclear reactor at the back, able to drive thousands of miles before swapping its core at a service station.',
    question: {
      prompt: 'What would the driver replace instead of filling a fuel tank?',
      options: ['The reactor core, at a service station', 'A battery pack, at home'],
      answer: 0,
      explain: 'The concept imagined swapping reactor cores as routinely as a fill-up.',
    },
    arrived:
      'Cars without petrol did arrive: battery-electric cars that recharge at home or at fast chargers.',
    different:
      'No nuclear car was built. Shielding, safety and fuel security made it impossible for private vehicles.',
    assumption:
      'That atomic power would shrink to fit anything. Radiation shielding alone weighs far more than a car.',
    outcome: [source('IEA · Global EV Outlook', 'https://www.iea.org/reports/global-ev-outlook-2024')],
  },
  {
    key: 'electrobat',
    gallery: 'transport',
    title: 'Electric taxis of 1899',
    artifact: {
      name: 'Electric Vehicle Company hansom cab',
      creator: 'Electric Vehicle Company, New York',
      date: '1897–1907',
      record: source(
        'Smithsonian · electric hansom cab',
        'https://americanhistory.si.edu/collections/object/nmah_844849',
      ),
    },
    vision:
      'Quiet battery cabs served New York streets, and their backers expected electric fleets with central battery-swap stations to replace horses across American cities.',
    question: {
      prompt: 'How did the cabs keep running all day?',
      options: ['Swapping heavy batteries at a central station', 'Fast-charging at kerbside points'],
      answer: 0,
      explain: 'Crews swapped lead-acid batteries at a depot, an early fleet-charging model.',
    },
    arrived:
      'Electric cars and battery-swapping fleets returned in the 2010s, with lithium batteries and charging networks.',
    different:
      'The company collapsed by 1907. Petrol cars won the twentieth century with longer range and cheaper fuel.',
    assumption:
      'That lead-acid batteries were good enough. Their weight and short range lost to petrol until lithium-ion arrived.',
    outcome: [
      source(
        'U.S. DOE · the history of the electric car',
        'https://www.energy.gov/articles/history-electric-car',
      ),
    ],
  },
  {
    key: 'savannah',
    gallery: 'transport',
    title: 'An atomic merchant ship',
    artifact: {
      name: 'NS Savannah',
      creator: 'U.S. Maritime Administration and Atomic Energy Commission',
      date: '1962–1972',
      record: source('U.S. MARAD · Nuclear Ship Savannah', 'https://www.maritime.dot.gov/nssavannah'),
    },
    vision:
      'A gleaming nuclear-powered cargo and passenger ship, part of Atoms for Peace, would show that atomic merchant fleets could sail for years without refuelling.',
    question: {
      prompt: 'What did the ship’s design try to show off?',
      options: ['A peaceful use of nuclear power', 'The cheapest way to move cargo'],
      answer: 0,
      explain:
        'It was a showcase: white paint, passenger cabins and visitor tours, not a cost-optimised freighter.',
    },
    arrived: 'Nuclear propulsion became standard for submarines, aircraft carriers and Russian icebreakers.',
    different:
      'Commercial nuclear shipping never caught on. Savannah was too costly to run, small for cargo and barred from some ports.',
    assumption:
      'That the reactor’s fuel advantage would outweigh crew, insurance and port costs. Oil was cheap and containers changed shipping.',
    outcome: [
      source(
        'ASME · NS Savannah landmark',
        'https://www.asme.org/about-asme/engineering-history/landmarks/227-n-s-savannah',
      ),
    ],
  },
  {
    key: 'vactrain',
    gallery: 'transport',
    title: 'Coast to coast underground',
    artifact: {
      name: 'The Very High Speed Transit System (RAND paper P-4874)',
      creator: 'Robert M. Salter, RAND Corporation',
      date: '1972',
      record: source(
        'RAND · The Very High Speed Transit System',
        'https://www.rand.org/pubs/papers/P4874.html',
      ),
    },
    vision:
      'Trains riding on electromagnetic fields in evacuated tunnels would cross the United States in under an hour, at thousands of miles per hour.',
    question: {
      prompt: 'Why would the tunnels be evacuated?',
      options: ['To remove air resistance', 'To keep passengers cool'],
      answer: 0,
      explain: 'At very high speeds air drag dominates; removing the air removes the drag.',
    },
    arrived:
      'Maglev trains run in China and Japan, and Japan is building a maglev line between Tokyo and Nagoya.',
    different:
      'No evacuated-tube system carries passengers. Hyperloop start-ups of the 2010s folded without building one.',
    assumption:
      'That tunnelling and vacuum could be made cheap at continental scale. Construction cost and safety remained unsolved.',
    outcome: [
      source('JR Central · Chuo Shinkansen maglev', 'https://global.jr-central.co.jp/en/company/about/'),
    ],
  },
  {
    key: 'monorail',
    gallery: 'transport',
    title: 'The monorail city',
    artifact: {
      name: 'Seattle Center Monorail',
      creator: 'Alweg for the Century 21 Exposition',
      date: '1962 · Seattle World’s Fair',
      record: source('Seattle Monorail · history', 'https://www.historylink.org/file/2524'),
    },
    vision:
      'A sleek train on a single concrete beam carried fairgoers downtown in about a minute and a half. Boosters pictured monorails threading through American cities.',
    question: {
      prompt: 'How long was the line built for the fair?',
      options: ['About one mile', 'Across the whole metropolitan area'],
      answer: 0,
      explain: 'The line runs roughly a mile between downtown and the fairground.',
    },
    arrived: 'The Seattle monorail still runs, and monorails serve airports, theme parks and some cities.',
    different:
      'Most cities built conventional subways and light rail, which connect more easily into networks.',
    assumption:
      'That a striking new form would beat proven rail. Switching and branching are harder on a single beam.',
    outcome: [source('City of Seattle · Seattle Center Monorail', 'https://www.seattle.gov/')],
  },
  {
    key: 'aerocar',
    gallery: 'transport',
    title: 'The flying car',
    artifact: {
      name: 'Taylor Aerocar',
      creator: 'Moulton “Molt” Taylor',
      date: '1949 onward',
      record: source(
        'The Museum of Flight · Taylor Aerocar III',
        'https://www.museumofflight.org/aircraft-and-exhibits/aircraft/taylor-aerocar-iii',
      ),
    },
    vision:
      'A small car towed its own folding wings and tail. At the airfield the driver attached them and took off, promising door-to-door flight.',
    question: {
      prompt: 'Where did the Aerocar actually take off from?',
      options: ['An airfield, after attaching the wings', 'The driver’s own driveway'],
      answer: 0,
      explain: 'It still needed a runway; only the trip to and from the airfield was by road.',
    },
    arrived:
      'The Aerocar was certified and flew, and electric vertical-take-off aircraft are now being developed for air-taxi services.',
    different: 'Only a handful were built. Flying cars never went into mass production.',
    assumption:
      'That combining a car and a plane would serve both well. Each compromise made it a worse car and a worse plane.',
    outcome: [source('FAA · advanced air mobility', 'https://www.faa.gov/air-taxis')],
  },
  {
    key: 'autohighway',
    gallery: 'transport',
    title: 'The self-driving highway',
    artifact: {
      name: 'Key to the Future (sponsored film)',
      creator: 'General Motors, Motorama',
      date: '1956',
      record: source(
        'Internet Archive · Key to the Future (1956)',
        'https://news.gm.com/home.detail.html/Pages/topic/us/en/2025/aug/0813-GM-Theater-Cruise-Down-the-Highway-of-Tomorrow.html',
      ),
    },
    vision:
      'A family in the Firebird II concept car hands over control to an electronic highway that guides the car while they relax, directed by a control tower.',
    question: {
      prompt: 'Where was the intelligence in this system?',
      options: ['Built into the road and control towers', 'Built into each car'],
      answer: 0,
      explain: 'The road guided the car through embedded cables, supervised by tower controllers.',
    },
    arrived: 'Driverless taxis now carry paying passengers in several cities.',
    different:
      'The intelligence moved into the car: sensors, maps and software, with no special road needed.',
    assumption:
      'That roads would be rebuilt for automation. Computing in each vehicle proved easier than rewiring highways.',
    outcome: [source('Waymo · safety impact data', 'https://waymo.com/safety/impact/')],
  },
];
