import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { MODEL_SLOTS } from '../../assets/manifest.ts';
import { TOW_TRUCK, VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import { QUALITIES } from '../quality.ts';
import { createCar, placeCar, type CarState } from './car-brain.ts';
import { FACTORY_PAINT, PAINT_PALETTE, linearRgb, pickPaint, repaint } from './car-paint.ts';
import { TRAFFIC_CAR_SPECS, TRAFFIC_MODELS, type TrafficModelId } from './car-models.ts';
import { MODEL_WEIGHTS, laneNeighbors, pickModel, poolModels } from './model-mix.ts';
import {
  LANE_DENSITY,
  PRESET_DENSITY,
  ROAD_CLASSES,
  TRAFFIC_CAP,
  laneShares,
  roadDensity,
  stretchAt,
  wantedCars,
} from './traffic-density.ts';
import { createEdgePoint, pointOnEdge, trafficNetwork } from './traffic-network.ts';
import {
  COVERED_MIN_METERS,
  CROSS_SPACING_METERS,
  SPAWN_MIN_METERS,
  findSpawn,
  hiddenByGround,
  outOfView,
  safeGap,
  spawnClear,
  type ViewPoint,
} from './traffic-spawn.ts';

const network = trafficNetwork();
const POINT = createEdgePoint();

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function lane(lakeId: number, outbound = true) {
  const pair = network.lanes[lakeId - 1];
  const edge = network.edges[outbound ? (pair?.out ?? -1) : (pair?.back ?? -1)];
  if (edge === undefined) throw new Error(`no lane on road ${String(lakeId)}`);
  return edge;
}

/** A point of the road of `lakeId` at `meters` from the junction, on its outbound lane. */
function roadPoint(lakeId: number, meters: number): { x: number; z: number } {
  const edge = lane(lakeId);
  const index = edge.roadMeters.findIndex((value) => value >= meters);
  return { x: edge.xs[index] ?? 0, z: edge.zs[index] ?? 0 };
}

/** A pool of cars of every model, as the scene holds it. */
function pool(): CarState[] {
  return poolModels(TRAFFIC_CAP.high).map((model, index) =>
    createCar(index, TRAFFIC_CAR_SPECS[model]),
  );
}

/**
 * Fills the pool around `focus` as the scene does: spots from `findSpawn`, each a model unlike
 * its lane neighbors, until `target` cars are out or no spot is found.
 */
function fill(
  cars: CarState[],
  focus: ViewPoint,
  target: number,
  random: () => number,
  covered = true,
): void {
  let active = cars.filter((car) => car.active).length;
  for (let round = 0; round < 400 && active < target; round += 1) {
    const spot = findSpawn(network, focus, focus, cars, random, 16, { covered });
    if (spot === undefined) continue;
    const free = (slot: TrafficModelId) =>
      cars.some((car) => !car.active && car.spec.slot === slot);
    const model = pickModel(random, laneNeighbors(cars, spot.edge, spot.s), free);
    const car = cars.find((each) => !each.active && each.spec.slot === model);
    if (car === undefined) continue;
    placeCar(car, network, spot.edge, spot.s, spot.speed);
    active += 1;
  }
}

describe('traffic density', () => {
  it('ranks the stretches: Town core, Town, settlements, open road', () => {
    for (const roadClass of ['main', 'country', 'track'] as const) {
      expect(LANE_DENSITY.core[roadClass]).toBeGreaterThan(LANE_DENSITY.town[roadClass]);
      expect(LANE_DENSITY.town[roadClass]).toBeGreaterThan(LANE_DENSITY.settlement[roadClass]);
      expect(LANE_DENSITY.settlement[roadClass]).toBeGreaterThan(LANE_DENSITY.open[roadClass]);
    }
    expect(LANE_DENSITY.open.main).toBeGreaterThan(LANE_DENSITY.open.country);
    expect(LANE_DENSITY.settlement.main).toBeGreaterThan(LANE_DENSITY.settlement.country);
    expect(stretchAt(1, 20)).toBe('core');
    expect(stretchAt(3, 100)).toBe('town');
    // The fuel stop on the Quarry Lake road, and the open road before it.
    expect(stretchAt(4, 880)).toBe('settlement');
    expect(stretchAt(4, 520)).toBe('open');
    expect(roadDensity(3, 520)).toBe(LANE_DENSITY.open.main);
    expect(roadDensity(1, 400)).toBe(LANE_DENSITY.open.country);
  });

  it('classes the City River and Quarry Lake roads as main, Village Pond as country', () => {
    expect(ROAD_CLASSES[3]).toBe('main');
    expect(ROAD_CLASSES[4]).toBe('main');
    expect(ROAD_CLASSES[1]).toBe('country');
    for (const lakeId of LAKE_IDS) expect(ROAD_CLASSES[lakeId]).toBeDefined();
  });

  it('wants the most cars in Town, fewer on the main roads, a few on the country road', () => {
    for (const quality of QUALITIES) {
      const town = wantedCars(network, 0, 0, quality);
      const main = wantedCars(network, roadPoint(3, 520).x, roadPoint(3, 520).z, quality);
      const country = wantedCars(network, roadPoint(1, 600).x, roadPoint(1, 600).z, quality);
      expect(town).toBe(TRAFFIC_CAP[quality]);
      expect(main).toBeLessThan(town);
      expect(country).toBeLessThan(main);
      expect(country).toBeGreaterThanOrEqual(1);
    }
    // The numbers the presets aim for: busy Town, steady main roads, a light country road.
    expect(wantedCars(network, 0, 0, 'medium')).toBeGreaterThanOrEqual(14);
    expect(wantedCars(network, roadPoint(3, 520).x, roadPoint(3, 520).z, 'high')).toBeGreaterThan(
      6,
    );
    expect(wantedCars(network, 5_000, 5_000, 'high')).toBe(0);
  });

  it('scales by the preset and never passes its cap', () => {
    expect(PRESET_DENSITY.low).toBeLessThan(PRESET_DENSITY.medium);
    expect(PRESET_DENSITY.medium).toBeLessThan(PRESET_DENSITY.high);
    expect(TRAFFIC_CAP.low).toBeLessThan(TRAFFIC_CAP.medium);
    expect(TRAFFIC_CAP.medium).toBeLessThan(TRAFFIC_CAP.high);
    for (const lakeId of LAKE_IDS) {
      for (const meters of [150, 400, 800, 1200]) {
        const { x, z } = roadPoint(lakeId, meters);
        const counts = QUALITIES.map((quality) => wantedCars(network, x, z, quality));
        expect(counts[0]).toBeLessThanOrEqual(counts[1] ?? 0);
        expect(counts[1]).toBeLessThanOrEqual(counts[2] ?? 0);
        for (const [index, quality] of QUALITIES.entries()) {
          expect(counts[index]).toBeLessThanOrEqual(TRAFFIC_CAP[quality]);
        }
      }
    }
  });

  it('asks for cars both ways on a main road', () => {
    const { x, z } = roadPoint(4, 600);
    const shares = laneShares(network, x, z);
    const out = shares.find((share) => share.edge === lane(4).id);
    const back = shares.find((share) => share.edge === lane(4, false).id);
    expect(out?.wanted).toBeGreaterThan(2);
    expect(back?.wanted).toBeCloseTo(out?.wanted ?? 0, 0);
  });
});

describe('the model mix', () => {
  it('uses only the ambient models, never the player vehicles or upgrades', () => {
    const upgrades = new Set<string>([
      'starter-car',
      'pickup',
      'heavy-truck',
      'crane-truck',
      'tow-truck',
    ]);
    for (const spec of Object.values(VEHICLE_SPECS)) upgrades.add(spec.slot);
    upgrades.add(TOW_TRUCK.slot);
    const models = poolModels(TRAFFIC_CAP.high);
    for (const model of models) {
      expect(TRAFFIC_MODELS).toContain(model);
      expect(upgrades.has(model)).toBe(false);
      expect(MODEL_SLOTS.find((slot) => slot.id === model)?.group).toBe('vehicles');
    }
    expect(new Set(models)).toEqual(new Set(TRAFFIC_MODELS));
  });

  it('holds enough of every model in the pool for its share of the cap', () => {
    const models = poolModels(TRAFFIC_CAP.high);
    for (const model of TRAFFIC_MODELS) {
      const count = models.filter((each) => each === model).length;
      expect(count).toBeGreaterThan(TRAFFIC_CAP.high * MODEL_WEIGHTS[model]);
    }
  });

  it('never picks the model of the car ahead or behind, and picks every model', () => {
    const random = seeded(5);
    const seen = new Map<TrafficModelId, number>();
    for (let round = 0; round < 3_000; round += 1) {
      const ahead = TRAFFIC_MODELS[round % 3];
      const behind = TRAFFIC_MODELS[(round * 7) % 3];
      const model = pickModel(random, { ahead, behind });
      expect(model).toBeDefined();
      expect(model).not.toBe(ahead);
      expect(model).not.toBe(behind);
      if (model !== undefined) seen.set(model, (seen.get(model) ?? 0) + 1);
    }
    for (const model of TRAFFIC_MODELS) expect(seen.get(model) ?? 0).toBeGreaterThan(300);
    // With no neighbors the weights show: sedans most, vans least.
    const free = new Map<TrafficModelId, number>();
    for (let round = 0; round < 6_000; round += 1) {
      const model = pickModel(random, { ahead: undefined, behind: undefined });
      if (model !== undefined) free.set(model, (free.get(model) ?? 0) + 1);
    }
    expect(free.get('ambient-car-1') ?? 0).toBeGreaterThan(free.get('ambient-car-2') ?? 0);
  });

  it('gives up rather than repeat a neighbor when the pool has nothing else free', () => {
    const onlySedans = (model: TrafficModelId) => model === 'ambient-car-1';
    expect(
      pickModel(seeded(2), { ahead: 'ambient-car-1', behind: undefined }, onlySedans),
    ).toBeUndefined();
  });

  it('fills every road with mixed cars: no two of a model in a row in a lane', () => {
    for (const [seed, focus] of [
      [11, { x: 0, z: 0, forwardX: 0, forwardZ: 1 }],
      [12, { ...roadPoint(3, 600), forwardX: 1, forwardZ: 0 }],
      [13, { ...roadPoint(4, 1100), forwardX: 0, forwardZ: -1 }],
    ] as const) {
      const cars = pool();
      fill(cars, focus, TRAFFIC_CAP.high, seeded(seed));
      const active = cars.filter((car) => car.active);
      expect(active.length).toBeGreaterThan(5);
      const byEdge = new Map<number, CarState[]>();
      for (const car of active) byEdge.set(car.edge, [...(byEdge.get(car.edge) ?? []), car]);
      const used = new Set<string>();
      for (const row of byEdge.values()) {
        row.sort((a, b) => a.s - b.s);
        for (let index = 1; index < row.length; index += 1) {
          expect(row[index]?.spec.slot).not.toBe(row[index - 1]?.spec.slot);
        }
        for (const car of row) used.add(car.spec.slot);
      }
      if (seed === 11) expect(used.size).toBe(TRAFFIC_MODELS.length);
    }
  });
});

describe('spawning with denser traffic', () => {
  it('keeps the safe gap to the cars of the lane, and room from every other car', () => {
    const cars = pool();
    fill(cars, { x: 0, z: 0, forwardX: 0, forwardZ: 1 }, TRAFFIC_CAP.high, seeded(31));
    const active = cars.filter((car) => car.active);
    for (const a of active) {
      for (const b of active) {
        if (a === b) continue;
        if (a.edge === b.edge) {
          const gap = Math.abs(a.s - b.s) - a.spec.halfLength - b.spec.halfLength;
          expect(gap).toBeGreaterThanOrEqual(safeGap(Math.min(a.speed, b.speed)) - 1e-6);
        } else {
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(
            CROSS_SPACING_METERS - 1e-6,
          );
        }
      }
    }
    // A spot in the braking distance of a car of the lane is refused.
    const first = active[0];
    if (first === undefined) throw new Error('no car');
    expect(spawnClear(network, cars, first.edge, first.s + 6, 10)).toBe(false);
  });

  it('safe gaps grow with speed', () => {
    expect(safeGap(15)).toBeGreaterThan(safeGap(8));
    expect(safeGap(15)).toBeGreaterThan(35);
    expect(safeGap(0)).toBeGreaterThan(1);
  });

  it('puts new cars out of view, never in front of the camera', () => {
    const random = seeded(41);
    for (const focus of [
      { x: 0, z: 0, forwardX: 0, forwardZ: 1 },
      { ...roadPoint(3, 500), forwardX: -1, forwardZ: 0.2 },
      { ...roadPoint(1, 300), forwardX: 0.3, forwardZ: -1 },
    ]) {
      const cars = pool();
      let found = 0;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const spot = findSpawn(network, focus, focus, cars, random);
        if (spot === undefined) continue;
        found += 1;
        const edge = network.edges[spot.edge];
        if (edge === undefined) throw new Error('no edge');
        pointOnEdge(edge, spot.s, POINT);
        expect(outOfView(focus, POINT.x, POINT.z)).toBe(true);
        expect(Math.hypot(POINT.x - focus.x, POINT.z - focus.z)).toBeGreaterThanOrEqual(
          SPAWN_MIN_METERS,
        );
      }
      expect(found).toBeGreaterThan(20);
    }
  });

  it('may put a car in view behind a hill, never one the camera sees over flat ground', () => {
    const view = { x: 0, y: 2, z: 0, forwardX: 0, forwardZ: 1 };
    const flat = () => 0;
    // A ridge 6 m high halfway along +Z.
    const ridge = (_x: number, z: number) => (z > 40 && z < 60 ? 6 : 0);
    expect(hiddenByGround(view, 0, 100, flat)).toBe(false);
    expect(hiddenByGround(view, 0, 100, ridge)).toBe(true);
    // Too close to be hidden by the ground, and no camera height: never hidden.
    expect(hiddenByGround(view, 0, 20, ridge)).toBe(false);
    expect(hiddenByGround({ x: 0, z: 0, forwardX: 0, forwardZ: 1 }, 0, 100, ridge)).toBe(false);
  });

  it('fills the world while the loading screen covers it, nearer and in view', () => {
    const focus = { x: 0, z: 0, forwardX: 0, forwardZ: 1 };
    const cars = pool();
    fill(cars, focus, TRAFFIC_CAP.medium, seeded(51), true);
    const active = cars.filter((car) => car.active);
    expect(active.length).toBe(TRAFFIC_CAP.medium);
    for (const car of active) {
      expect(Math.hypot(car.x, car.z)).toBeGreaterThanOrEqual(COVERED_MIN_METERS);
    }
    expect(active.some((car) => !outOfView(focus, car.x, car.z))).toBe(true);
  });
});

