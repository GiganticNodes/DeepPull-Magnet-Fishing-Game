import { describe, expect, it } from 'vitest';

import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import {
  STOP_GAPS,
  createCar,
  placeCar,
  stepCar,
  type CarEvents,
  type CarState,
  type TrafficWorld,
} from './car-brain.ts';
import { TRAFFIC_CAR_SPECS, type TrafficModelId } from './car-models.ts';
import { wrapAngle } from './car-motion.ts';
import { laneNeighbors, pickModel, poolModels } from './model-mix.ts';
import { laneShares } from './traffic-density.ts';
import {
  PLAYER_GROUP,
  VEHICLE_GROUP,
  addBox,
  addCars,
  addCircle,
  createObstacleList,
  type ObstacleList,
} from './traffic-obstacles.ts';
import {
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  trafficNetwork,
  valueOnEdge,
  type TrafficEdge,
} from './traffic-network.ts';
import {
  CROSS_SPACING_METERS,
  findSpawn,
  shouldDespawn,
  spawnClearOf,
  trafficTarget,
  type ViewPoint,
} from './traffic-spawn.ts';
import {
  DEADLOCK_SECONDS,
  JAM_SECONDS,
  RECOVER_SECONDS,
  TURN_KEEP_METERS,
  pickNext,
  shouldBackOff,
  zoneHoldMeters,
} from './traffic-unstick.ts';

/**
 * The ambient traffic never jams for good (bug 44): cars waiting for each other give way, a car
 * turning around gets room, the single lane bridge is waited for where the lanes are apart, stuck
 * cars go once unseen, and minutes of traffic at the busiest places run without a car standing
 * for long. Everything runs the pure brains, as the scene does, without rendering.
 */

const network = trafficNetwork();
const DT = 1 / 30;
const POINT = createEdgePoint();
const PROJECTION = createProjection();

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function edge(id: number): TrafficEdge {
  const found = network.edges[id];
  if (found === undefined) throw new Error(`No edge ${String(id)}.`);
  return found;
}

function lanes(lakeId: number): { out: number; back: number } {
  const pair = network.lanes[lakeId - 1];
  if (pair === undefined) throw new Error('No lanes.');
  return pair;
}

/** A place beside a lane: `lateral` meters to its left at `s`, facing along it plus `turn`. */
function beside(lane: TrafficEdge, s: number, lateral: number, turn = 0) {
  pointOnEdge(lane, s, POINT);
  return {
    x: POINT.x + Math.cos(POINT.heading) * lateral,
    z: POINT.z - Math.sin(POINT.heading) * lateral,
    heading: POINT.heading + turn,
  };
}

interface Parked {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

/** A small world of cars, the way `AmbientTraffic.tsx` steps them. */
class Sim {
  readonly cars: CarState[];
  readonly obstacles: ObstacleList = createObstacleList(192);
  readonly world: TrafficWorld & { time: number; obstacleCount: number };
  readonly events: CarEvents = { honk: false };
  /** The player's vehicle standing somewhere, and the player on foot. */
  vehicle: Parked | undefined;
  player: { x: number; z: number } | undefined;

  constructor(models: readonly TrafficModelId[], seed = 7) {
    this.cars = models.map((model, index) => createCar(index, TRAFFIC_CAR_SPECS[model]));
    this.world = {
      network,
      time: 0,
      cars: this.cars,
      obstacles: this.obstacles.items,
      obstacleCount: 0,
      random: seeded(seed),
    };
  }

  car(index: number): CarState {
    const car = this.cars[index];
    if (car === undefined) throw new Error(`No car ${String(index)}.`);
    return car;
  }

