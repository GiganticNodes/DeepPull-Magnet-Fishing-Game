import { readFileSync } from 'node:fs';
import path from 'node:path';

import { GRID_SIZE, LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { ANGLER_SPOT } from '../../entities/characters/roster.ts';
import {
  BRIDGE_CREEK,
  LOCATION_SLUGS,
  lakeLocation,
  locationAvailable,
  locationPath,
  type LocationSlug,
} from '../../assets/manifest.ts';
import { scatterChunk } from '../terrain/scatter.ts';
import { shoreProps } from '../terrain/shores.ts';
import {
  LAKE_AREA_RADIUS_METERS,
  bridgeOf,
  forwardOf,
  headingOf,
  lakeCellCenter,
  lakeSite,
  pointAlong,
  roadEdgeDistance,
} from '../world-layout.ts';
import {
  APPROACH_CLEARANCE_METERS,
  LocationDataError,
  STEP_METERS,
  bridgeFrame,
  fishingApproach,
  fishingStanceOf,
  footprintCorners,
  frameLocalPosition,
  frameOf,
  frameToWorld,
  insideDisc,
  insideOutline,
  isDryFooting,
  lakeFrame,
  locationDisc,
  nearestDryPoint,
  parseLocation,
  placementLocalYaw,
  placementWorldYaw,
  slideStep,
  worldToFrame,
  type LocationData,
} from './location-data.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function rawLayout(slug: LocationSlug): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as Record<
    string,
    unknown
  >;
}

const SHIPPED = LOCATION_SLUGS.filter((slug) => locationAvailable(slug));
const layout = (slug: LocationSlug): LocationData => parseLocation(rawLayout(slug), slug);

/** The same angle, as a unit direction, so turns that differ by a full circle compare equal. */
function direction(angle: number): readonly [number, number] {
  return [Math.sin(angle), Math.cos(angle)];
}

/** The layouts round turns to 4 decimals, so a turn of pi reads 3.1416. */
function expectSameTurn(actual: number, expected: number, digits = 4): void {
  const [ax, az] = direction(actual);
  const [ex, ez] = direction(expected);
  expect(ax).toBeCloseTo(ex, digits);
  expect(az).toBeCloseTo(ez, digits);
}

// The Blender to layout turns of the three location lanes (`_pipeline/locations_a.py`,
// `locations_b.py`, `locations_c.py`), replicated to check that they agree with the game.
function wrapPositive(value: number, period: number): number {
  return ((value % period) + period) % period;
}
const LANE_TURNS: Readonly<Record<'A' | 'B' | 'C', (blender: number) => number>> = {
  A: (blender) => {
    const a = wrapPositive(blender - Math.PI, 2 * Math.PI);
    return a > Math.PI ? a - 2 * Math.PI : a;
  },
  B: (blender) => {
    const a = Math.atan2(Math.sin(blender - Math.PI), Math.cos(blender - Math.PI));
    return Math.abs(a + Math.PI) < 1e-9 ? Math.PI : a;
  },
  C: (blender) => {
    const a = wrapPositive(blender - Math.PI, 2 * Math.PI);
    return a > Math.PI ? a - 2 * Math.PI : a;
  },
};

