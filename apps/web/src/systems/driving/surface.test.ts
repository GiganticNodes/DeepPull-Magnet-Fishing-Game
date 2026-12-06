import { LAKE_IDS, NARROW_ROAD_METERS, WIDE_ROAD_METERS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { squareParts } from '../../scenes/town/town-models.ts';
import { SQUARE_RADIUS_METERS, townBuilding } from '../../scenes/town/town-layout.ts';
import { roadsideLots } from '../placement/roadside-lots.ts';
import { groundKindAt } from '../terrain/ground-kind.ts';
import { ROAD_SHOULDERS } from '../terrain/road-mesh.ts';
import {
  TOWN_RADIUS_METERS,
  areaAt,
  nearestRoad,
  placeOf,
  roadEdgeDistance,
  roadOf,
} from '../world-layout.ts';
import { SURFACE_GRIP } from './powertrain.ts';
import {
  bumpsAt,
  groundGripAt,
  groundUnderWheels,
  surfaceAt,
  surfaceGripAt,
  withPatches,
} from './surface.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

const PAVED = (WIDE_ROAD_METERS + NARROW_ROAD_METERS) / 2;
/** Outside a road's drawn outer edge (its widest shoulder) by a little. */
const OFF_ROAD = ROAD_SHOULDERS.asphalt + 0.3;

/** Road points between the places, with the way across the road at each. */
function roadPoints() {
  return LAKE_IDS.flatMap((lakeId) => {
    const road = roadOf(lakeId);
    return road.slice(1, -1).flatMap((point, index) => {
      const next = road[index + 2];
      if (next === undefined || areaAt(point.x, point.z) !== undefined) return [];
      const length = Math.hypot(next.x - point.x, next.z - point.z);
      if (length === 0) return [];
      // To the right of the road's direction.
      const across = { x: -(next.z - point.z) / length, z: (next.x - point.x) / length };
      return [{ point, across }];
    });
  });
}

describe('the ground under a vehicle', () => {
  it('is asphalt on the roads through Town, never a whole radius of it', () => {
    const town = placeOf(0);
    expect(surfaceAt(town.x, town.z)).toBe('asphalt');
  });

  it('is asphalt on the wide roads with gravel shoulders, dirt tracks with grass verges', () => {
    const points = roadPoints();
    const wide = points.filter(({ point }) => point.width > PAVED + 0.5);
    const narrow = points.filter(({ point }) => point.width < PAVED - 0.5);
    expect(wide.length).toBeGreaterThan(20);
    expect(narrow.length).toBeGreaterThan(20);
    let shoulders = 0;
    for (const { point, across } of wide.slice(0, 40)) {
      expect(surfaceAt(point.x, point.z)).toBe('asphalt');
      // Inside the edge line still asphalt, then the drawn gravel shoulder.
      const inside = point.width / 2 - 0.3;
      expect(surfaceAt(point.x + across.x * inside, point.z + across.z * inside)).toBe('asphalt');
      const shoulder = point.width / 2 + ROAD_SHOULDERS.asphalt * 0.5;
      const x = point.x + across.x * shoulder;
      const z = point.z + across.z * shoulder;
      // Unless another road passes there.
      if (nearestRoad(x, z).edge > 0 && groundKindAt(x, z) !== 'paving') {
        expect(groundKindAt(x, z)).toBe('shoulder');
        expect(surfaceAt(x, z)).toBe('gravel');
        shoulders += 1;
      }
    }
    expect(shoulders).toBeGreaterThan(20);
    for (const { point, across } of narrow.slice(0, 40)) {
      // The narrow road's dirt, or the planks where it crosses the creek.
      const kind = groundKindAt(point.x, point.z);
      expect(['track', 'deck']).toContain(kind);
      expect(surfaceAt(point.x, point.z)).toBe(kind === 'deck' ? 'paving' : 'gravel');
      if (kind === 'deck') continue;
      const verge = point.width / 2 + ROAD_SHOULDERS.track * 0.5;
      const x = point.x + across.x * verge;
      const z = point.z + across.z * verge;
      if (nearestRoad(x, z).edge > 0 && areaAt(x, z) === undefined) {
        expect(groundKindAt(x, z)).toBe('verge');
        expect(surfaceAt(x, z)).toBe('grass');
      }
    }
  });

  it('is grass off the roads between the places, gravel in a lake area', () => {
    let grass = 0;
    for (const { point, across } of roadPoints().slice(0, 200)) {
      const x = point.x + across.x * (point.width / 2 + 20);
      const z = point.z + across.z * (point.width / 2 + 20);
      if (areaAt(x, z) !== undefined || roadEdgeDistance(x, z) <= OFF_ROAD) continue;
      if (groundKindAt(x, z) !== 'field') continue; // a lot's paving
      expect(surfaceAt(x, z)).toBe('grass');
      grass += 1;
    }
    expect(grass).toBeGreaterThan(50);
    for (const lakeId of LAKE_IDS) {
      const lake = placeOf(lakeId);
      // A little off the middle of the area, away from its road.
      const x = lake.x + 8;
      const z = lake.z + 8;
      if (roadEdgeDistance(x, z) > OFF_ROAD) expect(surfaceAt(x, z)).toBe('gravel');
    }
  });

  it('hands over the grip of each kind of ground', () => {
    const town = placeOf(0);
    expect(surfaceGripAt(town.x, town.z)).toBe(SURFACE_GRIP.asphalt);
    const { asphalt, paving, gravel, grass } = SURFACE_GRIP;
    // Rougher, softer, and less grip from asphalt to paving to gravel to grass; no speed cap.
    expect(grass.rolling).toBeGreaterThan(gravel.rolling);
    expect(gravel.rolling).toBeGreaterThan(paving.rolling);
    expect(paving.rolling).toBeGreaterThan(asphalt.rolling);
    expect(gravel.roughness).toBeGreaterThan(paving.roughness * 3);
    expect(paving.traction).toBeLessThan(asphalt.traction);
    expect(paving.traction).toBeGreaterThan(gravel.traction);
    expect(grass.roughness).toBeGreaterThan(gravel.roughness);
    expect(gravel.roughness).toBeGreaterThan(0);
    expect(asphalt.roughness).toBe(0);
    expect(grass.traction).toBeLessThan(gravel.traction);
    expect(gravel.traction).toBeLessThan(asphalt.traction);
    expect(grass.slip).toBeLessThan(gravel.slip);
    expect(gravel.slip).toBeLessThan(asphalt.slip);
    for (const grip of [asphalt, paving, gravel, grass]) {
      expect(grip).not.toHaveProperty('topShare');
    }
  });

  it('gives a field firmer and softer patches, and keeps asphalt the same everywhere', () => {
    const town = placeOf(0);
    expect(groundGripAt(town.x, town.z)).toBe(SURFACE_GRIP.asphalt);
    expect(withPatches(SURFACE_GRIP.asphalt, 123, 456)).toBe(SURFACE_GRIP.asphalt);
    const { grass } = SURFACE_GRIP;
    const rollings: number[] = [];
    for (let meters = 0; meters < 2_000; meters += 7) {
      const patch = withPatches(grass, 9_000 + meters, 300);
      rollings.push(patch.rolling);
      // A patch moves the rolling and the roughness together, by a quarter at most.
      expect(patch.roughness / grass.roughness).toBeCloseTo(patch.rolling / grass.rolling, 9);
      expect(patch.rolling).toBeGreaterThanOrEqual(grass.rolling * 0.75 - 1e-9);
      expect(patch.rolling).toBeLessThanOrEqual(grass.rolling * 1.25 + 1e-9);
      expect(patch.traction).toBe(grass.traction);
    }
    expect(Math.max(...rollings) - Math.min(...rollings)).toBeGreaterThan(grass.rolling * 0.25);
    // Pure: the same point gives the same ground.
    expect(withPatches(grass, 9_100, 300).rolling).toBe(withPatches(grass, 9_100, 300).rolling);
  });

  it('puts bumps a few meters apart under the wheels', () => {
    const bumps: number[] = [];
    for (let meters = 0; meters < 200; meters += 0.5) bumps.push(bumpsAt(9_000 + meters, 300));
    expect(Math.min(...bumps)).toBeGreaterThanOrEqual(0.5);
    expect(Math.max(...bumps)).toBeLessThanOrEqual(1.5);
    expect(Math.max(...bumps) - Math.min(...bumps)).toBeGreaterThan(0.4);
    // Smooth: half a meter on, the ground has not jumped.
    for (let index = 1; index < bumps.length; index += 1) {
      expect(Math.abs((bumps[index] ?? 0) - (bumps[index - 1] ?? 0))).toBeLessThan(0.25);
    }
  });

  it('reads Town from its drawn ground: roads, square, paths, slab, and lawns', () => {
    const town = placeOf(0);
    const onRoad = (x: number, z: number) => roadEdgeDistance(x, z) <= OFF_ROAD;
    // The square, off the roads that cross it.
    let square = 0;
    for (let radius = 4; radius < SQUARE_RADIUS_METERS - 0.5; radius += 3) {
      for (let turn = 0; turn < 24; turn += 1) {
        const x = town.x + radius * Math.sin((turn / 24) * 2 * Math.PI);
        const z = town.z + radius * Math.cos((turn / 24) * 2 * Math.PI);
        if (onRoad(x, z)) continue;
        expect(groundKindAt(x, z)).toBe('paving');
        expect(surfaceAt(x, z)).toBe('paving');
        square += 1;
      }
    }
    expect(square).toBeGreaterThan(40);
    // The paths from the square to the shop, the workshop, and the museum.
    const paths = squareParts().filter((part) => part.shape === 'box');
    expect(paths.length).toBe(3);
    for (const path of paths) {
      const heading = path.turn ?? 0;
      for (const along of [-0.4, 0, 0.4]) {
        const x = path.at[0] + Math.sin(heading) * along * path.size[2];
        const z = path.at[2] + Math.cos(heading) * along * path.size[2];
        if (onRoad(x, z) || Math.hypot(x - town.x, z - town.z) < SQUARE_RADIUS_METERS) continue;
        expect(groundKindAt(x, z)).toBe('path');
      }
    }
    // The fuel station's slab.
    const station = townBuilding('fuel-station').pose;
    if (!onRoad(station.x, station.z)) expect(surfaceAt(station.x, station.z)).toBe('paving');
    // Everything else of Town is lawn: a grid over the whole area.
    const counts = { asphalt: 0, paving: 0, gravel: 0, grass: 0 };
    for (let x = -TOWN_RADIUS_METERS; x <= TOWN_RADIUS_METERS; x += 4) {
      for (let z = -TOWN_RADIUS_METERS; z <= TOWN_RADIUS_METERS; z += 4) {
        if (Math.hypot(x, z) > TOWN_RADIUS_METERS) continue;
        const px = town.x + x;
        const pz = town.z + z;
        const kind = groundKindAt(px, pz);
        counts[surfaceAt(px, pz)] += 1;
        if (!onRoad(px, pz) && Math.hypot(x, z) > SQUARE_RADIUS_METERS + 1 && kind !== 'path') {
          if (kind !== 'paving' && kind !== 'driveway' && kind !== 'earth') {
            expect(kind).toBe('field');
          }
        }
      }
    }
    // Town is mostly lawn, the roads and the square a small share of it.
    expect(counts.grass).toBeGreaterThan(counts.asphalt * 3);
    expect(counts.paving).toBeGreaterThan(50);
    expect(counts.asphalt).toBeGreaterThan(50);
  });

  it('gives each paving strip of a lot the feel of what it is made of', () => {
    const expected = {
      driveway: 'asphalt',
      path: 'paving',
      forecourt: 'paving',
      farmyard: 'gravel',
    };
    const seen = new Set<string>();
    for (const lot of roadsideLots()) {
      for (const strip of lot.paving) {
        const kind = groundKindAt(strip.x, strip.z);
        // A road or its shoulder lies over a strip's road end, never over its middle.
        if (kind === 'asphalt' || kind === 'shoulder' || kind === 'track' || kind === 'verge') {
          continue;
        }
        expect(surfaceAt(strip.x, strip.z)).toBe(expected[strip.kind]);
        seen.add(strip.kind);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('reads the ground under each wheel and mixes it', () => {
    const car = VEHICLE_SPECS[1];
    const wide = roadPoints().find(({ point: candidate }) => candidate.width > PAVED + 0.5);
    if (wide === undefined) throw new Error('No wide road.');
    const { point, across } = wide;
    // Along the road: the heading of `forwardOf` is the angle from +Z toward +X.
    const heading = Math.atan2(across.z, -across.x);
    const onRoad = groundUnderWheels(car, point.x, point.z, heading);
    expect(onRoad.rolling).toBeCloseTo(SURFACE_GRIP.asphalt.rolling, 9);
    expect(onRoad.traction).toBeCloseTo(SURFACE_GRIP.asphalt.traction, 9);
    // The same scratch value every time: nothing allocated per step.
    expect(groundUnderWheels(car, point.x, point.z, heading)).toBe(onRoad);
    // Its right wheels off the edge on the shoulder and verge: between road and gravel.
    const edge = point.width / 2 + ROAD_SHOULDERS.asphalt * 0.5 - car.track / 2;
    const straddle = groundUnderWheels(
      car,
      point.x + across.x * edge,
      point.z + across.z * edge,
      heading,
    );
    expect(straddle.rolling).toBeGreaterThan(SURFACE_GRIP.asphalt.rolling);
    expect(straddle.rolling).toBeLessThan(SURFACE_GRIP.gravel.rolling);
    expect(straddle.traction).toBeLessThan(SURFACE_GRIP.asphalt.traction);
    expect(straddle.traction).toBeGreaterThan(SURFACE_GRIP.gravel.traction);
    // Far out in a field, all four on grass.
    const far = point.width / 2 + 25;
    const fx = point.x + across.x * far;
    const fz = point.z + across.z * far;
    if (groundKindAt(fx, fz) === 'field' && areaAt(fx, fz) === undefined) {
      expect(groundUnderWheels(car, fx, fz, heading).traction).toBeCloseTo(
        SURFACE_GRIP.grass.traction,
        9,
      );
    }
  });

  it('reports the nearest road width with its edge distance', () => {
    const [first] = roadPoints();
    if (first === undefined) throw new Error('No road points.');
    const road = nearestRoad(first.point.x, first.point.z);
    expect(road.edge).toBeLessThanOrEqual(0);
    expect(road.width).toBeGreaterThan(NARROW_ROAD_METERS - 0.5);
    expect(nearestRoad(1e6, 1e6)).toEqual({ edge: Infinity, width: 0 });
  });
});