  gather(): void {
    const { obstacles } = this;
    obstacles.count = 0;
    addCars(obstacles, this.cars);
    if (this.player !== undefined) {
      addCircle(obstacles, this.player.x, this.player.z, 0.55, 0, 'player', PLAYER_GROUP);
    }
    if (this.vehicle !== undefined) {
      const spec = VEHICLE_SPECS[1];
      const { x, z, heading } = this.vehicle;
      addBox(
        obstacles,
        x,
        z,
        heading,
        spec.width / 2,
        spec.length / 2,
        0,
        'vehicle',
        VEHICLE_GROUP,
      );
    }
    this.world.obstacleCount = obstacles.count;
  }

  step(): void {
    this.gather();
    this.world.time += DT;
    for (const car of this.cars) stepCar(car, this.world, DT, this.events);
  }

  run(seconds: number, each?: () => void): void {
    for (let frame = 0; frame < seconds / DT; frame += 1) {
      this.step();
      each?.();
    }
  }
}

/** True when a car's box comes within `radius` of a point. */
function touchesPoint(car: CarState, x: number, z: number, radius: number): boolean {
  const dx = x - car.x;
  const dz = z - car.z;
  const ahead = dx * Math.sin(car.heading) + dz * Math.cos(car.heading);
  const left = dx * Math.cos(car.heading) - dz * Math.sin(car.heading);
  const outX = Math.max(0, Math.abs(ahead) - car.spec.halfLength);
  const outZ = Math.max(0, Math.abs(left) - car.spec.halfWidth);
  return Math.hypot(outX, outZ) < radius;
}

/** True when two cars' boxes overlap (separating axes). */
function overlap(a: CarState, b: CarState): boolean {
  const axes = [a.heading, a.heading + Math.PI / 2, b.heading, b.heading + Math.PI / 2];
  for (const axis of axes) {
    const ax = Math.sin(axis);
    const az = Math.cos(axis);
    const extent = (car: CarState) =>
      Math.abs(Math.sin(car.heading) * ax + Math.cos(car.heading) * az) * car.spec.halfLength +
      Math.abs(Math.cos(car.heading) * ax - Math.sin(car.heading) * az) * car.spec.halfWidth;
    const gap = Math.abs((b.x - a.x) * ax + (b.z - a.z) * az);
    if (gap > extent(a) + extent(b)) return false;
  }
  return true;
}

describe('a deadlock between two cars', () => {
  it('has exactly one car give way, by priority', () => {
    const sim = new Sim(['ambient-car-1', 'ambient-car-3']);
    const lane = edge(lanes(3).out);
    placeCar(sim.car(0), network, lane.id, 200, 0);
    placeCar(sim.car(1), network, lane.opposite, edge(lane.opposite).length - 300, 0);
    sim.gather();
    const [a, b] = [sim.car(0), sim.car(1)];
    a.waitOn = 1;
    b.waitOn = 0;
    a.stuckFor = DEADLOCK_SECONDS + 1;
    b.stuckFor = DEADLOCK_SECONDS + 1;
    // Between equals the higher index gives way.
    expect([shouldBackOff(a, sim.world), shouldBackOff(b, sim.world)]).toEqual([false, true]);
    // A car pulled out to pass keeps priority over one in its own lane.
    b.avoidTarget = 2;
    expect([shouldBackOff(a, sim.world), shouldBackOff(b, sim.world)]).toEqual([true, false]);
    // Not yet: a short wait is no deadlock.
    a.stuckFor = DEADLOCK_SECONDS / 2;
    expect(shouldBackOff(a, sim.world)).toBe(false);
    expect(shouldBackOff(b, sim.world)).toBe(false);
    // A chain without a cycle (a queue) is no deadlock either.
    a.stuckFor = DEADLOCK_SECONDS + 1;
    b.waitOn = -1;
    expect(shouldBackOff(a, sim.world)).toBe(false);
  });

  it('clears when a car passing the parked vehicle meets one coming the other way', () => {
    const sim = new Sim(['ambient-car-1', 'ambient-car-2']);
    const lane = edge(lanes(3).out);
    const back = edge(lane.opposite);
    const passer = sim.car(0);
    const oncoming = sim.car(1);
    // The player's vehicle stands in the lane; the passer pulls out around it.
    sim.vehicle = beside(lane, 230, 0);
    placeCar(passer, network, lane.id, 200, 6);
    for (let frame = 0; frame < 20 / DT && passer.lateral < 2; frame += 1) sim.step();
    expect(passer.avoidTarget).toBeGreaterThan(0);
    // Out in the other lane beside the vehicle, a car comes round the bend the other way: the
    // two stop nose to nose.
    const passerOnBack = back.length - passer.s;
    placeCar(oncoming, network, back.id, passerOnBack - 12, 3);
    let together = 0;
    let touched = false;
    let backedOff = false;
    let passed = false;
    let cleared = false;
    sim.run(60, () => {
      if (overlap(passer, oncoming)) touched = true;
      passed ||= passer.edge !== lane.id || passer.s > 260;
      // The other car drove on past where the passer stood, onto the next road or further.
      cleared ||= oncoming.edge !== back.id || oncoming.s > passerOnBack + 20;
      if (passer.backOff > 0 || oncoming.backOff > 0) backedOff = true;
      if (passer.speed < 0.3 && oncoming.speed < 0.3) together += DT;
      else together = 0;
      expect(together).toBeLessThan(DEADLOCK_SECONDS + 6);
    });
    expect(backedOff).toBe(true);
    expect(touched).toBe(false);
    // Both drove on: the passer past the vehicle, the other car past the passer.
    expect(passed).toBe(true);
    expect(cleared).toBe(true);
  });
});

describe('the player standing on a bend', () => {
  // The browser check of bug 44: the player on foot in the country road's lane on a bend, the
  // vehicle parked on the verge beside, and a second car coming up behind the first. The second
  // stood too close to pull out (its stop gap measured in 2 m path samples) and waited 40 s.
  it('lets every model pass, the second car of two included, never touching the player', () => {
    const lane = edge(lanes(1).out);
    const player = beside(lane, 280, 0);
    for (const model of ['ambient-car-1', 'ambient-car-2', 'ambient-car-3'] as const) {
      const sim = new Sim(['ambient-car-1', model]);
      sim.player = player;
      sim.vehicle = beside(lane, 280, -3.6);
      placeCar(sim.car(0), network, lane.id, 200, 8);
      placeCar(sim.car(1), network, lane.id, 170, 8);
      let touched = false;
      let longest = 0;
      const passed = new Set<number>();
      sim.run(45, () => {
        for (const car of sim.cars) {
          if (touchesPoint(car, player.x, player.z, 0.55)) touched = true;
          if (car.edge !== lane.id || car.s > 300) passed.add(car.index);
          longest = Math.max(longest, car.stuckFor);
        }
      });
      expect(touched).toBe(false);
      expect(passed.size).toBe(2);
      expect(longest).toBeLessThan(15);
    }
  });
});

describe('a car turning around', () => {
  it('gets room from the car behind it, and both turn and drive back', () => {
    const sim = new Sim(['ambient-car-2', 'ambient-car-1', 'ambient-car-3']);
    const lane = edge(lanes(2).out);
    placeCar(sim.car(0), network, lane.id, lane.length - 28, 5);
    placeCar(sim.car(1), network, lane.id, lane.length - 40, 5);
    placeCar(sim.car(2), network, lane.id, lane.length - 52, 5);
    const turned = new Set<number>();
    let waited = Infinity;
    sim.run(90, () => {
      const turning = sim.car(0);
      const follower = sim.car(1);
      // The follower stands back while the first car turns: its front stays out of the turn.
      if (turning.mode === 'turn' && follower.mode === 'drive' && follower.speed < 0.1) {
        waited = Math.min(waited, lane.length - follower.s - follower.spec.halfLength);
      }
      for (const a of sim.cars) {
        for (const b of sim.cars) if (a.index < b.index) expect(overlap(a, b)).toBe(false);
        if (a.edge === lane.opposite && a.mode === 'drive') turned.add(a.index);
      }
    });
    expect(waited).toBeGreaterThan(TURN_KEEP_METERS - 1);
    expect(turned.size).toBe(3);
    expect(TURN_KEEP_METERS).toBeGreaterThan(STOP_GAPS.car);
  });

  it('goes the other way when something stands in the way of a leg', () => {
    const sim = new Sim(['ambient-car-1']);
    const lane = edge(lanes(2).out);
    const car = sim.car(0);
    placeCar(car, network, lane.id, lane.length - 20, 4);
    // The player walks up right behind the car once it turns: the reversing leg is held.
    let legsWhileHeld = 0;
    let turned = false;
    sim.run(60, () => {
      if (car.edge === lane.opposite && car.mode === 'drive') turned = true;
      if (car.mode === 'turn' && car.turn.legs === 1 && sim.player === undefined) {
        sim.player = {
          x: car.x - Math.sin(car.heading) * (car.spec.halfLength + 1),
          z: car.z - Math.cos(car.heading) * (car.spec.halfLength + 1),
        };
      }
      if (car.mode === 'turn') legsWhileHeld = car.turn.legs;
    });
    expect(legsWhileHeld).toBeGreaterThan(1);
    expect(turned).toBe(true);
  });
});

describe('the old bridge', () => {
  it('is waited for where the lanes are still apart, so a car coming out passes', () => {
    const outbound = edge(lanes(1).out);
    const inbound = edge(outbound.opposite);
    const zone = outbound.zone;
    if (zone === undefined) throw new Error('No single lane stretch.');
    const hold = zoneHoldMeters(outbound);
    // The lanes are fully apart where the waiting car's front stops.
    const full = valueOnEdge(outbound, outbound.offsets, zone.start - 40);
    expect(valueOnEdge(outbound, outbound.offsets, zone.start - hold)).toBeGreaterThan(full - 0.05);
    // A van holds the bridge coming the other way, a sedan arrives behind it on this side.
    const sim = new Sim(['ambient-car-2', 'ambient-car-1', 'ambient-car-2']);
    const inZone = inbound.zone;
    if (inZone === undefined) throw new Error('No single lane stretch.');
    placeCar(sim.car(0), network, inbound.id, inZone.start + 10, 5);
    placeCar(sim.car(1), network, inbound.id, inZone.start - 2, 5);
    placeCar(sim.car(2), network, outbound.id, zone.start - 60, 9);
    let waited = 0;
    let touched = false;
    const crossed = new Set<number>();
    sim.run(80, () => {
      const waiting = sim.car(2);
      if (waiting.speed < 0.3 && waiting.edge === outbound.id && waiting.s < zone.start) {
        waited += DT;
        // Standing back where the lanes are apart.
        expect(waiting.s + waiting.spec.halfLength).toBeLessThan(zone.start - hold + 0.5);
      }
      if (overlap(sim.car(2), sim.car(0)) || overlap(sim.car(2), sim.car(1))) touched = true;
      for (const car of sim.cars) {
        const end = car.edge === inbound.id ? inZone.end : zone.end;
        if (
          car.zoneClaim < 0 &&
          car.s > end + 10 &&
          (car.edge === inbound.id || car.edge === outbound.id)
        ) {
          crossed.add(car.index);
        }
      }
    });
    expect(waited).toBeGreaterThan(1);
    expect(touched).toBe(false);
    // Everyone crossed.
    expect(crossed.size).toBe(3);
  });
});

describe('a stuck car', () => {
  it('counts the time it stands, and goes once nobody sees it', () => {
    const sim = new Sim(['ambient-car-3']);
    const lane = edge(lanes(4).out);
    const car = sim.car(0);
    placeCar(car, network, lane.id, 300, 8);
    // The player stands in the middle of the road, in a narrow spot it cannot pass.
    const spot = beside(lane, 330, 1.6);
    sim.player = { x: spot.x, z: spot.z };
    sim.vehicle = beside(lane, 333, 0, 0.3);
    sim.run(RECOVER_SECONDS + 8);
    expect(car.stuckFor).toBeGreaterThan(RECOVER_SECONDS);
    const focus = { x: spot.x, z: spot.z };
    // The camera looks at the car: it stays. It looks away: it goes.
    const at: ViewPoint = {
      x: spot.x,
      z: spot.z,
      forwardX: car.x - spot.x,
      forwardZ: car.z - spot.z,
    };
    const away: ViewPoint = { ...at, forwardX: -at.forwardX, forwardZ: -at.forwardZ };
    expect(shouldDespawn(car, focus, at, false)).toBe(false);
    expect(shouldDespawn(car, focus, away, false)).toBe(true);
    // A car that drives on resets its timer.
    sim.player = undefined;
    sim.vehicle = undefined;
    sim.run(4);
    expect(car.stuckFor).toBe(0);
  });

  it('turns around behind a car held as long by the player blocking the road', () => {
    const sim = new Sim(['ambient-car-1', 'ambient-car-3']);
    const lane = edge(lanes(3).out);
    // The vehicle stands across the whole road, nobody can pass.
    sim.vehicle = beside(lane, 260, 1.7, Math.PI / 2);
    placeCar(sim.car(0), network, lane.id, 200, 6);
    placeCar(sim.car(1), network, lane.id, 180, 6);
    const turned = new Set<number>();
    sim.run(150, () => {
      for (const car of sim.cars) {
        if (car.edge === lane.opposite && car.mode === 'drive' && car.speed > 1) {
          turned.add(car.index);
        }
      }
    });
    expect(turned.size).toBe(2);
  });

  it('takes another road at the junction than one jammed by the player', () => {
    const sim = new Sim(['ambient-car-1', 'ambient-car-2']);
    const forest = edge(lanes(2).out);
    const jammed = sim.car(0);
    placeCar(jammed, network, forest.id, 40, 0);
    jammed.stuckFor = JAM_SECONDS + 1;
    // Every link from the City River road that leads into the forest road is passed over.
    const city = edge(lanes(3).back);
    for (let roll = 0; roll < 1; roll += 0.05) {
      const next = pickNext(sim.world, city, roll);
      expect(edge(next).next[0]).not.toBe(forest.id);
    }
    jammed.stuckFor = 0;
    const picks = new Set<number>();
    for (let roll = 0; roll < 1; roll += 0.05)
      picks.add(edge(pickNext(sim.world, city, roll)).next[0] ?? -1);
    expect(picks.has(forest.id)).toBe(true);
  });
});

describe('spawning', () => {
  it('never puts a car on another, on the player, or on the parked vehicle', () => {
    const models = poolModels(24);
    const random = seeded(99);
    const lane = edge(lanes(3).out);
    for (let round = 0; round < 6; round += 1) {
      const sim = new Sim(models, 50 + round);
      const focus = beside(lane, 120 + round * 60, 0);
      sim.vehicle = beside(lane, 120 + round * 60 + 90, -1.2, 0.4);
      sim.player = { x: focus.x + 1, z: focus.z };
      const view: ViewPoint = { x: focus.x, z: focus.z, forwardX: 0, forwardZ: 1 };
      sim.gather();
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const spot = findSpawn(network, focus, view, sim.cars, random, 16, {
          covered: true,
          obstacles: sim.obstacles,
        });
        if (spot === undefined) continue;
        const neighbors = laneNeighbors(sim.cars, spot.edge, spot.s, {
          ahead: undefined,
          behind: undefined,
        });
        const model = pickModel(random, neighbors, (slot) =>
          sim.cars.some((car) => !car.active && car.spec.slot === slot),
        );
        const free = sim.cars.find((car) => !car.active && car.spec.slot === model);
        if (free === undefined) break;
        placeCar(free, network, spot.edge, spot.s, spot.speed);
        sim.gather();
      }
      const out = sim.cars.filter((car) => car.active);
      expect(out.length).toBeGreaterThan(4);
      for (const a of out) {
        for (const b of out) {
          if (a.index >= b.index) continue;
          expect(overlap(a, b)).toBe(false);
          if (a.edge === b.edge) {
            expect(Math.abs(a.s - b.s) - a.spec.halfLength - b.spec.halfLength).toBeGreaterThan(
              STOP_GAPS.car,
            );
          }
        }
        const parked = vehicle(sim);
        expect(Math.hypot(a.x - parked.x, a.z - parked.z)).toBeGreaterThan(CROSS_SPACING_METERS);
      }
      // And the check itself: a spot right behind the parked vehicle is refused.
      const parked = vehicle(sim);
      projectOnEdge(lane, parked.x, parked.z, PROJECTION);
      expect(spawnClearOf(network, sim.obstacles, lane.id, PROJECTION.s - 15, 10)).toBe(false);
    }
  });
});