describe('the location frame', () => {
  it('puts across to the right and toward to the far shore, with the landing at toward -32', () => {
    for (const lakeId of LAKE_IDS) {
      const site = lakeSite(lakeId);
      const frame = lakeFrame(lakeId);
      expect(frameToWorld(frame, 0, 0)).toEqual(site.center);
      const landing = frameToWorld(frame, 0, -32);
      expect(landing.x).toBeCloseTo(site.landing.x, 6);
      expect(landing.z).toBeCloseTo(site.landing.z, 6);
      const spot = frameToWorld(frame, 0, -20);
      expect(spot.x).toBeCloseTo(site.fishingSpot.x, 6);
      expect(spot.z).toBeCloseTo(site.fishingSpot.z, 6);
      // Right of someone standing at the landing and facing the water.
      const forward = forwardOf(site.heading);
      const right = frameToWorld(frame, 1, 0);
      expect(right.x - site.center.x).toBeCloseTo(-forward.z, 9);
      expect(right.z - site.center.z).toBeCloseTo(forward.x, 9);
      const back = worldToFrame(frame, right.x, right.z);
      expect(back.across).toBeCloseTo(1, 9);
      expect(back.toward).toBeCloseTo(0, 9);
    }
  });

  it('agrees with the fishing grid: column 0 on the left, row 0 at the far shore', () => {
    for (const lakeId of LAKE_IDS) {
      const frame = lakeFrame(lakeId);
      for (let cell = 0; cell < GRID_SIZE * GRID_SIZE; cell += 1) {
        const world = lakeCellCenter(lakeId, cell);
        const local = worldToFrame(frame, world.x, world.z);
        expect(local.across).toBeCloseTo(((cell % GRID_SIZE) + 0.5) * 3 - 18, 6);
        expect(local.toward).toBeCloseTo(18 - (Math.floor(cell / GRID_SIZE) + 0.5) * 3, 6);
      }
    }
  });

  it('places a point of a group turned by the heading where frameToWorld does', () => {
    const frame = lakeFrame(3);
    const [x, y, z] = frameLocalPosition(-14.271, 4.4647, -19.6);
    // rotation.y = heading turns the group's (x, z) to the world.
    const sin = Math.sin(frame.heading);
    const cos = Math.cos(frame.heading);
    const world = frameToWorld(frame, -14.271, -19.6);
    expect(frame.origin.x + x * cos + z * sin).toBeCloseTo(world.x, 9);
    expect(frame.origin.z - x * sin + z * cos).toBeCloseTo(world.z, 9);
    expect(y).toBe(4.4647);
  });

  it('turns rotationY 0 to face the landing, the same for every lane', () => {
    for (const lakeId of LAKE_IDS) {
      const frame = lakeFrame(lakeId);
      // A model faces +Z in its file; rotationY 0 turns it to the landing, against the heading.
      expectSameTurn(placementWorldYaw(frame, 0), frame.heading + Math.PI);
      expect(placementLocalYaw(0)).toBe(Math.PI);
      for (const lane of ['A', 'B', 'C'] as const) {
        for (let blender = -Math.PI; blender <= Math.PI; blender += Math.PI / 7) {
          // The game turn about +Y equals the Blender turn about +Z, in the same sense.
          expectSameTurn(
            placementWorldYaw(frame, LANE_TURNS[lane](blender)),
            frame.heading + blender,
            9,
          );
        }
      }
    }
  });
});

