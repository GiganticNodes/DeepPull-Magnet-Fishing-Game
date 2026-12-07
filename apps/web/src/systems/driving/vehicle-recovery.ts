import { LAKE_IDS, type LocationId } from '@deeppull/game-data';
import { create } from 'zustand';

import { bridgeOf, forwardOf, headingOf, roadOf, type Place } from '../world-layout.ts';
import type { GroundPose } from './route.ts';
import type { WaterBand } from './water-drag.ts';

/**
 * "Recover vehicle" (bug 151): a player is never left with a vehicle it cannot drive. The watch
 * offers the recovery when the vehicle has not moved for `STUCK_SECONDS` of trying to drive, has
 * been in water over its hubs for `WATER_SECONDS` of trying, stands in water over its doors, or
 * lies on its side. The recovery stands it upright, at rest, on the nearest dry ground near it:
 * the last firm ground it stood on, or a lane of the nearest road, never on the weight limited
 * bridge, and never in another place's area than the one it is in.
 *
 * It is a placement of the client's physics only, like the fall recovery (`fall-recovery.ts`):
 * nothing here sends a transaction or writes the world store, so the chain's location and the
 * trip (CLAUDE.md section 7 rule 13) are never changed and no travel comes free. During a trip
 * the vehicle stays in the area it is in, so it never reaches a destination by a recovery.
 * Pure but for the small store at the end.
 */

/** Seconds of trying to drive without moving `STUCK_METERS` before the recovery is offered. */
export const STUCK_SECONDS = 8;
/** Moving this far from where the vehicle stood counts as moving, meters. */
export const STUCK_METERS = 1.5;
/** Seconds of trying to drive in water over the hubs before the recovery is offered. */
export const WATER_SECONDS = 8;
/** A vehicle whose up axis is lower than this lies on its side or its roof. */
export const TIPPED_UPRIGHT = 0.5;
/** Seconds on its side before the recovery is offered. */
export const TIPPED_SECONDS = 2;
/** The throttle counts as trying to drive from this share. */
export const TRYING_THROTTLE = 0.3;
/** How far the recovery looks for the last firm ground or a road first, meters. */
export const RECOVER_REACH_METERS = 80;
/** The road is sampled this often for the nearest lane, meters. */
const ROAD_SAMPLE_METERS = 2;
/** No recovery stands on the weight limited bridge or this close to its ends, meters. */
export const BRIDGE_KEEP_METERS = 12;
/** The vehicle is set down this far over the ground, so no wheel starts inside it. */
export const RECOVER_LIFT_METERS = 0.15;
/** On foot, the recovery of a vehicle in deep water is offered within this distance, meters. */
export const ON_FOOT_REACH_METERS = 40;

/** Why the recovery is offered. */
export type RecoveryReason = 'stuck' | 'water' | 'deep' | 'tipped';

/** What the watch remembers between steps. */
export interface StuckWatch {
  anchorX: number;
  anchorZ: number;
  /** Seconds of trying to drive since the vehicle last moved `STUCK_METERS`. */
  trying: number;
  /** Seconds of trying to drive in water over the hubs. */
  wading: number;
  /** Seconds on its side. */
  tipped: number;
}

export function createStuckWatch(): StuckWatch {
  return { anchorX: NaN, anchorZ: NaN, trying: 0, wading: 0, tipped: 0 };
}

/** Forgets everything: the vehicle was just placed. */
export function resetStuckWatch(watch: StuckWatch): void {
  watch.anchorX = NaN;
  watch.anchorZ = NaN;
  watch.trying = 0;
  watch.wading = 0;
  watch.tipped = 0;
}

/** One step of the vehicle as the watch sees it. */
export interface StuckSample {
  readonly x: number;
  readonly z: number;
  /** The driver's throttle, -1 to 1; 0 while nobody drives. */
  readonly throttle: number;
  readonly band: WaterBand;
  /** The height of the body's up axis (`uprightOfRotation`). */
  readonly upright: number;
  readonly step: number;
}

/** Notes a step and tells why the recovery should be offered now, or undefined. */
export function watchStuck(watch: StuckWatch, sample: StuckSample): RecoveryReason | undefined {
  const trying = Math.abs(sample.throttle) >= TRYING_THROTTLE;
  const moved =
    !Number.isFinite(watch.anchorX) ||
    Math.hypot(sample.x - watch.anchorX, sample.z - watch.anchorZ) > STUCK_METERS;
  if (moved) {
    watch.anchorX = sample.x;
    watch.anchorZ = sample.z;
    watch.trying = 0;
  } else if (trying) {
    watch.trying += sample.step;
  }
  const overHubs = sample.band === 'medium' || sample.band === 'deep';
  if (!overHubs) watch.wading = 0;
  else if (trying) watch.wading += sample.step;
  watch.tipped = sample.upright < TIPPED_UPRIGHT ? watch.tipped + sample.step : 0;

  if (sample.band === 'deep') return 'deep';
  if (watch.tipped >= TIPPED_SECONDS) return 'tipped';
  if (watch.trying >= STUCK_SECONDS) return 'stuck';
  if (watch.wading >= WATER_SECONDS) return 'water';
  return undefined;
}

/** The world as the recovery needs it: injected, so the choice stays pure and testable. */
export interface RecoveryWorld {
  /** The place whose area holds a point (`areaAt`), undefined between places. */
  readonly areaAt: (x: number, z: number) => LocationId | undefined;
  /** True where there is no water (`waterSurfaceAt`). */
  readonly dry: (x: number, z: number) => boolean;
  /** The height of the surface a wheel rolls on (`groundHeight` of `route.ts`). */
  readonly groundAt: (x: number, z: number) => number;
  /** The lanes the recovery may use: points on the roads (`roadLanes`). */
  readonly lanes: readonly RoadLane[];
}