function vehicle(sim: Sim): Parked {
  if (sim.vehicle === undefined) throw new Error('No vehicle.');
  return sim.vehicle;
}

describe('a car in a bend', () => {
  it('keeps to its lane and faces along it all through the curve', () => {
    // The tightest bend of the Quarry Lake road, both ways.
    for (const id of [lanes(4).out, lanes(4).back]) {
      const lane = edge(id);
      let tightest = 40;
      let lowest = Infinity;
      for (let s = 40; s < lane.length - 60; s += 4) {
        const limit = valueOnEdge(lane, lane.limits, s);
        if (limit < lowest) {
          lowest = limit;
          tightest = s;
        }
      }
      const sim = new Sim(['ambient-car-2']);
      const car = sim.car(0);
      placeCar(car, network, lane.id, tightest - 40, 8);
      let worstLateral = 0;
      let worstHeading = 0;
      sim.run(12, () => {
        if (car.edge !== lane.id) return;
        projectOnEdge(lane, car.x, car.z, PROJECTION);
        pointOnEdge(lane, PROJECTION.s, POINT, PROJECTION.segment);
        worstLateral = Math.max(worstLateral, Math.abs(PROJECTION.lateral));
        worstHeading = Math.max(worstHeading, Math.abs(wrapAngle(car.heading - POINT.heading)));
      });
      expect(car.s).toBeGreaterThan(tightest + 20);
      expect(worstLateral).toBeLessThan(0.45);
      // Never sideways: within about 14 degrees of the lane.
      expect(worstHeading).toBeLessThan(0.25);
    }
  });

  it('steers back smoothly onto its lane after being knocked off it', () => {
    const sim = new Sim(['ambient-car-1']);
    const lane = edge(lanes(3).out);
    const car = sim.car(0);
    placeCar(car, network, lane.id, 150, 4);
    const off = beside(lane, 150, -1.4, 0.4);
    car.x = off.x;
    car.z = off.z;
    car.heading = off.heading;
    let worstTurn = 0;
    let last = car.heading;
    sim.run(10, () => {
      worstTurn = Math.max(worstTurn, Math.abs(wrapAngle(car.heading - last)) / DT);
      last = car.heading;
    });
    projectOnEdge(lane, car.x, car.z, PROJECTION);
    expect(Math.abs(PROJECTION.lateral)).toBeLessThan(0.3);
    // No snap: the heading turns as a car's can.
    expect(worstTurn).toBeLessThan(1.2);
  });
});

