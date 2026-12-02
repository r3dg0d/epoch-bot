import type { Scenario } from './engine.js';
import { batteryAfterlife, heatIsland, thirstingCity } from './scenarios-energy.js';
import { library2125, nightSky, riverReturn, risingWaterfront } from './scenarios-horizons.js';
import { broadband, nightTrain, repairableCity, supplyLine } from './scenarios-networks.js';

/** New scenarios, in page-ID order. Harbor City (f1) lives in harbor.ts. */
export const SCENARIOS: readonly Scenario[] = [
  thirstingCity,
  nightTrain,
  heatIsland,
  risingWaterfront,
  broadband,
  library2125,
  batteryAfterlife,
  nightSky,
  supplyLine,
  riverReturn,
  repairableCity,
];
