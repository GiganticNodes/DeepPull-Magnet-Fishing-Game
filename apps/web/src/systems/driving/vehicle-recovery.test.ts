import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS } from '@deeppull/game-data';
import { beforeEach, describe, expect, it } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { frameOfSlug, frameToWorld } from '../locations/location-data.ts';
import { waterSurfaceAt } from '../locations/water-surface.ts';
import {
  areaAt,
  areaRadius,
  bridgeOf,
  forwardOf,
  placeOf,
  pointAlong,
  roadEdgeDistance,
} from '../world-layout.ts';
import { groundHeight, type GroundPose } from './route.ts';
import {
  BRIDGE_KEEP_METERS,
  RECOVER_LIFT_METERS,
  RECOVER_REACH_METERS,
  STUCK_METERS,
  STUCK_SECONDS,
  TIPPED_SECONDS,
  WATER_SECONDS,
  createStuckWatch,
  lanePose,
  recoveryPose,
  roadLanes,
  useRecoveryStore,
  watchStuck,
  type RecoveryWorld,
  type StuckSample,
  type StuckWatch,
} from './vehicle-recovery.ts';

const STEP = 1 / 60;

/** Runs the watch for `seconds` of the same sample; returns the last answer. */
function hold(watch: StuckWatch, seconds: number, sample: Omit<StuckSample, 'step'>) {
  let reason: ReturnType<typeof watchStuck>;
  for (let index = 0; index < Math.round(seconds / STEP); index += 1) {
    reason = watchStuck(watch, { ...sample, step: STEP });
  }
  return reason;
}

const STILL = { x: 10, z: 20, throttle: 0, band: 'dry', upright: 1 } as const;

describe('when "Recover vehicle" is offered', () => {
  it('after trying to drive for about 8 s without getting anywhere', () => {
    const watch = createStuckWatch();
    expect(hold(watch, STUCK_SECONDS - 0.5, { ...STILL, throttle: 1 })).toBeUndefined();
    expect(hold(watch, 0.6, { ...STILL, throttle: 1 })).toBe('stuck');
    // Reverse counts as trying too; any move of more than 1.5 m starts the count again.
    expect(
      watchStuck(watch, { ...STILL, x: 10 + STUCK_METERS + 0.1, throttle: -1, step: STEP }),
    ).toBeUndefined();
  });

  it('never while the player only stands at the wheel, or rocks back and forth in place', () => {
    const watch = createStuckWatch();
    expect(hold(watch, 30, STILL)).toBeUndefined();
    // A gentle touch of the throttle is not trying.
    expect(hold(watch, 30, { ...STILL, throttle: 0.2 })).toBeUndefined();
    const rocking = createStuckWatch();
    let reason: ReturnType<typeof watchStuck>;
    for (let index = 0; index < Math.round(STUCK_SECONDS / STEP) + 10; index += 1) {
      const x = 10 + Math.sin(index * STEP * 3);
      reason = watchStuck(rocking, { ...STILL, x, throttle: 1, step: STEP });
    }
    expect(reason).toBe('stuck');
  });

  it('after 8 s of driving in water over the hubs, even while it moves', () => {
    const watch = createStuckWatch();
    let reason: ReturnType<typeof watchStuck>;
    for (let index = 0; index < Math.round((WATER_SECONDS + 0.1) / STEP); index += 1) {
      reason = watchStuck(watch, {
        ...STILL,
        z: 20 + index * 0.05,
        band: 'medium',
        throttle: 1,
        step: STEP,
      });
    }
    expect(reason).toBe('water');
    // Back in shallow water the offer goes.
    expect(
      watchStuck(watch, { ...STILL, z: 99, band: 'shallow', throttle: 1, step: STEP }),
    ).toBeUndefined();
  });

  it('never for a drive through shallow water', () => {
    const watch = createStuckWatch();
    let reason: ReturnType<typeof watchStuck>;
    for (let index = 0; index < Math.round(30 / STEP); index += 1) {
      reason = watchStuck(watch, {
        ...STILL,
        z: index * 0.1,
        band: 'shallow',
        throttle: 1,
        step: STEP,
      });
    }
    expect(reason).toBeUndefined();
  });

  it('at once in water over the doors, and after 2 s on the side', () => {
    expect(watchStuck(createStuckWatch(), { ...STILL, band: 'deep', step: STEP })).toBe('deep');
    const watch = createStuckWatch();
    expect(hold(watch, TIPPED_SECONDS - 0.2, { ...STILL, upright: 0.1 })).toBeUndefined();
    expect(hold(watch, 0.3, { ...STILL, upright: 0.1 })).toBe('tipped');
  });
});

/** A flat test world: places inside |x| < 100 are Town, water east of x = 30, a road at z = 0. */
function testWorld(): RecoveryWorld {
  return {
    areaAt: (x) => (Math.abs(x) < 100 ? 0 : undefined),
    dry: (x) => x < 30,
    groundAt: () => 0.1,
    lanes: Array.from({ length: 200 }, (_, index) => ({
      x: -200 + index * 2,
      z: 0,
      heading: Math.PI / 2,
      half: 3.5,
    })),
  };
}

const PARKING: GroundPose = { x: -50, y: 0, z: -50, heading: 0, pitch: 0 };

