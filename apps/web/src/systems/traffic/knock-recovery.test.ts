import { describe, expect, it } from 'vitest';

import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import {
  createCar,
  placeCar,
  resumeDriving,
  stepCar,
  type CarEvents,
  type CarState,
  type TrafficWorld,
} from './car-brain.ts';
import { TRAFFIC_CAR_SPECS, type TrafficModelId } from './car-models.ts';
import { wrapAngle } from './car-motion.ts';
import {
  ANIMAL_GROUP_BASE,
  VEHICLE_GROUP,
  addBox,
  addCars,
  addCircle,
  createObstacleList,
} from './traffic-obstacles.ts';
import {
  createEdgePoint,
  createProjection,
  pointOnEdge,
  projectOnEdge,
  trafficNetwork,
  type TrafficEdge,
} from './traffic-network.ts';

/**
 * A car the player's vehicle knocked, or one shut in the junction by it, always gets going again
 * (bug 82): at the junction's middle, on its links, on a straight road and in a bend, facing any
 * way, in plain view (nothing here takes a car away), and the cars waiting at the junction flow
 * after it. Before the fix every knock inside the junction left a wreck, and a car on a link
 * held by the parked vehicle stood there, holding the whole junction, for as long as the vehicle
 * stayed. Everything runs the pure brains, as the scene does.
 */

const network = trafficNetwork();
const DT = 1 / 30;
const POINT = createEdgePoint();
const PROJECTION = createProjection();
const MODELS: readonly TrafficModelId[] = ['ambient-car-1', 'ambient-car-2', 'ambient-car-3'];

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

interface Pose {
  x: number;
  z: number;
  heading: number;
}

/** A place beside an edge: `lateral` meters to its left at `s`, facing along it plus `turn`. */
function beside(path: TrafficEdge, s: number, lateral: number, turn = 0): Pose {
  pointOnEdge(path, s, POINT);
  return {
    x: POINT.x + Math.cos(POINT.heading) * lateral,
    z: POINT.z - Math.sin(POINT.heading) * lateral,
    heading: wrapAngle(POINT.heading + turn),
  };
}

/** A small world of cars stepped the way `AmbientTraffic.tsx` steps them. */
class Sim {
  readonly cars: CarState[];
  readonly obstacles = createObstacleList(192);
  readonly world: TrafficWorld & { time: number; obstacleCount: number };
  readonly events: CarEvents = { honk: false };
  /** The player's vehicle parked somewhere, and standing animals. */
  vehicle: Pose | undefined;
  animals: { x: number; z: number }[] = [];

