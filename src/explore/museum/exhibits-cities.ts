import { source } from '../page.js';
import type { Exhibit } from './types.js';

export const CITIES: readonly Exhibit[] = [
  {
    key: 'futurama',
    gallery: 'cities',
    title: 'The highway city',
    artifact: {
      name: 'Futurama, General Motors “Highways and Horizons” pavilion',
      creator: 'Norman Bel Geddes for General Motors',
      date: '1939 · New York World’s Fair',
      record: source(
        'Library of Congress · photograph of the Futurama model',
        'https://www.loc.gov/item/2012645722/',
      ),
    },
    vision:
      'Visitors rode moving chairs above a vast model of America in 1960. Streamlined motorways with speed-separated lanes carried cars between farms, towns and a gleaming city whose towers stood above the traffic.',
    question: {
      prompt: 'In the model, what did the city make room for first?',
      options: ['Wide express highways reaching the centre', 'Expanded streetcar and subway lines'],
      answer: 0,
      explain:
        'The diorama was sponsored by a carmaker and built around the motorway. Transit barely appeared; the city was organised so cars could reach it fast.',
    },
    arrived:
      'The 1956 Federal-Aid Highway Act launched the Interstate system. Car ownership and long-distance highway travel reshaped American life much as the model showed.',
    different:
      'Urban highways were real, but they were cut through existing neighbourhoods, displacing residents and businesses, often in Black communities. The model’s tidy city had no one in the way.',
    assumption:
      'That moving cars faster was the same as making a city work. The model optimised the drive into town and treated what stood in the road as empty space.',
    outcome: [
      source(
        'FHWA · the original intent of the Interstate System',
        'https://highways.dot.gov/highway-history/interstate-system/original-intent-purpose-interstate-system-1954-1956',
      ),
    ],
    art: 'futurama',
  },
  {
    key: 'movingwalk',
    art: 'movingwalk',
    gallery: 'cities',
    title: 'The moving sidewalk',
    artifact: {
      name: 'Panorama from the moving boardwalk (film)',
      creator: 'Edison Manufacturing Co., filmed by James H. White',
      date: '1900 · Exposition Universelle, Paris',
      record: source(
        'Library of Congress · Edison film of the moving sidewalk',
        'https://www.loc.gov/item/00694265/',
      ),
    },
    vision:
      'An elevated platform looped around part of the fairground, with a slow lane and a faster lane beside it. Writers imagined whole cities where streets themselves moved and nobody needed to walk far.',
    question: {
      prompt: 'The walkway ran in a fixed loop. Which kind of trip does that layout suit?',
      options: ['Short hops along one busy route', 'Door-to-door trips across a whole city'],
      answer: 0,
      explain:
        'A moving platform only helps along its own path. It works where crowds all go the same way, not across a city’s branching streets.',
    },
    arrived:
      'Moving walkways did arrive, in exactly the kind of place the loop suited: long, crowded corridors in airports, stations and exhibition halls.',
    different:
      'They became a building feature, not street infrastructure. Cities solved longer trips with transit and cars instead.',
    assumption:
      'That walking distance was the main obstacle to getting around a city. For most trips, speed over kilometres mattered more than saving a few hundred steps.',
    outcome: [
      source(
        'Smithsonian Magazine · Paris’s 1900 moving sidewalk',
        'https://www.smithsonianmag.com/smart-news/paris-had-moving-sidewalk-1900-180954595/',
      ),
    ],
  },
  {
    key: 'ferriss',
    gallery: 'cities',
    title: 'The metropolis of setbacks',
    artifact: {
      name: 'The Metropolis of Tomorrow (book of drawings)',
      creator: 'Hugh Ferriss',
      date: '1929',
      record: source(
        'Internet Archive · The Metropolis of Tomorrow (1929)',
        'https://archive.org/details/mettomo00ferr',
      ),
    },
    vision:
      'Charcoal drawings showed a city of mountain-like towers stepped back to let light reach the street, spaced far apart, with elevated walkways and roads layered between them.',
    question: {
      prompt: 'Why were Ferriss’s towers stepped back as they rose?',
      options: ['To let light and air reach the streets below', 'To make room for airship landing decks'],
      answer: 0,
      explain:
        'New York’s 1916 zoning law required setbacks so tall buildings would not darken streets. Ferriss drew where that rule could lead.',
    },
    arrived:
      'Setback towers did shape New York and other cities through the 1920s and 1930s, as zoning rules pushed buildings into stepped forms.',
    different:
      'Later zoning, from 1961, favoured slab towers set behind plazas. The layered decks of walkways and roads mostly stayed on paper.',
    assumption:
      'That a single master vision would organise the whole city. Real skylines grew lot by lot, shaped by changing rules and land prices.',
    outcome: [
      source(
        'Columbia University Libraries · Hugh Ferriss drawings',
        'https://dlc.library.columbia.edu/ferriss/about',
      ),
    ],
  },
  {
    key: 'pneumatic',
    gallery: 'cities',
    title: 'Mail through the pipes',
    artifact: {
      name: 'Pneumatic mail canister',
      creator: 'U.S. Post Office Department, New York',
      date: '1897–1953',
      record: source(
        'Smithsonian Magazine · when pneumatic tubes shuttled New York’s mail',
        'https://www.smithsonianmag.com/history/when-a-labyrinth-of-pneumatic-tubes-shuttled-mail-beneath-the-streets-of-new-york-city-180983472/',
      ),
    },
    vision:
      'Air-driven canisters raced letters beneath the streets between post offices. Enthusiasts imagined tubes carrying parcels and freight under every city.',
    question: {
      prompt: 'What did each canister physically carry?',
      options: ['Paper letters, moved one container at a time', 'Coded messages turned into signals'],
      answer: 0,
      explain: 'The tubes moved objects: paper letters inside canisters, driven by air pressure.',
    },
    arrived:
      'New York’s network grew to about 27 miles and at its peak carried around 95,000 letters a day. Hospitals and banks still use pneumatic tubes for small items.',
    different:
      'The service ended in 1953 as too costly. Fast message delivery arrived as electronic signals instead: fax, then email.',
    assumption:
      'That speeding up the physical object was the way to speed up the message. Sending the information, not the paper, made the tubes unnecessary.',
    outcome: [
      source(
        'USPS · pneumatic mail tubes history (PDF)',
        'https://about.usps.com/who/profile/history/pdf/pneumatic-tubes.pdf',
      ),
    ],
  },
  {
    key: 'voisin',
    gallery: 'cities',
    title: 'Towers in a park',
    artifact: {
      name: 'Plan Voisin for Paris',
      creator: 'Le Corbusier',
      date: '1925',
      record: source(
        'MoMA · Le Corbusier and the Plan Voisin',
        'https://www.moma.org/audio/playlist/269/3495',
      ),
    },
    vision:
      'Le Corbusier proposed clearing much of central Paris north of the Seine and replacing it with identical cross-shaped towers set in open parkland, linked by highways.',
    question: {
      prompt: 'What would the plan have done with the old streets it covered?',
      options: ['Replaced them with towers, parks and highways', 'Kept them and added towers on empty lots'],
      answer: 0,
      explain: 'The plan required demolishing a large historic district. The clean slate was the point.',
    },
    arrived:
      'Its ideas spread worldwide: towers set in open space, separated from traffic, became a common model for postwar housing.',
    different:
      'Many such estates struggled, and some, such as St. Louis’s Pruitt–Igoe, were demolished within decades. Paris kept its old centre and protected it.',
    assumption:
      'That good design alone could reorganise how people lived. The plan underrated how much streets, shops and neighbours make a district work.',
    outcome: [source('Fondation Le Corbusier · urbanism', 'https://www.fondationlecorbusier.fr/en/')],
  },
  {
    key: 'epcot',
    gallery: 'cities',
    title: 'A city run by a company',
    artifact: {
      name: 'EPCOT film (“the Florida film”)',
      creator: 'Walt Disney Productions',
      date: '1966',
      record: source('D23 · Walt Disney’s EPCOT film', 'https://d23.com/walt-epcot-film/'),
    },
    vision:
      'Walt Disney described an Experimental Prototype Community of Tomorrow: a radial city of about 20,000 people with a climate-controlled centre, cars kept below ground and monorails and people movers linking everything.',
    question: {
      prompt: 'Who would have run and owned this city?',
      options: ['The company that designed it', 'An elected city council and residents'],
      answer: 0,
      explain:
        'Disney planned to keep control so the city could keep changing. Residents would rent, not own, and would not hold voting control.',
    },
    arrived:
      'Pieces arrived: Disney’s people mover and monorail, a weather-protected core in many malls, and Epcot itself as a showcase of technology.',
    different:
      'After Walt Disney’s death the company opened Epcot in 1982 as a theme park, not a city where people lived.',
    assumption:
      'That a city could be a permanent prototype controlled by its designer. Real cities need residents with a say, which conflicted with constant experimentation.',
    outcome: [
      source('Walt Disney World · Epcot history', 'https://disneyworld.disney.go.com/destinations/epcot/'),
    ],
  },
  {
    key: 'skyways',
    gallery: 'cities',
    title: 'Streets in the sky',
    artifact: {
      name: 'Minneapolis skyway system',
      creator: 'Leslie Park and downtown developers',
      date: '1962 onward',
      record: source(
        'Hennepin History Museum · the Minneapolis skyway',
        'https://www.mnhs.org/mnopedia/search/index/structure/minneapolis-skyways',
      ),
    },
    vision:
      'Planners imagined pedestrians moving on enclosed bridges between buildings, out of the weather and away from traffic. Minneapolis built the first link in 1962.',
    question: {
      prompt: 'What did the skyways take people away from?',
      options: ['Cold weather and street traffic', 'Long elevator queues'],
      answer: 0,
      explain: 'The point was comfort and separation from cars, especially in Minnesota winters.',
    },
    arrived:
      'Minneapolis grew a network of skyways linking dozens of downtown blocks, and Calgary and other cold cities followed.',
    different:
      'Life moved up a level: shops followed foot traffic into the skyways, and many street fronts below grew quieter.',
    assumption:
      'That pulling people off the street would not harm the street. Pedestrians are what keep sidewalks lively.',
    outcome: [
      source(
        'Meet Minneapolis · skyway system',
        'https://www.minneapolis.org/map-transportation/minneapolis-skyway-guide/',
      ),
    ],
  },
  {
    key: 'arcosanti',
    gallery: 'cities',
    title: 'A city in one building',
    artifact: {
      name: 'Arcosanti',
      creator: 'Paolo Soleri',
      date: '1970 onward',
      record: source('Arcosanti · history', 'https://arcosanti.org/'),
    },
    vision:
      'Soleri’s “arcology” combined architecture and ecology: a dense, walkable city where homes, work and culture packed into compact structures surrounded by open land.',
    question: {
      prompt: 'How did Soleri plan to cut car use?',
      options: ['Pack everything within walking distance', 'Build automated highways for shared cars'],
      answer: 0,
      explain: 'Density was the whole strategy: if everything is close, the car becomes unnecessary.',
    },
    arrived:
      'Construction began in the Arizona desert in 1970, and Arcosanti still operates as an experimental town and workshop.',
    different:
      'It was planned for about 5,000 people but has housed only a small community. Dense, walkable neighbourhoods spread through ordinary city building instead.',
    assumption:
      'That a new city could be built from scratch on volunteer labour and craft sales. Densifying existing cities proved easier than founding new ones.',
    outcome: [source('Arizona Memory Project · Arcosanti records', 'https://azmemory.azlibrary.gov/')],
  },
];
