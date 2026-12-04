import { GRID_SIZE, LAKE_IDS, lakeById, type LocationId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  LAKE_AREA_RADIUS_METERS,
  NARROW_ROAD_METERS,
  REGION_BOUNDS,
  TOWN_RADIUS_METERS,
  WATER_LEVEL,
  WIDE_ROAD_METERS,
  areaAt,
  areaRadius,
  bridgeOf,
  channelCorridors,
  channelDistance,
  forwardOf,
  lakeCellCenter,
  lakeSite,
  nearChannel,
  placeOf,
  pointAlong,
  roadEdgeDistance,
  roadLength,
  roadOf,
  terrainHeight,
  tripLength,
  tripPoint,
} from './world-layout.ts';

const LOCATIONS: readonly LocationId[] = [0, ...LAKE_IDS];

function distance(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** True when a road point lies on the bridge of its road. */
function onBridge(lakeId: (typeof LAKE_IDS)[number], meters: number, margin = 0): boolean {
  const bridge = bridgeOf(lakeId);
  return bridge !== undefined && meters >= bridge.start - margin && meters <= bridge.end + margin;
}

describe('roads', () => {
  it('are as long as the lake distances of game-data, within 1 percent', () => {
    for (const lakeId of LAKE_IDS) {
      const expected = lakeById(lakeId).distanceMeters;
      expect(Math.abs(roadLength(lakeId) - expected) / expected, `lake ${lakeId}`).toBeLessThan(
        0.01,
      );
      const road = roadOf(lakeId);
      let measured = 0;
      for (let index = 1; index < road.length; index += 1) {
        const from = road[index - 1];
        const to = road[index];
        if (from !== undefined && to !== undefined) measured += distance(from, to);
      }
      expect(Math.abs(measured - expected) / expected, `lake ${lakeId}`).toBeLessThan(0.01);
    }
  });

  it('all start at the town junction', () => {
    for (const lakeId of LAKE_IDS) {
      const first = roadOf(lakeId)[0];
      expect(first?.x).toBe(0);
      expect(first?.z).toBe(0);
      expect(first?.meters).toBe(0);
      expect(placeOf(0)).toEqual({ x: 0, z: 0 });
    }
  });

  it('keep their points a few meters apart, with growing distances', () => {
    for (const lakeId of LAKE_IDS) {
      const road = roadOf(lakeId);
      for (let index = 1; index < road.length; index += 1) {
        const step = (road[index]?.meters ?? 0) - (road[index - 1]?.meters ?? 0);
        expect(step).toBeGreaterThan(0);
        expect(step).toBeLessThan(12);
      }
    }
  });

  it('give Forest Lake the only narrow road once it leaves Town', () => {
    for (const lakeId of LAKE_IDS) {
      for (const point of roadOf(lakeId)) {
        if (point.meters <= TOWN_RADIUS_METERS + 20 || onBridge(lakeId, point.meters)) continue;
        expect(point.width, `lake ${lakeId} at ${point.meters}`).toBe(
          lakeId === 2 ? NARROW_ROAD_METERS : WIDE_ROAD_METERS,
        );
      }
    }
    expect(NARROW_ROAD_METERS).toBeLessThan(WIDE_ROAD_METERS);
  });

  it('mark the weight limited bridge on the Village Pond road only', () => {
    const bridge = bridgeOf(1);
    expect(bridge).toBeDefined();
    if (bridge === undefined) return;
    expect(bridge.start).toBeGreaterThan(TOWN_RADIUS_METERS);
    expect(bridge.end).toBeLessThan(roadLength(1) - LAKE_AREA_RADIUS_METERS);
    for (const lakeId of [2, 3, 4] as const) expect(bridgeOf(lakeId)).toBeUndefined();
    const deck = roadOf(1).filter((point) => onBridge(1, point.meters));
    expect(deck.length).toBeGreaterThan(2);
    for (const point of deck) expect(point.width).toBeLessThan(WIDE_ROAD_METERS);
  });

  it('stay apart from each other outside Town and away from the other lakes', () => {
    const outsideTown = (lakeId: (typeof LAKE_IDS)[number]) =>
      roadOf(lakeId).filter((point) => point.meters >= TOWN_RADIUS_METERS + 20);
    for (const a of LAKE_IDS) {
      for (const b of LAKE_IDS) {
        if (b === a) continue;
        const site = placeOf(b);
        const nearestToLake = Math.min(...roadOf(a).map((p) => distance(p, site)));
        expect(nearestToLake, `road ${a} near lake ${b}`).toBeGreaterThan(areaRadius(b) + 200);
        if (b < a) continue;
        let nearestRoads = Infinity;
        for (const p of outsideTown(a)) {
          for (const q of outsideTown(b)) nearestRoads = Math.min(nearestRoads, distance(p, q));
        }
        expect(nearestRoads, `roads ${a} and ${b}`).toBeGreaterThan(150);
      }
    }
  });

  it('lie in a region of about 3 km by 3 km', () => {
    expect(REGION_BOUNDS.maxX - REGION_BOUNDS.minX).toBeLessThan(3_600);
    expect(REGION_BOUNDS.maxZ - REGION_BOUNDS.minZ).toBeLessThan(3_600);
    for (const lakeId of LAKE_IDS) {
      for (const point of roadOf(lakeId)) {
        expect(point.x).toBeGreaterThan(REGION_BOUNDS.minX);
        expect(point.x).toBeLessThan(REGION_BOUNDS.maxX);
        expect(point.z).toBeGreaterThan(REGION_BOUNDS.minZ);
        expect(point.z).toBeLessThan(REGION_BOUNDS.maxZ);
      }
    }
  });
});

describe('pointAlong and tripPoint', () => {
  it('run from the junction to the landing of the lake', () => {
    for (const lakeId of LAKE_IDS) {
      const start = pointAlong(lakeId, 0);
      expect(start.x).toBe(0);
      expect(start.z).toBe(0);
      const end = pointAlong(lakeId, roadLength(lakeId));
      const landing = lakeSite(lakeId).landing;
      expect(distance(end, landing)).toBeLessThan(1e-6);
      // Past the ends, the point stays at the ends.
      expect(pointAlong(lakeId, -50)).toEqual(start);
      expect(pointAlong(lakeId, roadLength(lakeId) + 50)).toEqual(end);
    }
  });

  it('move about one meter per meter and face the way of travel', () => {
    for (const lakeId of LAKE_IDS) {
      for (let meters = 10; meters < roadLength(lakeId) - 10; meters += 97) {
        const here = pointAlong(lakeId, meters);
        const ahead = pointAlong(lakeId, meters + 1);
        expect(distance(here, ahead)).toBeGreaterThan(0.95);
        expect(distance(here, ahead)).toBeLessThan(1.0001);
        const forward = forwardOf(here.heading);
        const dot = (ahead.x - here.x) * forward.x + (ahead.z - here.z) * forward.z;
        expect(dot).toBeGreaterThan(0.95);
      }
    }
  });

  it('cover a trip between two lakes through the junction', () => {
    expect(tripLength(1, 4)).toBeCloseTo(roadLength(1) + roadLength(4), 6);
    expect(tripLength(0, 3)).toBeCloseTo(roadLength(3), 6);
    expect(tripLength(2, 0)).toBeCloseTo(roadLength(2), 6);
    expect(tripLength(2, 2)).toBe(0);

    const start = tripPoint(1, 4, 0);
    expect(distance(start, lakeSite(1).landing)).toBeLessThan(1e-6);
    const junction = tripPoint(1, 4, roadLength(1));
    expect(distance(junction, { x: 0, z: 0 })).toBeLessThan(1e-6);
    const end = tripPoint(1, 4, tripLength(1, 4));
    expect(distance(end, lakeSite(4).landing)).toBeLessThan(1e-6);

    // On the way back the vehicle faces the junction.
    const homeward = tripPoint(3, 0, 200);
    const next = tripPoint(3, 0, 201);
    const forward = forwardOf(homeward.heading);
    expect((next.x - homeward.x) * forward.x + (next.z - homeward.z) * forward.z).toBeGreaterThan(
      0.95,
    );
    expect(distance(tripPoint(3, 0, tripLength(3, 0)), { x: 0, z: 0 })).toBeLessThan(1e-6);
    expect(() => tripPoint(2, 2, 0)).toThrow(RangeError);
  });
});

describe('areas and lakes', () => {
  it('do not overlap, including the land that blends into the hills', () => {
    for (const a of LOCATIONS) {
      for (const b of LOCATIONS) {
        if (b <= a) continue;
        expect(distance(placeOf(a), placeOf(b)), `areas ${a} and ${b}`).toBeGreaterThan(
          areaRadius(a) + areaRadius(b) + 100,
        );
      }
    }
  });

  it('find the place that holds a point', () => {
    for (const location of LOCATIONS) {
      const center = placeOf(location);
      expect(areaAt(center.x, center.z)).toBe(location);
      expect(areaAt(center.x + areaRadius(location) - 1, center.z)).toBe(location);
    }
    const between = pointAlong(4, roadLength(4) / 2);
    expect(areaAt(between.x, between.z)).toBeUndefined();
  });

  it('put the road end, the angler, and the water in a line inside the lake area', () => {
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      expect(site.size).toBe(GRID_SIZE * site.cellMeters);
      expect(site.center).toEqual(placeOf(lakeId));
      expect(distance(site.landing, site.center)).toBeLessThan(LAKE_AREA_RADIUS_METERS);
      // The angler stands between the landing and the near shore, facing the water.
      const toWater = distance(site.fishingSpot, site.center);
      expect(toWater).toBeGreaterThan(site.size / 2);
      expect(toWater).toBeLessThan(distance(site.landing, site.center));
      expect(site.fishingSpot.heading).toBe(site.landing.heading);
    }
  });

  it('place the grid on the water with row 11 at the near shore', () => {
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      const half = site.size / 2;
      for (let cell = 0; cell < GRID_SIZE * GRID_SIZE; cell += 1) {
        const center = lakeCellCenter(lakeId, cell);
        // Every cell center lies on the water: within the square around the lake center.
        expect(distance(center, site.center)).toBeLessThan(half * Math.SQRT2);
        expect(terrainHeight(center.x, center.z)).toBeLessThan(WATER_LEVEL);
      }
      const near = lakeCellCenter(lakeId, 11 * GRID_SIZE + 5);
      const far = lakeCellCenter(lakeId, 5);
      expect(distance(near, site.fishingSpot)).toBeLessThan(distance(far, site.fishingSpot));
      expect(distance(lakeCellCenter(lakeId, 0), lakeCellCenter(lakeId, 1))).toBeCloseTo(
        site.cellMeters,
        6,
      );
    }
    expect(() => lakeCellCenter(1, GRID_SIZE * GRID_SIZE)).toThrow(RangeError);
  });
});

