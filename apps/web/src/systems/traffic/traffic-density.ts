import type { LakeId } from '@deeppull/game-data';

import { SETTLEMENTS } from '../placement/settlements.ts';
import type { Quality } from '../quality.ts';
import { TOWN_RADIUS_METERS } from '../world-layout.ts';
import {
  createEdgePoint,
  pointOnEdge,
  valueOnEdge,
  type TrafficEdge,
  type TrafficNetwork,
} from './traffic-network.ts';

/**
 * How busy each stretch of road is (presentation only): the ambient traffic aims for a number of
 * cars per kilometer of lane, set by the class of the road and the stretch along it, scaled by
 * the graphics preset. The cars wanted around the player are that density summed over the lanes
 * within `TRAFFIC_RADIUS_METERS`, up to the preset's cap, so Town's core is the busiest place, the
 * main roads out of Town carry steady traffic both ways, and the country roads see a car now and
 * then. Pure and deterministic.
 */

/** Cars drive within this distance of the player, in meters. */
export const TRAFFIC_RADIUS_METERS = 250;

/**
 * The class of each road out of Town: the City River and Quarry Lake roads are the main roads
 * (the suburbs, the city's outskirts, the fuel stop); the Village Pond road is a country road
 * over the old bridge to the farms; the Forest Lake road becomes a one lane track past Town (its
 * lanes end before the track, `laneEndMeters`).
 */
export type RoadClass = 'main' | 'country' | 'track';

export const ROAD_CLASSES: Readonly<Record<LakeId, RoadClass>> = {
  1: 'country',
  2: 'track',
  3: 'main',
  4: 'main',
};

/** Where along a road a stretch lies. */
export type Stretch = 'core' | 'town' | 'settlement' | 'open';

/** Town's core: the square and the first blocks of its four streets, in road meters. */
export const TOWN_CORE_METERS = 60;
/** A settlement's density reaches this far past its lots, in road meters. */
const SETTLEMENT_REACH_METERS = 40;

/**
 * Cars per kilometer of one lane on the high preset, by stretch and road class. One car every
 * 45 m of lane in Town's core, every 60 m in the rest of Town, every 90 m through a settlement
 * on a main road and every 140 m between them, every 170 m through a hamlet on the country road
 * and every 300 m on its open stretches.
 */
export const LANE_DENSITY: Readonly<Record<Stretch, Readonly<Record<RoadClass, number>>>> = {
  core: { main: 22, country: 22, track: 22 },
  town: { main: 17, country: 17, track: 17 },
  settlement: { main: 11, country: 6, track: 5 },
  open: { main: 7, country: 3.4, track: 2 },
};

/** The share of the density each preset draws. */
export const PRESET_DENSITY: Readonly<Record<Quality, number>> = {
  low: 0.45,
  medium: 0.7,
  high: 1,
};

/** The most cars at once, per quality preset (the pool holds enough of every model). */
export const TRAFFIC_CAP: Readonly<Record<Quality, number>> = { low: 10, medium: 16, high: 24 };

/** The lane density is sampled this often along a lane, in meters. */
const SAMPLE_METERS = 8;

/** The stretch of a road at `meters` from the junction. */
export function stretchAt(lakeId: LakeId, meters: number): Stretch {
  if (meters < TOWN_CORE_METERS) return 'core';
  if (meters < TOWN_RADIUS_METERS) return 'town';
  const settled = SETTLEMENTS.some(
    (settlement) =>
      settlement.lakeId === lakeId &&
      settlement.style !== 'town' &&
      meters >= settlement.from - SETTLEMENT_REACH_METERS &&
      meters <= settlement.to + SETTLEMENT_REACH_METERS,
  );
  return settled ? 'settlement' : 'open';
}

/** Cars per kilometer of one lane at `meters` along the road of `lakeId`, on the high preset. */
export function roadDensity(lakeId: LakeId, meters: number): number {
  return LANE_DENSITY[stretchAt(lakeId, meters)][ROAD_CLASSES[lakeId]];
}

/** Cars per kilometer at `s` meters along a lane (links across the junction count as core). */
export function laneDensity(edge: TrafficEdge, s: number): number {
  if (edge.kind !== 'lane') return LANE_DENSITY.core.main;
  return roadDensity(edge.lakeId, valueOnEdge(edge, edge.roadMeters, s));
}

/** The part of a lane within the traffic radius of a point, and the cars it wants there. */
export interface LaneShare {
  readonly edge: number;
  /** Meters along the lane where the part within the radius begins and ends. */
  readonly from: number;
  readonly to: number;
  /** Cars wanted on that part, on the high preset (a fraction). */
  readonly wanted: number;
  /** The highest density along the part, cars per kilometer. */
  readonly peak: number;
}

const POINT = createEdgePoint();

/**
 * Every lane that passes within `radius` of (`x`, `z`), with the part of it inside the radius and
 * the cars that part wants on the high preset.
 */
export function laneShares(
  network: TrafficNetwork,
  x: number,
  z: number,
  radius = TRAFFIC_RADIUS_METERS,
): LaneShare[] {
  const shares: LaneShare[] = [];
  for (const edge of network.edges) {
    if (edge.kind !== 'lane') continue;
    let from = Infinity;
    let to = -Infinity;
    let wanted = 0;
    let peak = 0;
    let hint = 0;
    for (let s = 0; s <= edge.length; s += SAMPLE_METERS) {
      const step = Math.min(SAMPLE_METERS, edge.length - s);
      if (step <= 0) break;
      const middle = s + step / 2;
      pointOnEdge(edge, middle, POINT, hint);
      hint = POINT.segment;
      if (Math.hypot(POINT.x - x, POINT.z - z) > radius) continue;
      from = Math.min(from, s);
      to = Math.max(to, s + step);
      const density = roadDensity(edge.lakeId, valueOnEdge(edge, edge.roadMeters, middle, hint));
      wanted += (density * step) / 1000;
      peak = Math.max(peak, density);
    }
    if (wanted > 0) shares.push({ edge: edge.id, from, to, wanted, peak });
  }
  return shares;
}

/** How many cars should drive around (`x`, `z`) on a preset: the lanes' density, up to the cap. */
export function wantedCars(
  network: TrafficNetwork,
  x: number,
  z: number,
  quality: Quality,
): number {
  let wanted = 0;
  for (const share of laneShares(network, x, z)) wanted += share.wanted;
  if (wanted <= 0) return 0;
  return Math.min(TRAFFIC_CAP[quality], Math.max(1, Math.round(wanted * PRESET_DENSITY[quality])));
}