  constructor(count: number, seed = 5) {
    this.cars = Array.from({ length: count }, (_, index) =>
      createCar(index, TRAFFIC_CAR_SPECS[MODELS[index % MODELS.length] ?? 'ambient-car-1']),
    );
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

  step(): void {
    const { obstacles } = this;
    obstacles.count = 0;
    addCars(obstacles, this.cars);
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
    this.animals.forEach((animal, index) => {
      addCircle(obstacles, animal.x, animal.z, 0.6, 0, 'animal', ANIMAL_GROUP_BASE - index);
    });
    this.world.obstacleCount = obstacles.count;
    this.world.time += DT;
    for (const car of this.cars) stepCar(car, this.world, DT, this.events);
  }

  /** Steps until `done` holds, for at most `seconds`; returns the seconds it took or Infinity. */
  until(seconds: number, done: () => boolean, each?: () => void): number {
    for (let frame = 1; frame <= seconds / DT; frame += 1) {
      this.step();
      each?.();
      if (done()) return frame * DT;
    }
    return Infinity;
  }
}

/** Leaves car `car` where a knock threw it, at `pose`, and lets it settle (`resumeDriving`). */
function knock(car: CarState, pose: Pose): boolean {
  car.mode = 'crash';
  car.speed = 0;
  car.x = pose.x;
  car.z = pose.z;
  car.heading = pose.heading;
  return resumeDriving(car, network, 1);
}

/** True when the car drives on its path again: lined up with it, near it, and under way. */
function underWay(car: CarState): boolean {
  if (car.mode !== 'drive' || car.speed < 2) return false;
  const path = edge(car.edge);
  projectOnEdge(path, car.x, car.z, PROJECTION);
  pointOnEdge(path, Math.min(path.length, Math.max(0, PROJECTION.s)), POINT, PROJECTION.segment);
  return (
    Math.abs(PROJECTION.lateral) < 1.2 && Math.abs(wrapAngle(POINT.heading - car.heading)) < 0.4
  );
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

/** Puts two cars in the queue at the stop line of every road. */
function queueEverywhere(sim: Sim, first: number): void {
  let index = first;
  for (const lakeId of [1, 2, 3, 4]) {
    const lane = edge(lanes(lakeId).back);
    placeCar(sim.car(index), network, lane.id, lane.length - 8, 0);
    placeCar(sim.car(index + 1), network, lane.id, lane.length - 18, 0);
    index += 2;
  }
}

const TURNS = [0.8, -0.8, 1.6, -1.6, 2.6, -2.6, Math.PI];

describe('a car knocked in the junction', () => {
  it('always finds a lane or link to get back on, wherever it lands and whichever way it faces', () => {
    let found = 0;
    let total = 0;
    for (const link of network.links) {
      for (const share of [0.2, 0.5, 0.8]) {
        for (const lateral of [-2.5, 0, 2.5]) {
          for (const turn of [0, ...TURNS]) {
            const car = createCar(0, TRAFFIC_CAR_SPECS['ambient-car-1']);
            placeCar(car, network, link, 0, 0);
            total += 1;
            if (knock(car, beside(edge(link), edge(link).length * share, lateral, turn)))
              found += 1;
          }
        }
      }
    }
    expect(found).toBe(total);
  });

  it('drives on within 10 s from the middle and every link, at every angle, turning smoothly', () => {
    let slowest = 0;
    let sharpest = 0;
    for (const link of network.links) {
      for (const lateral of [-1.5, 0, 1.5]) {
        for (const turn of TURNS) {
          const sim = new Sim(1);
          const car = sim.car(0);
          placeCar(car, network, link, 0, 0);
          knock(car, beside(edge(link), edge(link).length / 2, lateral, turn));
          let last = car.heading;
          const took = sim.until(
            20,
            () => underWay(car),
            () => {
              sharpest = Math.max(sharpest, Math.abs(wrapAngle(car.heading - last)) / DT);
              last = car.heading;
            },
          );
          slowest = Math.max(slowest, took);
        }
      }
    }
    expect(slowest).toBeLessThan(10);
    // Backing and turning at walking pace: no snap.
    expect(sharpest).toBeLessThan(1.2);
  }, 60_000);

  it('gets clear without touching anyone, and the queues on every road flow after it', () => {
    for (const [link, turn] of [
      [network.links[1] ?? 0, 1],
      [network.links[5] ?? 0, -1.4],
      [network.links[9] ?? 0, 2.4],
    ] as const) {
      const sim = new Sim(9, link);
      const knocked = sim.car(0);
      placeCar(knocked, network, link, 0, 0);
      knock(knocked, beside(edge(link), edge(link).length / 2, 0.8, turn));
      queueEverywhere(sim, 1);
      const crossed = new Set<number>();
      let touched = false;
      const took = sim.until(
        60,
        () => crossed.size === sim.cars.length,
        () => {
          for (const car of sim.cars) {
            // Across: on a lane out of the junction again, after a link.
            if (edge(car.edge).kind === 'lane' && edge(car.edge).outbound && car.s > 12) {
              crossed.add(car.index);
            }
            if (car !== knocked && overlap(car, knocked)) touched = true;
          }
        },
      );
      expect(took).toBeLessThan(60);
      expect(touched).toBe(false);
    }
  }, 60_000);
});

describe('a car knocked on the open road', () => {
  it('gets back on its lane, or the other one when it faces back, within 12 s', () => {
    let slowest = 0;
    for (const [id, s] of [
      [lanes(3).out, 150],
      [lanes(1).out, 150],
      [lanes(4).back, 600],
    ] as const) {
      for (const lateral of [-3, -1.5, 1.5, 3]) {
        for (const turn of TURNS) {
          const sim = new Sim(1);
          const car = sim.car(0);
          placeCar(car, network, id, s, 0);
          expect(knock(car, beside(edge(id), s, lateral, turn))).toBe(true);
          // Facing back, the car takes the lane that runs its way.
          if (Math.abs(turn) > 2) expect(car.edge).toBe(edge(id).opposite);
          if (Math.abs(turn) < 1) expect(car.edge).toBe(id);
          slowest = Math.max(
            slowest,
            sim.until(20, () => underWay(car)),
          );
        }
      }
    }
    expect(slowest).toBeLessThan(12);
  }, 60_000);

  it('goes forward first when a car stands close behind it', () => {
    const sim = new Sim(2);
    const lane = edge(lanes(3).out);
    const knocked = sim.car(0);
    const behind = sim.car(1);
    placeCar(behind, network, lane.id, 140, 0);
    placeCar(knocked, network, lane.id, 146, 0);
    knock(knocked, beside(lane, 146, 1, 1.4));
    let touched = false;
    const took = sim.until(
      20,
      () => underWay(knocked),
      () => {
        if (overlap(knocked, behind)) touched = true;
      },
    );
    expect(took).toBeLessThan(15);
    expect(touched).toBe(false);
  });
});

describe('the player parked in a road out of the junction', () => {
  const north = () => edge(lanes(3).out);
  const parked = (): Pose => {
    const start = beside(north(), 7, 0.8, Math.PI - 0.3);
    return start;
  };

  it('no longer shuts the junction: the car held on its link takes another way, the rest flow', () => {
    const sim = new Sim(9);
    sim.vehicle = parked();
    // A car crossing from the east into the north road, held by the vehicle in the middle of
    // its turn (the developer's screenshot), and queues on every road.
    const held = sim.car(0);
    const fromEast = edge(lanes(2).back);
    const link = fromEast.next.find((id) => edge(id).next[0] === north().id) ?? -1;
    placeCar(held, network, link, 9, 0);
    held.granted = true;
    queueEverywhere(sim, 1);
    const crossed = new Set<number>();
    let intoNorth = 0;
    let touched = false;
    let heldGone = Infinity;
    let heldLane = -1;
    const took = sim.until(
      60,
      () => crossed.size === sim.cars.length,
      () => {
        for (const car of sim.cars) {
          const path = edge(car.edge);
          if (path.kind === 'lane' && path.outbound && car.s > 12) crossed.add(car.index);
          // Nobody else drives into the shut road.
          if (car !== held && path.kind === 'link' && path.next[0] === north().id) intoNorth += 1;
          if (car !== held && overlap(car, held)) touched = true;
        }
        if (heldGone === Infinity && edge(held.edge).kind === 'lane' && underWay(held)) {
          heldGone = sim.world.time;
          heldLane = held.edge;
        }
      },
    );
    // Held about 3 s in, it waits a moment, backs along its turn, and goes straight on instead.
    expect(heldGone).toBeLessThan(20);
    expect(heldLane).not.toBe(north().id);
    expect(took).toBeLessThan(60);
    expect(intoNorth).toBe(0);
    expect(touched).toBe(false);
  }, 30_000);

  it('backs out to the stop line when no way across is free, and goes once one frees up', () => {
    const sim = new Sim(1);
    sim.vehicle = parked();
    const held = sim.car(0);
    const fromEast = edge(lanes(2).back);
    const link = fromEast.next.find((id) => edge(id).next[0] === north().id) ?? -1;
    // Something stands at the far end of every other way across.
    for (const other of network.links) {
      if (other === link) continue;
      const path = edge(other);
      sim.animals.push(beside(path, path.length - 1, 0));
    }
    placeCar(held, network, link, 9, 0);
    held.granted = true;
    const out = sim.until(
      20,
      () =>
        held.mode === 'drive' &&
        held.edge === fromEast.id &&
        held.s + held.spec.halfLength < fromEast.length &&
        !held.granted,
    );
    expect(out).toBeLessThan(20);
    // Waiting at the line, it never drives back in while every way is shut.
    let backIn = false;
    sim.until(
      10,
      () => false,
      () => {
        if (edge(held.edge).kind === 'link') backIn = true;
      },
    );
    expect(backIn).toBe(false);
    // The animals wander off: it crosses, not into the shut road.
    sim.animals = [];
    sim.until(20, () => edge(held.edge).kind === 'link');
    expect(edge(held.edge).kind).toBe('link');
    expect(edge(held.edge).next[0]).not.toBe(north().id);
  }, 30_000);
});
