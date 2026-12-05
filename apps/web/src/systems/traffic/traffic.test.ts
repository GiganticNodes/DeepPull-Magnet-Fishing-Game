import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { MODEL_SLOTS } from '../../assets/manifest.ts';
import { CHARACTER_SLOTS } from '../../entities/characters/roster.ts';
import { areaAt, roadEdgeDistance } from '../world-layout.ts';
import {
  STOP_GAPS,
  createCar,
  createObstacle,
  placeCar,
  stepCar,
  type CarEvents,
  type CarState,
  type Obstacle,
  type TrafficWorld,
} from './car-brain.ts';
import { TRAFFIC_CAR_SPECS, TRAFFIC_MODELS } from './car-models.ts';
import { cornerSpread } from './k-turn.ts';
import { poolModels } from './model-mix.ts';
import {
  SINGLE_LANE_OFFSET_METERS,
  STOP_LINE_METERS,
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  roadWidthAt,
  trafficNetwork,
  valueOnEdge,
} from './traffic-network.ts';
import {
  SPAWN_MIN_METERS,
  TRAFFIC_CAP,
  TRAFFIC_DENSITY,
  findSpawn,
  outOfView,
  shouldDespawn,
  trafficDensity,
  trafficTarget,
} from './traffic-spawn.ts';

const network = trafficNetwork();
const SEDAN = TRAFFIC_CAR_SPECS['ambient-car-1'];
const DT = 1 / 30;

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface Rig {
  readonly cars: CarState[];
  readonly obstacles: Obstacle[];
  count: number;
  time: number;
  readonly random: () => number;
}

function rig(carCount: number, seed = 7): Rig {
  return {
    cars: Array.from({ length: carCount }, (_, index) => createCar(index, SEDAN)),
    obstacles: Array.from({ length: 64 }, createObstacle),
    count: 0,
    time: 0,
    random: seeded(seed),
  };
}

/** The obstacles of a frame: every car as two circles, then the extra ones of the test. */
/** The car at `index` of a rig; the rigs make every car they are asked for. */
function carAt(state: Rig, index: number): CarState {
  const car = state.cars[index];
  if (car === undefined) throw new Error(`No car ${String(index)} in the rig.`);
  return car;
}

function publish(state: Rig, extra: readonly Partial<Obstacle>[]): void {
  state.count = 0;
  for (const car of state.cars) {
    if (!car.active) continue;
    const reach = car.spec.halfLength - car.spec.halfWidth;
    for (const side of [1, -1]) {
      const obstacle = state.obstacles[state.count];
      if (obstacle === undefined) continue;
      obstacle.x = car.x + Math.sin(car.heading) * reach * side;
      obstacle.z = car.z + Math.cos(car.heading) * reach * side;
      obstacle.radius = car.spec.halfWidth;
      obstacle.speed = Math.abs(car.speed);
      obstacle.kind = car.mode === 'crash' ? 'wreck' : 'car';
      obstacle.owner = car.index;
      obstacle.group = car.index;
      state.count += 1;
    }
  }
  for (const item of extra) {
    const obstacle = state.obstacles[state.count];
    if (obstacle === undefined) continue;
    Object.assign(obstacle, createObstacle(), item);
    state.count += 1;
  }
}

function step(state: Rig, extra: readonly Partial<Obstacle>[] = []): CarEvents {
  publish(state, extra);
  const world: TrafficWorld = {
    network,
    time: state.time,
    cars: state.cars,
    obstacles: state.obstacles,
    obstacleCount: state.count,
    random: state.random,
  };
  const events: CarEvents = { honk: false };
  for (const car of state.cars) stepCar(car, world, DT, events);
  state.time += DT;
  return events;
}

function lanes(lakeId: number): { out: number; back: number } {
  const pair = network.lanes[lakeId - 1];
  if (pair === undefined) throw new Error('no lanes');
  return pair;
}

function edge(id: number) {
  const found = network.edges[id];
  if (found === undefined) throw new Error('no edge');
  return found;
}

const PROJECTION = createProjection();
const POINT = createEdgePoint();