describe.skipIf(SHIPPED.length === 0)('the shipped layouts', () => {
  it.each(SHIPPED)('%s parses and keeps its placements inside the area', (slug) => {
    const data = layout(slug);
    expect(data.location).toBe(slug);
    expect(data.placements.length).toBeGreaterThan(0);
    for (const placement of data.placements) {
      expect(Math.hypot(placement.across, placement.toward)).toBeLessThanOrEqual(
        LAKE_AREA_RADIUS_METERS + 1e-6,
      );
      expect(placement.model).toMatch(/^\/assets\/models\/.+\.glb$/);
    }
    if (data.lakeId === null) {
      expect(slug).toBe(BRIDGE_CREEK);
      expect(data.fishingSpot).toBeNull();
    } else {
      // Every cell of the fishing grid is open water of the outline.
      for (let row = 0; row < GRID_SIZE; row += 1) {
        for (let column = 0; column < GRID_SIZE; column += 1) {
          const across = (column + 0.5) * 3 - 18;
          const toward = 18 - (row + 0.5) * 3;
          expect(
            insideOutline(data.water.outline, across, toward),
            `${slug} ${column}:${row}`,
          ).toBe(true);
        }
      }
    }
  });

  it('turns the City River dock to the water and the Quarry pad barriers to the landing', () => {
    if (!locationAvailable('city-river') || !locationAvailable('quarry-lake')) return;
    const city = layout('city-river');
    const dock = city.placements.find((placement) => placement.asset === 'A-031');
    if (dock === undefined) throw new Error('City River places its dock.');
    // Lane C: Blender turn 0, the fender to the water: the model's front faces the far bank.
    expectSameTurn(placementWorldYaw(frameOf(city), dock.rotationY), frameOf(city).heading);
    const quarry = layout('quarry-lake');
    const pad = quarry.placements.find((placement) => placement.asset === 'B-086');
    if (pad === undefined) throw new Error('Quarry Lake places its crane pad.');
    // Lane B: theta pi is rotationY 0, which faces the landing.
    expect(pad.rotationY).toBeCloseTo(LANE_TURNS.B(Math.PI), 6);
    expectSameTurn(
      placementWorldYaw(frameOf(quarry), pad.rotationY),
      frameOf(quarry).heading + Math.PI,
    );
  });

  it('reads the per lake fishing spots and the City River cross section', () => {
    const spots = new Map(
      LAKE_IDS.filter((lakeId) => locationAvailable(lakeLocation(lakeId))).map((lakeId) => [
        lakeId,
        layout(lakeLocation(lakeId)).fishingSpot,
      ]),
    );
    // The angler stands on the near side of the grid at every lake, never on a cell.
    for (const [lakeId, spot] of spots) {
      if (spot === null) throw new Error(`Lake ${lakeId} has a fishing spot.`);
      expect(Math.abs(spot.across) >= 18 || Math.abs(spot.toward) >= 18, `lake ${lakeId}`).toBe(
        true,
      );
    }
    expect(spots.get(3)?.up ?? 0).toBeGreaterThan(STEP_METERS);
    const river = layout('city-river').river;
    expect(river?.crossSection.at(0)?.[1]).toBe(0);
    expect(river?.crossSection.at(-1)?.[1]).toBe(0);
  });

  it('rejects what the game could not place', () => {
    const good = rawLayout('village-pond');
    const errorOf = (raw: unknown, slug: LocationSlug = 'village-pond') => {
      try {
        parseLocation(raw, slug);
      } catch (error) {
        expect(error).toBeInstanceOf(LocationDataError);
        return (error as Error).message;
      }
      return undefined;
    };
    expect(errorOf(good)).toBeUndefined();
    expect(errorOf(good, 'forest-lake')).toMatch(/location must be "forest-lake"/);
    expect(errorOf({ ...good, fishingSpot: null })).toMatch(/fishingSpot/);
    expect(errorOf({ ...good, water: { level: -0.5, outline: [[0, 0]] } })).toMatch(/outline/);
    expect(errorOf({ ...good, placements: [{ asset: 'A-001', slug: 'x' }] })).toMatch(
      /placements\[0\]/,
    );
    expect(errorOf('not json')).toMatch(/must be a JSON object/);
    if (locationAvailable(BRIDGE_CREEK)) {
      const creek = rawLayout(BRIDGE_CREEK);
      const span = creek.span as Record<string, unknown>;
      expect(errorOf(creek, BRIDGE_CREEK)).toBeUndefined();
      expect(
        errorOf(
          { ...creek, span: { ...span, roadMeters: [300, 340], middleMeters: 320 } },
          BRIDGE_CREEK,
        ),
      ).toMatch(/bridge of the Village Pond road/);
      // The measurements of the pipeline are part of the shipped file.
      expect(errorOf({ ...creek, creek: null }, BRIDGE_CREEK)).toMatch(/creek/);
      expect(errorOf({ ...creek, span: { ...span, profile: undefined } }, BRIDGE_CREEK)).toMatch(
        /span\.profile/,
      );
    }
  });
});