describe('the paint of the traffic cars', () => {
  it('picks every colour of the palette, the common ones most, and can avoid one', () => {
    const random = seeded(61);
    const counts = PAINT_PALETTE.map(() => 0);
    for (let round = 0; round < 10_000; round += 1) {
      const index = pickPaint(random, 1);
      expect(index).not.toBe(1);
      counts[index] = (counts[index] ?? 0) + 1;
    }
    for (const [index, count] of counts.entries())
      if (index !== 1) expect(count).toBeGreaterThan(0);
  });

  it('repaints the body and leaves glass, tyres, trim, primer, and lamps alone', () => {
    const red = linearRgb('A2262A');
    for (const model of TRAFFIC_MODELS) {
      const base = linearRgb(FACTORY_PAINT[model]);
      const painted = repaint(base, base, red);
      for (const [channel, value] of painted.entries()) {
        expect(value).toBeCloseTo(red[channel] ?? 0, 3);
      }
      // A darker, shaded texel of the same paint keeps its shade in the new colour.
      const shade = base.map((value) => value * 0.7) as [number, number, number];
      const shaded = repaint(shade, base, red);
      expect(shaded[0]).toBeCloseTo(red[0] * 0.7, 3);
    }
    // Colours from the asset scripts that are not body paint.
    const keep: [TrafficModelId, string][] = [
      ['ambient-car-1', '33424A'], // glass, dark end
      ['ambient-car-1', '3C3D3A'], // black trim
      ['ambient-car-1', '6E6658'], // tyre
      ['ambient-car-1', 'C9CED0'], // primer in the chips
      ['ambient-car-1', 'E8E0C0'], // headlamp lens
      ['ambient-car-2', 'D5CDAC'], // the van's lamp lens
      ['ambient-car-2', 'B9B2A6'], // the van's primer
      ['ambient-car-2', 'C49A66'], // crate wood
      ['ambient-car-2', '6F7D40'], // the van's green stripe
      ['ambient-car-3', 'D6D9CC'], // the city car's primer
      ['ambient-car-3', '33424A'], // glass
    ];
    for (const [model, hex] of keep) {
      const color = linearRgb(hex);
      const result = repaint(color, linearRgb(FACTORY_PAINT[model]), red);
      for (const [channel, value] of result.entries()) {
        expect(Math.abs(value - (color[channel] ?? 0))).toBeLessThan(0.01);
      }
    }
  });
});