/** True when a car's box (with `margin`) overlaps a circle. */
function touches(car: CarState, x: number, z: number, radius: number, margin = 0): boolean {
  const dx = x - car.x;
  const dz = z - car.z;
  const ahead = dx * Math.sin(car.heading) + dz * Math.cos(car.heading);
  const side = dx * Math.cos(car.heading) - dz * Math.sin(car.heading);
  const cx = Math.max(-car.spec.halfLength, Math.min(car.spec.halfLength, ahead));
  const cy = Math.max(-car.spec.halfWidth, Math.min(car.spec.halfWidth, side));
  return Math.hypot(ahead - cx, side - cy) < radius + margin;
}

describe('the traffic network', () => {
  it('has a lane each way on every road, keeping to the right', () => {
    expect(network.lanes).toHaveLength(LAKE_IDS.length);
    for (const lakeId of LAKE_IDS) {
      const { out, back } = lanes(lakeId);
      const outbound = edge(out);
      const inbound = edge(back);
      expect(outbound.outbound).toBe(true);
      expect(inbound.outbound).toBe(false);
      expect(outbound.opposite).toBe(back);
      // The lane back lies to the left of the lane out (seen driving out): keep right.
      const s = 40;
      pointOnEdge(inbound, inbound.length - s, POINT);
      projectOnEdge(outbound, POINT.x, POINT.z, PROJECTION);
      expect(PROJECTION.lateral).toBeGreaterThan(2.5);
      // Both lanes lie on the road surface.
      for (let index = 0; index < outbound.xs.length; index += 3) {
        expect(roadEdgeDistance(outbound.xs[index] ?? 0, outbound.zs[index] ?? 0)).toBeLessThan(
          -1.4,
        );
      }
    }
  });

  it('links every road to every other road across the junction', () => {
    expect(network.links).toHaveLength(LAKE_IDS.length * (LAKE_IDS.length - 1));
    for (const link of network.links) {
      const path = edge(link);
      expect(path.kind).toBe('link');
      expect(path.next).toHaveLength(1);
      for (let index = 0; index < path.xs.length; index += 1) {
        expect(Math.hypot(path.xs[index] ?? 0, path.zs[index] ?? 0)).toBeLessThan(
          STOP_LINE_METERS + 1,
        );
      }
      // Conflicts are mutual.
      for (const other of network.conflicts.get(link) ?? []) {
        expect(network.conflicts.get(other)?.has(link)).toBe(true);
      }
    }
    // Two left turns from opposite roads cross; a right turn and the opposite right turn do not.
    const crossings = [...network.conflicts.values()].reduce((sum, set) => sum + set.size, 0);
    expect(crossings).toBeGreaterThan(0);
  });

  it('turns back short of every lake and before the forest track narrows', () => {
    for (const lakeId of LAKE_IDS) {
      const outbound = edge(lanes(lakeId).out);
      const lastX = outbound.xs[outbound.xs.length - 1] ?? 0;
      const lastZ = outbound.zs[outbound.zs.length - 1] ?? 0;
      expect(areaAt(lastX, lastZ)).not.toBe(lakeId);
      const end = network.turnMeters[lakeId - 1] ?? 0;
      if (lakeId !== 1) {
        // No single lane stretch on these roads: wide enough to turn at the end.
        expect(roadWidthAt(lakeId, end)).toBeGreaterThan(6.5);
      }
    }
  });

  it('runs the old bridge as one lane with a lower speed', () => {
    const bridge = network.zones.find((zone) => zone.lakeId === 1);
    expect(bridge).toBeDefined();
    expect(bridge?.start).toBeLessThan(372);
    expect(bridge?.end).toBeGreaterThan(412);
    const outbound = edge(lanes(1).out);
    expect(outbound.zone).toBeDefined();
    const middle = ((outbound.zone?.start ?? 0) + (outbound.zone?.end ?? 0)) / 2;
    expect(valueOnEdge(outbound, outbound.offsets, middle)).toBeLessThan(SINGLE_LANE_OFFSET_METERS);
    expect(valueOnEdge(outbound, outbound.limits, middle)).toBeLessThanOrEqual(5.5);
  });

  it('lowers the speed limit in bends', () => {
    const quarry = edge(lanes(4).out);
    const limits = Array.from(quarry.limits);
    expect(Math.min(...limits)).toBeLessThan(Math.max(...limits));
  });
});

