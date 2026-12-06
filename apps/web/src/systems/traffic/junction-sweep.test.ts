import { describe, expect, it } from 'vitest';

import { junctionMouth } from '../placement/access.ts';
import { roadJunctions } from '../placement/junctions.ts';
import { roadEdgeDistance } from '../world-layout.ts';
import {
  createCar,
  placeCar,
  stepCar,
  type CarEvents,
  type CarState,
  type TrafficWorld,
} from './car-brain.ts';
import { TRAFFIC_CAR_SPECS, type TrafficModelId } from './car-models.ts';
import { TRAFFIC_SHOULDER_METERS } from './corridors.ts';
import { footprintGap, type Footprint } from './footprint.ts';
import { WAIT_SETBACK_METERS } from './junction-turns.ts';
import { addCars, createObstacleList } from './traffic-obstacles.ts';
import { trafficNetwork, type TrafficEdge } from './traffic-network.ts';

/**
 * The swept path of every turn across the town junction (bug 88): a van turning right from the
 * south road into the west road clipped a small car waiting at the west road's stop line. Every
 * link is driven here by every traffic model through the real brains, the way the scene steps
 * them, and the body it sweeps must keep clear of the box of a car of any model waiting at the
 * line of every other approach (where such a car really stops), of every link that may be driven
 * at the same time, and of the ground beside the junction's mouth.
 */

const network = trafficNetwork();
const DT = 1 / 30;
const MODELS = Object.keys(TRAFFIC_CAR_SPECS) as TrafficModelId[];
/** The least room between a turning body and a waiting one, in meters. */
const WAIT_MARGIN_METERS = 0.3;
/** The least room between two bodies on links that may be driven at once, in meters. */
const PAIR_MARGIN_METERS = 0.25;

function edge(id: number): TrafficEdge {
  const found = network.edges[id];
  if (found === undefined) throw new Error(`No edge ${String(id)}.`);
  return found;
}

/** The lane a link starts from. */
function approachOf(link: number): TrafficEdge {
  const lane = network.edges.find((candidate) => candidate.next.includes(link));
  if (lane === undefined) throw new Error(`No approach to link ${String(link)}.`);
  return lane;
}

/** The link from the road of `from` into the road of `to` (lake ids). */
function linkBetween(from: number, to: number): number {
  const back = network.lanes[from - 1]?.back ?? -1;
  const id = edge(back).next.find((candidate) => edge(candidate).lakeId === to);
  if (id === undefined) throw new Error(`No link ${String(from)} to ${String(to)}.`);
  return id;
}

function bodyOf(car: CarState): Footprint {
  return {
    x: car.x,
    z: car.z,
    heading: car.heading,
    halfLength: car.spec.halfLength,
    halfWidth: car.spec.halfWidth,
  };
}

function corners(body: Footprint): { x: number; z: number }[] {
  const fx = Math.sin(body.heading);
  const fz = Math.cos(body.heading);
  const out: { x: number; z: number }[] = [];
  for (const along of [body.halfLength, -body.halfLength]) {
    for (const across of [body.halfWidth, -body.halfWidth]) {
      out.push({ x: body.x + fx * along + fz * across, z: body.z + fz * along - fx * across });
    }
  }
  return out;
}

/** A small world of cars stepped the way `AmbientTraffic.tsx` steps them. */
class Sim {
  readonly obstacles = createObstacleList(64);
  readonly world: TrafficWorld & { time: number; obstacleCount: number };
  readonly events: CarEvents = { honk: false };

  readonly cars: CarState[];

  constructor(cars: CarState[]) {
    this.cars = cars;
    this.world = {
      network,
      time: 0,
      cars,
      obstacles: this.obstacles.items,
      obstacleCount: 0,
      random: () => 0,
    };
  }

  step(): void {
    this.obstacles.count = 0;
    addCars(this.obstacles, this.cars);
    this.world.obstacleCount = this.obstacles.count;
    this.world.time += DT;
    for (const car of this.cars) stepCar(car, this.world, DT, this.events);
  }
}

interface Drive {
  /** Bodies from the stop on the approach to 30 m into the exit lane. */
  readonly swept: Footprint[];
  /** Bodies while the car's middle is on the link. */
  readonly onLink: Footprint[];
  /** Where the car stood at the line. */
  readonly waiting: Footprint;
}

/** Drives one car of `model` alone from 30 m short of the line across `link`. */
function driveAcross(link: number, model: TrafficModelId): Drive {
  const lane = approachOf(link);
  const exit = edge(link).next[0] ?? -1;
  const car = createCar(0, TRAFFIC_CAR_SPECS[model]);
  const sim = new Sim([car]);
  placeCar(car, network, lane.id, lane.length - 30, 8);
  car.next = link;
  const swept: Footprint[] = [];
  const onLink: Footprint[] = [];
  let waiting: Footprint | undefined;
  for (let frame = 0; frame < 40 / DT; frame += 1) {
    sim.step();
    if (car.edge === lane.id && waiting === undefined && car.speed < 0.05) waiting = bodyOf(car);
    if (waiting !== undefined) swept.push(bodyOf(car));
    if (car.edge === link) onLink.push(bodyOf(car));
    if (car.edge === exit && car.s > 30) break;
  }
  expect(car.edge, `link ${String(link)} ${model} gets across`).toBe(exit);
  if (waiting === undefined) throw new Error(`${model} never stopped at the line.`);
  return { swept, onLink, waiting };
}