/**
 * Minutes of traffic around a place, as the scene runs it: the cars the lanes want, spawned out
 * of view, taken away when the scene would. Returns the longest any car stood still.
 */
function traffic(
  focus: { x: number; z: number; heading: number },
  minutes: number,
  seed: number,
  setup?: (sim: Sim) => void,
  lookAround = false,
): { longest: number; cars: number } {
  const sim = new Sim(poolModels(24), seed);
  setup?.(sim);
  const view = {
    x: focus.x - Math.sin(focus.heading) * 8,
    z: focus.z - Math.cos(focus.heading) * 8,
    forwardX: Math.sin(focus.heading),
    forwardZ: Math.cos(focus.heading),
  };
  const shares = laneShares(network, focus.x, focus.z);
  const target = trafficTarget(network, focus.x, focus.z, 'high');
  const random = seeded(seed * 31);
  let check = 0;
  let longest = 0;
  let most = 0;
  for (let time = 0; time < minutes * 60; time += DT) {
    if (lookAround) {
      const angle = focus.heading + (time / 40) * Math.PI * 2;
      view.forwardX = Math.sin(angle);
      view.forwardZ = Math.cos(angle);
    }
    sim.gather();
    check -= DT;
    if (check <= 0) {
      check = 0.5;
      let active = sim.cars.filter((car) => car.active).length;
      for (const car of sim.cars) {
        if (car.active && shouldDespawn(car, focus, view, active > target)) {
          car.active = false;
          active -= 1;
          break;
        }
      }
      for (let count = 0; count < Math.min(2, target - active); count += 1) {
        const spot = findSpawn(network, focus, view, sim.cars, random, 16, {
          covered: time < 1,
          shares,
          obstacles: sim.obstacles,
        });
        if (spot === undefined) break;
        const neighbors = laneNeighbors(sim.cars, spot.edge, spot.s, {
          ahead: undefined,
          behind: undefined,
        });
        const model = pickModel(random, neighbors, (slot) =>
          sim.cars.some((car) => !car.active && car.spec.slot === slot),
        );
        const free = sim.cars.find((car) => !car.active && car.spec.slot === model);
        if (free !== undefined) placeCar(free, network, spot.edge, spot.s, spot.speed);
      }
      sim.gather();
    }
    sim.world.time += DT;
    for (const car of sim.cars) {
      stepCar(car, sim.world, DT, sim.events);
      if (car.active) longest = Math.max(longest, car.stuckFor);
    }
    most = Math.max(most, sim.cars.filter((car) => car.active).length);
  }
  return { longest, cars: most };
}