describe('a car on its lane', () => {
  it('keeps to its lane at the lane speed and slows for bends', () => {
    const state = rig(1);
    const car = carAt(state, 0);
    const lane = edge(lanes(4).out);
    placeCar(car, network, lane.id, 150, 8);
    let worst = 0;
    let fastest = 0;
    for (let frame = 0; frame < 30 * 60; frame += 1) {
      step(state);
      if (car.edge !== lane.id || car.mode !== 'drive') break;
      projectOnEdge(lane, car.x, car.z, PROJECTION);
      worst = Math.max(worst, Math.abs(PROJECTION.lateral));
      const limit = valueOnEdge(lane, lane.limits, car.s);
      fastest = Math.max(fastest, car.speed - limit);
    }
    expect(car.s).toBeGreaterThan(400);
    expect(worst).toBeLessThan(0.45);
    expect(fastest).toBeLessThan(0.6);
  });

  it('brakes for the player standing on the lane, keeps its gap, and honks', () => {
    const state = rig(1);
    const car = carAt(state, 0);
    const lane = edge(lanes(3).out);
    placeCar(car, network, lane.id, 150, 10);
    pointOnEdge(lane, 230, POINT);
    const player = { x: POINT.x, z: POINT.z, radius: 0.35, kind: 'player' as const, group: -10 };
    let honked = false;
    let closest = Infinity;
    // Until it stands and has honked, before it would try to pass.
    for (let frame = 0; frame < 30 * 11; frame += 1) {
      const events = step(state, [player]);
      honked ||= events.honk;
      const front = Math.hypot(car.x - player.x, car.z - player.z) - SEDAN.halfLength;
      closest = Math.min(closest, front);
      if (car.blockedFor > 3) break;
    }
    expect(car.speed).toBeLessThan(0.05);
    expect(closest).toBeGreaterThan(STOP_GAPS.player - 0.5);
    expect(honked).toBe(true);
    // The player stays put: the car goes around, never touching.
    let touched = false;
    for (let frame = 0; frame < 30 * 20; frame += 1) {
      step(state, [player]);
      if (touches(car, player.x, player.z, player.radius, 0.3)) touched = true;
    }
    expect(touched).toBe(false);
    expect(car.s).toBeGreaterThan(240);
  });

  it('passes a vehicle standing in its lane when the other lane is free, then returns', () => {
    const state = rig(1);
    const car = carAt(state, 0);
    const lane = edge(lanes(3).out);
    placeCar(car, network, lane.id, 150, 8);
    pointOnEdge(lane, 215, POINT);
    const parked = [-1.6, 0, 1.6].map((along) => ({
      x: POINT.x + Math.sin(POINT.heading) * along,
      z: POINT.z + Math.cos(POINT.heading) * along,
      radius: 1.1,
      kind: 'vehicle' as const,
      group: -11,
    }));
    let touched = false;
    for (let frame = 0; frame < 30 * 40; frame += 1) {
      step(state, parked);
      for (const part of parked) {
        if (touches(car, part.x, part.z, part.radius)) touched = true;
      }
      if (car.s > 260) break;
    }
    expect(touched).toBe(false);
    expect(car.s).toBeGreaterThan(240);
    for (let frame = 0; frame < 30 * 8; frame += 1) step(state, parked);
    projectOnEdge(lane, car.x, car.z, PROJECTION);
    expect(Math.abs(PROJECTION.lateral)).toBeLessThan(0.5);
  });

  it('waits behind a standing vehicle while a car comes the other way', () => {
    const state = rig(2);
    const car = carAt(state, 0);
    const oncoming = carAt(state, 1);
    const lane = edge(lanes(3).out);
    placeCar(car, network, lane.id, 150, 6);
    const back = edge(lane.opposite);
    // The oncoming car is held far away by its own obstacle so it stays in its lane.
    placeCar(oncoming, network, back.id, back.length - 245, 0);
    pointOnEdge(lane, 200, POINT);
    const parked = { x: POINT.x, z: POINT.z, radius: 1.1, kind: 'vehicle' as const, group: -11 };
    pointOnEdge(back, back.length - 230, POINT);
    const wall = { x: POINT.x, z: POINT.z, radius: 1, kind: 'wreck' as const, group: -12 };
    let passed = false;
    for (let frame = 0; frame < 30 * 10; frame += 1) {
      step(state, [parked, wall]);
      if (car.avoidTarget !== 0) passed = true;
    }
    expect(passed).toBe(false);
    expect(car.speed).toBeLessThan(0.05);
  });

  it('turns around at the end of its lane inside the road and drives back', () => {
    const state = rig(1);
    const car = carAt(state, 0);
    const lane = edge(lanes(2).out);
    placeCar(car, network, lane.id, lane.length - 30, 5);
    let bound = 0;
    let worst = -Infinity;
    for (let frame = 0; frame < 30 * 60; frame += 1) {
      step(state);
      if (car.mode === 'turn') {
        bound = car.turn.bound;
        const spread = cornerSpread(car, car.turn);
        worst = Math.max(worst, spread.left - bound, -bound - spread.right);
      }
      if (car.edge === lane.opposite && car.mode === 'drive' && car.speed > 3) break;
    }
    expect(bound).toBeGreaterThan(0);
    expect(worst).toBeLessThan(0.05);
    expect(car.edge).toBe(lane.opposite);
    expect(car.mode).toBe('drive');
  });
});