describe.skipIf(SHIPPED.length === 0)('the angler', () => {
  it('stands at the fishing spot of each lake, at its height, facing the grid', () => {
    for (const lakeId of LAKE_IDS) {
      const slug = lakeLocation(lakeId);
      if (!locationAvailable(slug)) continue;
      const data = layout(slug);
      const stance = fishingStanceOf(data);
      const spot = data.fishingSpot;
      if (stance === undefined || spot === null) throw new Error(`${slug} has a stance.`);
      const world = frameToWorld(lakeFrame(lakeId), spot.across, spot.toward);
      expect(stance.x).toBeCloseTo(world.x, 9);
      expect(stance.z).toBeCloseTo(world.z, 9);
      expect(stance.y).toBe(spot.up);
      const center = lakeSite(lakeId).center;
      expectSameTurn(stance.heading, headingOf(center.x - stance.x, center.z - stance.z));
    }
  });

  it('walks onto a low deck and up to the foot of a high one', () => {
    if (!locationAvailable('village-pond') || !locationAvailable('city-river')) return;
    const pond = layout('village-pond');
    // The jetty deck is a step at most: the approach is the spot itself.
    expect(fishingApproach(pond, [])).toEqual([pond.fishingSpot?.across, pond.fishingSpot?.toward]);
    const city = layout('city-river');
    const dock = city.placements.find((placement) => placement.asset === 'A-031');
    if (dock === undefined || city.fishingSpot === null) throw new Error('City River has a dock.');
    // The dock's ground rectangle in its file (`dock-city-river.glb`, finest level).
    const footprint = { minX: -10.21, maxX: 10.44, minZ: -3.98, maxZ: 4.88 };
    const approach = fishingApproach(city, [{ placement: dock, footprint }]);
    if (approach === undefined) throw new Error('The dock has an approach.');
    const [across, toward] = approach;
    expect(insideOutline(city.water.outline, across, toward)).toBe(false);
    // Just outside the dock, beside the nearest dry side of it.
    const ring = footprintCorners(dock, footprint, APPROACH_CLEARANCE_METERS - 0.01);
    const inside = (a: number, t: number) => {
      const xs = ring.map(([x]) => x);
      const ts = ring.map(([, y]) => y);
      return (
        a > Math.min(...xs) && a < Math.max(...xs) && t > Math.min(...ts) && t < Math.max(...ts)
      );
    };
    expect(inside(across, toward)).toBe(false);
    const spot = city.fishingSpot;
    expect(Math.hypot(across - spot.across, toward - spot.toward)).toBeLessThan(12);
  });

  it('at Village Pond waits on dry land beside the jetty', () => {
    if (!locationAvailable('village-pond')) return;
    const pond = layout('village-pond');
    expect(insideOutline(pond.water.outline, ANGLER_SPOT.across, ANGLER_SPOT.toward)).toBe(false);
    // And on the placeholder lake too: outside its water square and bank.
    expect(Math.abs(ANGLER_SPOT.toward)).toBeGreaterThan(18 + 3);
  });
});

describe('dry footing', () => {
  it('counts ground above the water and slides along the shore', () => {
    expect(isDryFooting(undefined, -0.5)).toBe(false);
    expect(isDryFooting(-0.5, -0.5)).toBe(false);
    expect(isDryFooting(-0.4, -0.5)).toBe(true);
    expect(isDryFooting(4.46, -0.5)).toBe(true);
    // Water lies at z > 0: a step toward it slides along x.
    const dry = (_x: number, z: number) => z <= 0;
    expect(slideStep({ x: 0, z: 0 }, { x: 1, z: -1 }, dry)).toEqual({ x: 1, z: -1 });
    expect(slideStep({ x: 0, z: 0 }, { x: 1, z: 1 }, dry)).toEqual({ x: 1, z: 0 });
    expect(slideStep({ x: 0, z: 0 }, { x: 0, z: 1 }, dry)).toEqual({ x: 0, z: 0 });
  });

  it('takes a player out of the water to the nearest dry point when the ground appears under it', () => {
    // Water lies at z > 0. Standing 3 m out, no step is dry: slideStep alone would keep the
    // player there for good.
    const dry = (_x: number, z: number) => z <= 0;
    const wet = { x: 4, z: 3 };
    expect(slideStep(wet, { x: 4.1, z: 2.9 }, dry)).toEqual(wet);
    const out = nearestDryPoint(wet, dry, { x: 100, z: -100 });
    expect(dry(out.x, out.z)).toBe(true);
    // The nearest dry ring around the player, half a meter at a time.
    expect(Math.hypot(out.x - wet.x, out.z - wet.z)).toBeLessThanOrEqual(3.5);
    // Out on a lake wider than the search, the player goes to the fishing spot's approach.
    const lake = (x: number, z: number) => Math.hypot(x, z) > 60;
    expect(nearestDryPoint({ x: 0, z: 0 }, lake, { x: 0, z: -70 })).toEqual({ x: 0, z: -70 });
  });

  it.skipIf(!locationAvailable('village-pond'))(
    'finds dry land for a player on the placeholder shore that is water at Village Pond',
    () => {
      const pond = layout('village-pond');
      const frame = lakeFrame(1);
      // The placeholder bank runs 3 m around the 36 m square of placeholder water.
      const onPlaceholderShore = [0, 0.5, 1, 1.5, 2, 2.5].flatMap((out) =>
        [-18, -9, 0, 9, 18].flatMap((along) => [
          [along, 18 + out],
          [18 + out, along],
          [-(18 + out), along],
        ]),
      );
      const wetOnes = onPlaceholderShore.filter(([across = 0, toward = 0]) =>
        insideOutline(pond.water.outline, across, toward),
      );
      // The location's water covers part of the placeholder shore (the reviewer measured about
      // 426 m2 at Village Pond).
      expect(wetOnes.length).toBeGreaterThan(0);
      const dryAt = (x: number, z: number) => {
        const local = worldToFrame(frame, x, z);
        return !insideOutline(pond.water.outline, local.across, local.toward);
      };
      const fallback = frameToWorld(frame, 0, -32);
      for (const [across = 0, toward = 0] of wetOnes) {
        const out = nearestDryPoint(frameToWorld(frame, across, toward), dryAt, fallback);
        expect(dryAt(out.x, out.z)).toBe(true);
      }
    },
  );
});