const drives = new Map<number, Map<TrafficModelId, Drive>>();
for (const link of network.links) {
  const byModel = new Map<TrafficModelId, Drive>();
  for (const model of MODELS) byModel.set(model, driveAcross(link, model));
  drives.set(link, byModel);
}

function driveOf(link: number, model: TrafficModelId): Drive {
  const found = drives.get(link)?.get(model);
  if (found === undefined) throw new Error('No drive.');
  return found;
}

describe('junction turns (bug 88)', () => {
  it('stops every car at the set back line', () => {
    for (const link of network.links) {
      const lane = approachOf(link);
      for (const model of MODELS) {
        const { waiting } = driveOf(link, model);
        const end = { x: lane.xs[lane.xs.length - 1] ?? 0, z: lane.zs[lane.zs.length - 1] ?? 0 };
        const front = Math.hypot(end.x - waiting.x, end.z - waiting.z) - waiting.halfLength;
        expect(front).toBeGreaterThan(WAIT_SETBACK_METERS - 0.25);
        expect(front).toBeLessThan(WAIT_SETBACK_METERS + 0.25);
      }
    }
  });

  it('sweeps every turn clear of the cars waiting at the other lines', () => {
    for (const link of network.links) {
      const from = approachOf(link);
      for (const model of MODELS) {
        const { swept } = driveOf(link, model);
        for (const pair of network.lanes) {
          const lane = edge(pair.back);
          const first = lane.next[0];
          if (lane.id === from.id || first === undefined) continue;
          // Where a car of each model stood at that line.
          for (const waitingModel of MODELS) {
            const { waiting } = driveOf(first, waitingModel);
            let gap = Infinity;
            for (const body of swept) gap = Math.min(gap, footprintGap(body, waiting));
            expect(
              gap,
              `link ${String(link)} ${model} past ${waitingModel} waiting on lane ${String(lane.id)}`,
            ).toBeGreaterThanOrEqual(WAIT_MARGIN_METERS);
          }
        }
      }
    }
  });

  it('keeps links driven at the same time apart, and opposite left turns in conflict', () => {
    for (const a of network.links) {
      for (const b of network.links) {
        if (b <= a || approachOf(a).id === approachOf(b).id) continue;
        if (edge(a).next[0] === edge(b).next[0]) {
          // Two ways into one lane merge: one car at a time.
          expect(network.conflicts.get(a)?.has(b)).toBe(true);
          continue;
        }
        if (network.conflicts.get(a)?.has(b) === true) continue;
        for (const modelA of MODELS) {
          const bodiesA = driveOf(a, modelA).onLink.filter((_, index) => index % 2 === 0);
          for (const modelB of MODELS) {
            const bodiesB = driveOf(b, modelB).onLink.filter((_, index) => index % 2 === 0);
            let gap = Infinity;
            for (const bodyA of bodiesA) {
              for (const bodyB of bodiesB) gap = Math.min(gap, footprintGap(bodyA, bodyB));
            }
            expect(
              gap,
              `links ${String(a)} ${modelA} and ${String(b)} ${modelB}`,
            ).toBeGreaterThanOrEqual(PAIR_MARGIN_METERS);
          }
        }
      }
    }
    // South to east and north to west: two vans turning left at once met in the middle.
    expect(network.conflicts.get(linkBetween(1, 2))?.has(linkBetween(3, 4))).toBe(true);
    expect(network.conflicts.get(linkBetween(2, 3))?.has(linkBetween(4, 1))).toBe(true);
  });

  it('keeps every swept body in the junction mouth or on the road', () => {
    const junction = roadJunctions()[0];
    if (junction === undefined) throw new Error('No junction.');
    const mouth = junctionMouth(junction);
    const inMouth = (x: number, z: number) =>
      mouth.every((a, index) => {
        const b = mouth[(index + 1) % mouth.length] ?? a;
        return (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x) >= 0;
      });
    expect(mouth.length).toBeGreaterThan(2);
    for (const link of network.links) {
      for (const model of MODELS) {
        for (const body of driveOf(link, model).swept) {
          for (const corner of corners(body)) {
            if (inMouth(corner.x, corner.z)) continue;
            expect(roadEdgeDistance(corner.x, corner.z)).toBeLessThan(TRAFFIC_SHOULDER_METERS);
          }
        }
      }
    }
  });

  it('turns a van right from the south road past a city car waiting at the west line', () => {
    const van = createCar(0, TRAFFIC_CAR_SPECS['ambient-car-2']);
    const small = createCar(1, TRAFFIC_CAR_SPECS['ambient-car-3']);
    const sim = new Sim([van, small]);
    const south = edge(network.lanes[0]?.back ?? -1);
    const west = edge(network.lanes[3]?.back ?? -1);
    // The van has the junction; the small car rolls up to the west line to turn left, across the
    // van's way, so it stands there while the van turns in front of it.
    placeCar(van, network, south.id, south.length - 15, 6);
    van.next = linkBetween(1, 4);
    van.granted = true;
    placeCar(small, network, west.id, west.length - 8, 0);
    small.next = linkBetween(4, 1);
    let closest = Infinity;
    let crossed = false;
    for (let frame = 0; frame < 30 / DT && !crossed; frame += 1) {
      sim.step();
      if (small.edge === west.id && small.speed < 0.05) {
        closest = Math.min(closest, footprintGap(bodyOf(van), bodyOf(small)));
      }
      crossed = van.edge === network.lanes[3]?.out && van.s > 25;
    }
    expect(crossed).toBe(true);
    expect(closest).toBeLessThan(2);
    expect(closest).toBeGreaterThanOrEqual(WAIT_MARGIN_METERS);
  });
});