describe('where the recovery puts the vehicle', () => {
  it('on the last firm ground when that is nearer than the road', () => {
    const firm: GroundPose = { x: 25, y: 0.3, z: 10, heading: 1, pitch: 0.1 };
    const pose = recoveryPose({ x: 35, z: 12 }, 0, firm, testWorld(), () => PARKING);
    expect(pose).toEqual({ ...firm, y: 0.3 + RECOVER_LIFT_METERS, pitch: 0 });
  });

  it('in the lane of the nearest dry road otherwise, facing the way the vehicle faced', () => {
    const east = recoveryPose({ x: 20, z: 15 }, Math.PI / 2, undefined, testWorld(), () => PARKING);
    expect(east).toMatchObject({ x: 20, heading: Math.PI / 2, y: 0.1 + RECOVER_LIFT_METERS });
    // Heading east (+X), the right lane lies toward +Z (`frameToWorld`: right of the heading).
    expect(east?.z).toBeCloseTo(1.75, 6);
    const west = recoveryPose(
      { x: 20, z: 15 },
      -Math.PI / 2,
      undefined,
      testWorld(),
      () => PARKING,
    );
    expect(west?.heading).toBeCloseTo(-Math.PI / 2, 9);
    expect(west?.z).toBeCloseTo(-1.75, 6);
  });

  it('never onto water and never into another area', () => {
    // In the water at x = 60: the nearest road point (x = 60) is wet, so the nearest dry lane.
    const pose = recoveryPose({ x: 60, z: 5 }, 0, undefined, testWorld(), () => PARKING);
    expect(pose?.x).toBeLessThan(30);
    // Outside Town (x = 150): the only dry lanes lie in Town, another area: none fits, and the
    // parking place lies in Town too, so the vehicle stays.
    const world: RecoveryWorld = { ...testWorld(), dry: () => true, lanes: [] };
    expect(recoveryPose({ x: 150, z: 5 }, 0, undefined, world, () => PARKING)).toBeUndefined();
  });

  it('falls back to the parking place, in the same area, when nothing is near', () => {
    const world: RecoveryWorld = { ...testWorld(), lanes: [] };
    expect(recoveryPose({ x: 0, z: 90 }, 0, undefined, world, () => PARKING)).toBe(PARKING);
  });
});

describe('the road lanes of the recovery', () => {
  it('keep off the weight limited bridge and its ends', () => {
    for (const lakeId of LAKE_IDS) {
      const span = bridgeOf(lakeId);
      if (span === undefined) continue;
      for (let meters = span.start; meters <= span.end; meters += 1) {
        const deck = pointAlong(lakeId, meters);
        for (const lane of roadLanes()) {
          expect(Math.hypot(lane.x - deck.x, lane.z - deck.z)).toBeGreaterThan(
            BRIDGE_KEEP_METERS - 1,
          );
        }
      }
    }
  });

  it('stand on the road surface, beside the center line', () => {
    for (const lane of roadLanes().filter((_, index) => index % 25 === 0)) {
      const pose = lanePose(lane, lane.heading, groundHeight);
      expect(roadEdgeDistance(pose.x, pose.z)).toBeLessThanOrEqual(0);
      expect(Math.hypot(pose.x - lane.x, pose.z - lane.z)).toBeCloseTo(lane.half / 2, 6);
    }
  });
});

/** The world as the game builds it, with the placeholder creek (no location loaded). */
const GAME_WORLD: RecoveryWorld = {
  areaAt,
  dry: (x, z) => waterSurfaceAt({}, x, z) === undefined,
  groundAt: (x, z) => groundHeight(x, z, undefined),
  lanes: roadLanes(),
};

describe('the recovery in the world (bug 151)', () => {
  beforeEach(() => {
    useRecoveryStore.setState({ offer: undefined, requests: 0 });
  });

  it('takes a car out of the creek under the truss bridge onto the road beside it', () => {
    const frame = frameOfSlug('bridge-creek');
    for (const across of [-30, -8, 8, 30]) {
      const from = frameToWorld(frame, across, -0.7);
      expect(waterSurfaceAt({}, from.x, from.z)).toBeDefined();
      const pose = recoveryPose(from, 0, undefined, GAME_WORLD, () => PARKING);
      expect(pose).toBeDefined();
      if (pose === undefined) continue;
      expect(Math.hypot(pose.x - from.x, pose.z - from.z)).toBeLessThan(RECOVER_REACH_METERS);
      expect(roadEdgeDistance(pose.x, pose.z)).toBeLessThanOrEqual(0);
      expect(GAME_WORLD.dry(pose.x, pose.z)).toBe(true);
      expect(areaAt(pose.x, pose.z)).toBe(areaAt(from.x, from.z));
    }
  });

  it('never changes the chain location: no store write, and the same area every time', () => {
    const before = useWorldStore.getState();
    useRecoveryStore.getState().setOffer('stuck');
    useRecoveryStore.getState().request();
    expect(useRecoveryStore.getState().requests).toBe(1);
    // Around the edge of every place, just inside and just outside, the target keeps the area.
    for (const location of [0, ...LAKE_IDS] as const) {
      const center = placeOf(location);
      const radius = areaRadius(location);
      for (let angle = 0; angle < 2 * Math.PI; angle += Math.PI / 8) {
        for (const reach of [radius - 3, radius + 3]) {
          const way = forwardOf(angle);
          const from = { x: center.x + way.x * reach, z: center.z + way.z * reach };
          const pose = recoveryPose(from, angle, undefined, GAME_WORLD, () => PARKING);
          if (pose !== undefined) expect(areaAt(pose.x, pose.z)).toBe(areaAt(from.x, from.z));
        }
      }
    }
    expect(useWorldStore.getState()).toBe(before);
  });

  it('is never offered or pressed into a transaction: the module reaches no chain code', () => {
    const source = readFileSync(path.join(import.meta.dirname, 'vehicle-recovery.ts'), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1] ?? '');
    expect(imports.length).toBeGreaterThan(0);
    for (const target of imports) {
      expect(target).not.toMatch(/chain|world-store|fhe-client|wagmi|viem/);
    }
  });

  it('ignores a press while nothing is offered', () => {
    useRecoveryStore.getState().request();
    expect(useRecoveryStore.getState().requests).toBe(0);
  });
});