describe('channels', () => {
  it('cross the Village Pond road square at the middle of the bridge span', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
    const creek = channelCorridors().find((corridor) => corridor.id === 'creek');
    if (creek === undefined) throw new Error('The region has a creek.');
    const middle = pointAlong(1, (bridge.start + bridge.end) / 2);
    expect(creek.origin.x).toBeCloseTo(middle.x, 9);
    expect(creek.origin.z).toBeCloseTo(middle.z, 9);
    expect(creek.heading).toBeCloseTo(middle.heading, 9);
    // The road leaves the creek's ground well before the ends of the span.
    for (const meters of [bridge.start, bridge.end]) {
      const end = pointAlong(1, meters);
      expect(channelDistance(creek, end.x, end.z)).toBeGreaterThan(10);
    }
    expect(channelDistance(creek, middle.x, middle.z)).toBe(0);
  });

  it('run the City River along its lake area and keep clear of every road and other area', () => {
    const river = channelCorridors().find((corridor) => corridor.id === 'river');
    if (river === undefined) throw new Error('The region has a river.');
    expect(river.origin).toEqual(lakeSite(3).center);
    expect(river.heading).toBe(lakeSite(3).heading);
    const forward = forwardOf(river.heading);
    for (let across = -river.halfLength; across <= river.halfLength; across += 4) {
      for (let toward = river.toward[0]; toward <= river.toward[1]; toward += 4) {
        const x = river.origin.x - forward.z * across + forward.x * toward;
        const z = river.origin.z + forward.x * across + forward.z * toward;
        const area = areaAt(x, z);
        expect(area === undefined || area === 3, `${across}, ${toward}`).toBe(true);
        if (area === undefined) expect(roadEdgeDistance(x, z)).toBeGreaterThan(3);
      }
    }
  });

  it('tell how near a point is to a channel', () => {
    const river = channelCorridors().find((corridor) => corridor.id === 'river');
    if (river === undefined) throw new Error('The region has a river.');
    const forward = forwardOf(river.heading);
    const at = (across: number, toward: number) => ({
      x: river.origin.x - forward.z * across + forward.x * toward,
      z: river.origin.z + forward.x * across + forward.z * toward,
    });
    const beyond = at(river.halfLength + 30, 0);
    expect(channelDistance(river, beyond.x, beyond.z)).toBeCloseTo(30, 6);
    const behind = at(200, river.toward[0] - 12);
    expect(channelDistance(river, behind.x, behind.z)).toBeCloseTo(12, 6);
    expect(nearChannel(behind.x, behind.z, 11)).toBe(false);
    expect(nearChannel(behind.x, behind.z, 13)).toBe(true);
  });
});