/** A point of a road where a vehicle may stand, in its lane. */
export interface RoadLane {
  readonly x: number;
  readonly z: number;
  /** The direction of the road at the point (either way along it). */
  readonly heading: number;
  /** Half the road's width there, meters. */
  readonly half: number;
}

let lanesCache: readonly RoadLane[] | undefined;

/**
 * The center line of every road sampled every `ROAD_SAMPLE_METERS`, without the weight limited
 * bridge and `BRIDGE_KEEP_METERS` of road on either side of it. Built once.
 */
export function roadLanes(): readonly RoadLane[] {
  if (lanesCache !== undefined) return lanesCache;
  const lanes: RoadLane[] = [];
  for (const lakeId of LAKE_IDS) {
    const road = roadOf(lakeId);
    const bridge = bridgeOf(lakeId);
    for (let index = 1; index < road.length; index += 1) {
      const a = road[index - 1];
      const b = road[index];
      if (a === undefined || b === undefined) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length <= 1e-6) continue;
      const heading = headingOf(b.x - a.x, b.z - a.z);
      const samples = Math.max(1, Math.ceil(length / ROAD_SAMPLE_METERS));
      for (let sample = 0; sample < samples; sample += 1) {
        const share = sample / samples;
        const meters = a.meters + (b.meters - a.meters) * share;
        if (
          bridge !== undefined &&
          meters > bridge.start - BRIDGE_KEEP_METERS &&
          meters < bridge.end + BRIDGE_KEEP_METERS
        ) {
          continue;
        }
        lanes.push({
          x: a.x + (b.x - a.x) * share,
          z: a.z + (b.z - a.z) * share,
          heading,
          half: (a.width + (b.width - a.width) * share) / 2,
        });
      }
    }
  }
  lanesCache = lanes;
  return lanes;
}

/** Turns a heading by half a turn, in (-PI, PI]. */
function reversed(heading: number): number {
  return heading > 0 ? heading - Math.PI : heading + Math.PI;
}

/** The smallest angle between two headings, radians. */
function turnBetween(a: number, b: number): number {
  const turn = Math.abs(a - b) % (2 * Math.PI);
  return turn > Math.PI ? 2 * Math.PI - turn : turn;
}

/**
 * The vehicle in the lane of `lane` that goes the way nearer to `heading` (traffic keeps right:
 * the lane is a quarter of the road's width right of the center line).
 */
export function lanePose(lane: RoadLane, heading: number, groundAt: RecoveryWorld['groundAt']) {
  const way =
    turnBetween(lane.heading, heading) <= Math.PI / 2 ? lane.heading : reversed(lane.heading);
  const forward = forwardOf(way);
  const offset = lane.half / 2;
  const x = lane.x - forward.z * offset;
  const z = lane.z + forward.x * offset;
  return { x, z, heading: way, y: groundAt(x, z) + RECOVER_LIFT_METERS, pitch: 0 };
}

/**
 * Where the recovery stands a vehicle at `from`, facing `heading`: the nearer of the last firm
 * ground it stood on (`firm`) and the nearest road lane, both dry and in the same area as the
 * vehicle (or both outside every area), preferring those within `RECOVER_REACH_METERS`; else
 * `fallback()` (the parking place, or the route during a trip) when it lies in the same area.
 * Undefined when nothing fits: the vehicle then stays.
 */
export function recoveryPose(
  from: Place,
  heading: number,
  firm: GroundPose | undefined,
  world: RecoveryWorld,
  fallback: () => GroundPose,
): GroundPose | undefined {
  const area = world.areaAt(from.x, from.z);
  const fits = (x: number, z: number) => world.areaAt(x, z) === area && world.dry(x, z);
  let best: GroundPose | undefined;
  let bestDistance = Infinity;
  if (firm !== undefined && fits(firm.x, firm.z)) {
    best = { ...firm, y: firm.y + RECOVER_LIFT_METERS, pitch: 0 };
    bestDistance = Math.hypot(firm.x - from.x, firm.z - from.z);
  }
  let nearestLane: RoadLane | undefined;
  let laneDistance = Infinity;
  for (const lane of world.lanes) {
    const distance = Math.hypot(lane.x - from.x, lane.z - from.z);
    if (distance >= laneDistance || !fits(lane.x, lane.z)) continue;
    nearestLane = lane;
    laneDistance = distance;
  }
  if (nearestLane !== undefined && laneDistance < bestDistance) {
    const pose = lanePose(nearestLane, heading, world.groundAt);
    if (fits(pose.x, pose.z)) {
      best = pose;
      bestDistance = laneDistance;
    }
  }
  if (best !== undefined && bestDistance <= RECOVER_REACH_METERS) return best;
  const last = fallback();
  if (fits(last.x, last.z)) {
    const lastDistance = Math.hypot(last.x - from.x, last.z - from.z);
    if (best === undefined || lastDistance < bestDistance) return last;
  }
  return best;
}

/** The recovery as the HUD sees it: the offer and the presses. Presentation only. */
export interface RecoveryState {
  /** Why the recovery is offered now, or undefined when it is not. */
  readonly offer: RecoveryReason | undefined;
  /** Counts the presses; the vehicle acts on each new value. */
  readonly requests: number;
  readonly setOffer: (offer: RecoveryReason | undefined) => void;
  readonly request: () => void;
}

export const useRecoveryStore = create<RecoveryState>()((set, get) => ({
  offer: undefined,
  requests: 0,
  setOffer(offer) {
    if (get().offer !== offer) set({ offer });
  },
  request() {
    if (get().offer !== undefined) set({ requests: get().requests + 1 });
  },
}));

/** The words of the prompt. */
export const RECOVER_LABEL = 'Recover vehicle';