describe('the junction', () => {
  it('lets one car at a time onto crossing paths, the first to stop first', () => {
    const state = rig(2, 3);
    const north = carAt(state, 0);
    const east = carAt(state, 1);
    const fromNorth = edge(lanes(1).back);
    const fromEast = edge(lanes(2).back);
    placeCar(north, network, fromNorth.id, fromNorth.length - 30, 6);
    placeCar(east, network, fromEast.id, fromEast.length - 45, 6);
    // Both go straight on: north to south and east to west cross.
    north.next = fromNorth.next.find((link) => edge(link).lakeId === 3) ?? -1;
    east.next = fromEast.next.find((link) => edge(link).lakeId === 4) ?? -1;
    expect(network.conflicts.get(north.next)?.has(east.next)).toBe(true);
    let both = false;
    let order: string[] = [];
    for (let frame = 0; frame < 30 * 40; frame += 1) {
      step(state);
      const northIn = edge(north.edge).kind === 'link';
      const eastIn = edge(east.edge).kind === 'link';
      if (northIn && eastIn) both = true;
      if (northIn && !order.includes('north')) order = [...order, 'north'];
      if (eastIn && !order.includes('east')) order = [...order, 'east'];
    }
    expect(both).toBe(false);
    expect(order).toEqual(['north', 'east']);
    // Both crossed and drive on.
    expect(edge(north.edge).lakeId).toBe(3);
    expect(edge(east.edge).lakeId).toBe(4);
  });

  it('stops every car at the line before it crosses', () => {
    const state = rig(1, 5);
    const car = carAt(state, 0);
    const lane = edge(lanes(3).back);
    placeCar(car, network, lane.id, lane.length - 60, 8);
    let stopped = false;
    for (let frame = 0; frame < 30 * 20; frame += 1) {
      step(state);
      if (car.edge === lane.id && car.speed < 0.05) stopped = true;
      if (edge(car.edge).kind === 'link') break;
    }
    expect(stopped).toBe(true);
    expect(edge(car.edge).kind).toBe('link');
  });
});

describe('the old bridge', () => {
  it('is driven by one direction at a time', () => {
    const state = rig(2, 11);
    const outCar = carAt(state, 0);
    const backCar = carAt(state, 1);
    const outbound = edge(lanes(1).out);
    const inbound = edge(lanes(1).back);
    const outZone = outbound.zone;
    const backZone = inbound.zone;
    if (outZone === undefined || backZone === undefined) throw new Error('no bridge');
    placeCar(outCar, network, outbound.id, outZone.start - 60, 5);
    placeCar(backCar, network, inbound.id, backZone.start - 55, 5);
    let together = false;
    const crossed = { out: false, back: false };
    for (let frame = 0; frame < 30 * 60; frame += 1) {
      step(state);
      const outOn =
        outCar.edge === outbound.id && outCar.s + 2 > outZone.start && outCar.s - 2 < outZone.end;
      const backOn =
        backCar.edge === inbound.id &&
        backCar.s + 2 > backZone.start &&
        backCar.s - 2 < backZone.end;
      if (outOn && backOn) together = true;
      if (outCar.edge === outbound.id && outCar.s > outZone.end) crossed.out = true;
      if (backCar.edge === inbound.id && backCar.s > backZone.end) crossed.back = true;
    }
    expect(together).toBe(false);
    expect(crossed).toEqual({ out: true, back: true });
  });
});

