import { COMMS_TREES } from './trees-comms.js';
import { COMPUTING_TREES } from './trees-computing.js';
import { ENERGY_TREES } from './trees-energy.js';
import { INFRASTRUCTURE_TREES } from './trees-infrastructure.js';
import { INSTRUMENT_TREES } from './trees-instruments.js';
import { TRANSPORT_TREES } from './trees-transport.js';

export const TREES = [
  ...ENERGY_TREES,
  ...COMPUTING_TREES,
  ...COMMS_TREES,
  ...INSTRUMENT_TREES,
  ...TRANSPORT_TREES,
  ...INFRASTRUCTURE_TREES,
];