describe('minutes of traffic', () => {
  // The places the jams were found: Town by the forest road, the country road's curves and its
  // old bridge, and the main roads. The camera looks one way all along, so nothing is taken away
  // for being stuck: every wait must end on its own.
  const places: [string, number, number][] = [
    ['Town, the forest road', lanes(2).out, 40],
    ['Town, the City River road', lanes(3).out, 120],
    ['the country road, a curve', lanes(1).out, 150],
    ['the country road, before the bridge', lanes(1).out, 310],
    ['the country road, past the bridge', lanes(1).back, 250],
    ['the Quarry Lake road', lanes(4).out, 900],
  ];
  for (const [name, id, s] of places) {
    it(`never leaves a car standing for long: ${name}`, () => {
      const focus = beside(edge(id), s, 0);
      const { longest, cars } = traffic(focus, 6, 11 + id);
      expect(cars).toBeGreaterThan(2);
      // The longest wait is a queue at the junction or the bridge, never a jam.
      expect(longest).toBeLessThan(45);
    }, 60_000);
  }

  it('keeps flowing with the player parked on the road, the camera looking around', () => {
    const blocked: [number, number, number, number][] = [
      // The verge, the middle of the lane, and the other lane facing the wrong way.
      [lanes(1).out, 150, -1.6, 0],
      [lanes(1).out, 255, 0, 0],
      [lanes(3).out, 300, 3, Math.PI],
      [lanes(2).out, 60, 3, Math.PI],
    ];
    for (const [id, s, lateral, turn] of blocked) {
      const lane = edge(id);
      const focus = beside(lane, s, lateral, turn);
      const { longest } = traffic(
        focus,
        6,
        5 + id,
        (sim) => {
          sim.vehicle = focus;
        },
        true,
      );
      // A car held by the vehicle waits, honks, passes, turns around, or goes unseen.
      expect(longest).toBeLessThan(75);
    }
  }, 120_000);
});