describe('the seams with the region', () => {
  it('give every lake location a disc that holds the whole region shore', () => {
    for (const lakeId of LAKE_IDS) {
      const disc = locationDisc(lakeFrame(lakeId));
      for (const prop of shoreProps(lakeId)) expect(insideDisc(disc, prop.x, prop.z)).toBe(true);
      const outside = frameToWorld(lakeFrame(lakeId), 0, -(LAKE_AREA_RADIUS_METERS + 1));
      expect(insideDisc(disc, outside.x, outside.z)).toBe(false);
    }
  });

  it('never scatter a region prop inside a location disc', () => {
    const lakeId: LakeId = 2;
    const disc = locationDisc(lakeFrame(lakeId));
    const column = Math.floor(disc.x / 128);
    const row = Math.floor(disc.z / 128);
    for (let dc = -1; dc <= 1; dc += 1) {
      for (let dr = -1; dr <= 1; dr += 1) {
        const scatter = scatterChunk(column + dc, row + dr, () => 0);
        for (const props of Object.values(scatter)) {
          for (let offset = 0; offset < props.length; offset += 6) {
            expect(insideDisc(disc, props[offset] ?? 0, props[offset + 2] ?? 0)).toBe(false);
          }
        }
      }
    }
  });
});

describe('Bridge Creek', () => {
  it('sits at the middle of the bridge span, facing along the road to Village Pond', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
    const frame = bridgeFrame();
    const middle = pointAlong(1, (bridge.start + bridge.end) / 2);
    expect(frame.origin).toEqual({ x: middle.x, z: middle.z });
    expect(frame.heading).toBe(middle.heading);
    // The approaches end 20 m to each side of the middle, at the ends of the span. The road
    // bends a little over the span, and the location's ramps follow it (lane A's road line).
    for (const [toward, meters] of [
      [-20, bridge.start],
      [20, bridge.end],
    ] as const) {
      const end = frameToWorld(frame, 0, toward);
      const road = pointAlong(1, meters);
      expect(Math.hypot(end.x - road.x, end.z - road.z)).toBeLessThan(1);
      expect(worldToFrame(frame, road.x, road.z).toward).toBeCloseTo(toward, 1);
    }
  });

  it.skipIf(!locationAvailable(BRIDGE_CREEK))(
    'puts the bridge on the road, its 10 t end to the pond, and its sign beside the road',
    () => {
      const creek = layout(BRIDGE_CREEK);
      const frame = frameOf(creek);
      const bridge = creek.placements.find((placement) => placement.asset === 'A-003');
      const sign = creek.placements.find((placement) => placement.asset === 'A-020');
      if (bridge === undefined || sign === undefined) throw new Error('The creek has both.');
      const at = frameToWorld(frame, bridge.across, bridge.toward);
      expect(roadEdgeDistance(at.x, at.z)).toBeLessThanOrEqual(0);
      // Lane A: Blender turn 0 (rotationY pi) puts the model's front along the road forward.
      expectSameTurn(placementWorldYaw(frame, bridge.rotationY), frame.heading);
      const signAt = frameToWorld(frame, sign.across, sign.toward);
      expect(roadEdgeDistance(signAt.x, signAt.z)).toBeGreaterThan(0);
      // One weight limit sign: the location's.
      expect(creek.placements.filter((placement) => placement.asset === 'A-020')).toHaveLength(1);
    },
  );
});