describe('terrainHeight', () => {
  it('is the same for the same point, whatever was asked before', () => {
    const points: [number, number][] = [];
    for (let x = REGION_BOUNDS.minX; x < REGION_BOUNDS.maxX; x += 211) {
      for (let z = REGION_BOUNDS.minZ; z < REGION_BOUNDS.maxZ; z += 197) points.push([x, z]);
    }
    const first = points.map(([x, z]) => terrainHeight(x, z));
    const second = [...points].reverse().map(([x, z]) => terrainHeight(x, z));
    expect(second.reverse()).toEqual(first);
    for (const height of first) {
      expect(Number.isFinite(height)).toBe(true);
      expect(height).toBeGreaterThanOrEqual(WATER_LEVEL - 3.5);
      expect(height).toBeLessThanOrEqual(22);
    }
    // The land does rise somewhere: the region is not a flat sheet.
    expect(Math.max(...first)).toBeGreaterThan(5);
  });

  it('is flat across every road, the bridge included', () => {
    for (const lakeId of LAKE_IDS) {
      for (const point of roadOf(lakeId)) {
        const pose = pointAlong(lakeId, point.meters);
        const forward = forwardOf(pose.heading);
        for (const offset of [-point.width / 2, 0, point.width / 2]) {
          const x = point.x - forward.z * offset;
          const z = point.z + forward.x * offset;
          expect(terrainHeight(x, z), `lake ${lakeId} at ${point.meters}`).toBe(0);
          expect(roadEdgeDistance(x, z)).toBeLessThanOrEqual(1e-9);
        }
      }
    }
  });

  it('stays level along the channels, whose ground is a mesh of its own', () => {
    for (const corridor of channelCorridors()) {
      const forward = forwardOf(corridor.heading);
      for (let across = -corridor.halfLength; across <= corridor.halfLength; across += 37) {
        for (const toward of [
          corridor.toward[0] - 4,
          corridor.toward[0],
          (corridor.toward[0] + corridor.toward[1]) / 2,
          corridor.toward[1],
          corridor.toward[1] + 4,
        ]) {
          const x = corridor.origin.x - forward.z * across + forward.x * toward;
          const z = corridor.origin.z + forward.x * across + forward.z * toward;
          // Inside the City River lake area the lake basin of the placeholder lake dips.
          if (areaAt(x, z) !== undefined) continue;
          expect(terrainHeight(x, z), `${corridor.id} at ${across}, ${toward}`).toBe(0);
        }
      }
    }
  });

  it('is flat inside Town and around each lake, down to the water', () => {
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 16) {
      for (const radius of [10, 60, TOWN_RADIUS_METERS - 1]) {
        expect(terrainHeight(Math.sin(angle) * radius, Math.cos(angle) * radius)).toBe(0);
      }
    }
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      // Beyond the bank (the water's half diagonal plus 3 meters), the lake area is flat.
      const clear = (site.size / 2) * Math.SQRT2 + 3.5;
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 16) {
        for (const radius of [
          clear,
          (clear + LAKE_AREA_RADIUS_METERS) / 2,
          LAKE_AREA_RADIUS_METERS - 1,
        ]) {
          const x = site.center.x + Math.sin(angle) * radius;
          const z = site.center.z + Math.cos(angle) * radius;
          expect(terrainHeight(x, z), `lake ${lakeId}`).toBe(0);
        }
      }
      // The water meets the bank at the water level and is deepest in the middle.
      expect(terrainHeight(site.center.x, site.center.z)).toBeLessThan(WATER_LEVEL - 3);
      const spot = site.fishingSpot;
      expect(terrainHeight(spot.x, spot.z)).toBeLessThanOrEqual(0);
      expect(terrainHeight(spot.x, spot.z)).toBeGreaterThan(WATER_LEVEL);
    }
  });

  it('reports the distance to a road edge up to 50 meters and infinity beyond', () => {
    const point = pointAlong(3, 600);
    const forward = forwardOf(point.heading);
    const side = (offset: number) =>
      roadEdgeDistance(point.x - forward.z * offset, point.z + forward.x * offset);
    expect(side(WIDE_ROAD_METERS / 2 + 10)).toBeCloseTo(10, 1);
    expect(side(-(WIDE_ROAD_METERS / 2 + 30))).toBeCloseTo(30, 1);
    expect(side(WIDE_ROAD_METERS / 2 + 120)).toBe(Infinity);
  });
});