describe('spawning', () => {
  const view = { x: 0, z: 0, forwardX: 0, forwardZ: 1 };

  it('knows what the camera sees', () => {
    expect(outOfView(view, 0, 50)).toBe(false);
    expect(outOfView(view, 0, -50)).toBe(true);
    expect(outOfView(view, 60, 5)).toBe(true);
    expect(outOfView(view, 0, 600)).toBe(false);
  });

  it('puts new cars on a lane, out of view and away from the player', () => {
    const random = seeded(21);
    const cars = Array.from({ length: 8 }, (_, index) => createCar(index, SEDAN));
    let found = 0;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const spot = findSpawn(network, view, view, cars, random);
      if (spot === undefined) continue;
      found += 1;
      pointOnEdge(edge(spot.edge), spot.s, POINT);
      expect(outOfView(view, POINT.x, POINT.z)).toBe(true);
      expect(Math.hypot(POINT.x, POINT.z)).toBeGreaterThanOrEqual(SPAWN_MIN_METERS);
      expect(edge(spot.edge).kind).toBe('lane');
    }
    expect(found).toBeGreaterThan(20);
  });

  it('lets cars go only out of view, or far away', () => {
    const car = createCar(0, SEDAN);
    const lane = edge(lanes(3).out);
    placeCar(car, network, lane.id, 150, 8);
    // In front of the camera at Town, 150 m off: stays.
    const looking = { x: car.x, z: car.z - 150, forwardX: 0, forwardZ: 1 };
    expect(shouldDespawn(car, looking, looking, true)).toBe(false);
    const away = { x: car.x, z: car.z - 150, forwardX: 0, forwardZ: -1 };
    expect(shouldDespawn(car, away, away, true)).toBe(true);
    expect(shouldDespawn(car, away, away, false)).toBe(false);
    const far = { x: car.x + 400, z: car.z, forwardX: -1, forwardZ: 0 };
    expect(shouldDespawn(car, far, far, false)).toBe(true);
  });

  it('fills Town most, a settlement less, and the wild not at all', () => {
    expect(trafficDensity(network, 0, 0)).toBe(TRAFFIC_DENSITY.town);
    expect(trafficTarget(network, 0, 0, 'high')).toBe(TRAFFIC_CAP.high);
    const quarry = edge(lanes(4).out);
    // The fuel stop's settlement on the Quarry Lake road, and the open road before it.
    const settled = quarry.roadMeters.findIndex((meters) => meters > 880);
    const open = quarry.roadMeters.findIndex((meters) => meters > 520);
    expect(trafficDensity(network, quarry.xs[settled] ?? 0, quarry.zs[settled] ?? 0)).toBe(
      TRAFFIC_DENSITY.settlement,
    );
    expect(trafficDensity(network, quarry.xs[open] ?? 0, quarry.zs[open] ?? 0)).toBe(
      TRAFFIC_DENSITY.road,
    );
    expect(trafficTarget(network, 5_000, 5_000, 'high')).toBe(0);
    for (const quality of ['low', 'medium', 'high'] as const) {
      expect(trafficTarget(network, 0, 0, quality)).toBeLessThanOrEqual(TRAFFIC_CAP[quality]);
    }
  });
});

describe('the traffic models', () => {
  it('are the ambient cars only, never an upgrade vehicle or a character', () => {
    const upgrades = ['starter-car', 'pickup', 'heavy-truck', 'crane-truck', 'tow-truck'];
    const characters = new Set<string>(Object.values(CHARACTER_SLOTS));
    for (const model of poolModels(TRAFFIC_CAP.high)) {
      expect(TRAFFIC_MODELS).toContain(model);
      expect(upgrades).not.toContain(model);
      expect(characters.has(model)).toBe(false);
    }
    for (const model of TRAFFIC_MODELS) {
      expect(MODEL_SLOTS.find((slot) => slot.id === model)?.group).toBe('vehicles');
      expect(TRAFFIC_CAR_SPECS[model].slot).toBe(model);
    }
  });
});
