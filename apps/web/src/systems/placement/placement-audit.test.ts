import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import {
  LOCATION_SLUGS,
  MODEL_SLOTS,
  lakeLocation,
  locationAvailable,
  modelSlotOf,
} from '../../assets/manifest.ts';
import { ANGLER_SPOT, CHARACTER_LOOKS, CHARACTER_POSES } from '../../entities/characters/roster.ts';
import {
  FOOT_RADIUS_METERS,
  STEP_REACH_METERS,
  counterStandHeight,
} from '../../scenes/town/town-footing.ts';
import {
  BENCH_POSES,
  COUNTER_SPOTS,
  FUEL_PUMP_SPOTS,
  LAMP_POSES,
  MERCHANT_COUNTER,
  TOWN_BUILDINGS,
  TOWN_PARKING,
  TOWN_SPAWN,
  localToWorld,
  stationModelHasPumps,
  townBuilding,
  type TownBuildingId,
} from '../../scenes/town/town-layout.ts';
import { TERRACED_SLOTS } from '../collision/solid-rules.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import { measureTerraces, type Terraces } from '../collision/terraces.ts';
import { STEP_METERS } from '../locations/location-data.ts';
import { counterScalePose, scaleOffsetInModel } from '../town/counter-scale.ts';
import { roadEdgeDistance } from '../world-layout.ts';
import {
  footingRange,
  intrusions,
  joinTriangles,
  outlineGap,
  placedOutline,
  placedTriangles,
  surfacesAt,
  type Body,
  type WorldTriangles,
} from './footing.ts';

/**
 * The placement checks: everything that stands in Town, and the angler at Village Pond, read
 * against the shipped models (`glbGeometry`), so a person never sinks into steps or a slab, no
 * prop stands inside a building, and no building stands on a road or in another. They run when
 * the asset pipeline has written the models (`apps/web/public` is not committed).
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function readShipped(sitePath: string): Promise<SolidGeometry> {
  return glbGeometry(readFileSync(path.join(PUBLIC, sitePath)));
}

/** Room a person takes: the soles' footprint, from just over the floor to the top of the head. */
const PERSON_HEIGHT = 1.7;
/** The surface under a person's soles may differ this much across them: flat footing. */
const FLAT_TOLERANCE = 0.02;
/** What stays clear of the buildings' models: lamp posts, bench ends, the player, the car. */
const LAMP_BODY = { radius: 0.25, top: 4.6 };
const BENCH_BODY = { radius: 0.3, top: 1 };
const PLAYER_BODY = { radius: 0.4, top: 1.8 };
const CAR_BODY = { radius: 2.4, top: 2 };
/** Buildings keep at least this much room between their outlines. */
const BUILDING_GAP_METERS = 3;

const townReady = TOWN_BUILDINGS.every((building) => modelSlotOf(building.id).available);

describe.skipIf(!townReady)('placements in Town against the shipped models', () => {
  const models = new Map<TownBuildingId, SolidGeometry>();
  const placed = new Map<TownBuildingId, WorldTriangles>();
  let town: WorldTriangles = new Float64Array(0);

  beforeAll(async () => {
    for (const building of TOWN_BUILDINGS) {
      const geometry = await readShipped(modelSlotOf(building.id).path);
      models.set(building.id, geometry);
      placed.set(
        building.id,
        placedTriangles(geometry, {
          x: building.pose.x,
          y: 0,
          z: building.pose.z,
          yaw: building.pose.heading,
          scale: 1,
        }),
      );
    }
    town = joinTriangles([...placed.values()]);
  }, 120_000);

  function bodyAt(x: number, z: number, size: { radius: number; top: number }): Body {
    // A hair above the ground, so the paving under a body never counts against it.
    return { x, z, radius: size.radius, bottom: 0.05, top: size.top };
  }

  it('stands every person of a counter on flat footing, never on steps', () => {
    for (const spot of COUNTER_SPOTS) {
      const pose = CHARACTER_POSES[spot.character];
      const range = footingRange(
        town,
        { x: pose.x, z: pose.z, radius: FOOT_RADIUS_METERS },
        0,
        STEP_REACH_METERS,
      );
      expect(range.high - range.low, spot.character).toBeLessThanOrEqual(FLAT_TOLERANCE);
    }
  }, 60_000);

  it('raises each person to the surface under its feet, as the scene places them', () => {
    const heights = Object.fromEntries(
      COUNTER_SPOTS.map((spot) => {
        const geometry = models.get(spot.building);
        if (geometry === undefined) throw new Error(spot.building);
        return [spot.character, counterStandHeight(spot, geometry)];
      }),
    );
    // The fuel station's forecourt slab is raised; everyone else stands on the ground.
    expect(heights.fuelAttendant).toBeCloseTo(0.28, 1);
    for (const spot of COUNTER_SPOTS) {
      const pose = CHARACTER_POSES[spot.character];
      const range = footingRange(
        town,
        { x: pose.x, z: pose.z, radius: FOOT_RADIUS_METERS },
        0,
        STEP_REACH_METERS,
      );
      expect(heights[spot.character], spot.character).toBeCloseTo(range.high, 3);
    }
  }, 60_000);

  it('keeps every person of a counter clear of the models around it', () => {
    for (const spot of COUNTER_SPOTS) {
      const pose = CHARACTER_POSES[spot.character];
      const geometry = models.get(spot.building);
      if (geometry === undefined) throw new Error(spot.building);
      const floor = counterStandHeight(spot, geometry);
      const scale = CHARACTER_LOOKS[spot.character].scale ?? 1;
      const body: Body = {
        x: pose.x,
        z: pose.z,
        radius: FOOT_RADIUS_METERS,
        bottom: floor + 0.05,
        top: floor + PERSON_HEIGHT * scale,
      };
      expect(intrusions(town, body), spot.character).toBe(0);
    }
  }, 60_000);

  it('puts the curator in front of the museum steps, not on them', () => {
    const museum = townBuilding('museum');
    const curator = COUNTER_SPOTS.find((spot) => spot.character === 'curator');
    const geometry = models.get('museum');
    if (curator === undefined || geometry === undefined) throw new Error('curator');
    // The steps climb from the paving to the portico; the front of the model ends with them.
    const front = Math.max(
      ...placedOutline(geometry, { x: 0, y: 0, z: 0, yaw: 0, scale: 1 }, 0.05, 1).map(
        (point) => point.z,
      ),
    );
    expect(curator.z - FOOT_RADIUS_METERS).toBeGreaterThan(front);
    expect(counterStandHeight(curator, geometry)).toBe(0);
    expect(museum.pose.heading).toBe(CHARACTER_POSES.curator.heading);
  }, 60_000);

  it('keeps the street lamps, the benches, the spawn, and the parking clear of the buildings', () => {
    for (const [index, pose] of LAMP_POSES.entries()) {
      expect(intrusions(town, bodyAt(pose.x, pose.z, LAMP_BODY)), `lamp ${index}`).toBe(0);
    }
    for (const [index, pose] of BENCH_POSES.entries()) {
      for (const along of [-0.75, 0, 0.75]) {
        const end = localToWorld(pose, along, 0);
        expect(intrusions(town, bodyAt(end.x, end.z, BENCH_BODY)), `bench ${index}`).toBe(0);
      }
    }
    expect(intrusions(town, bodyAt(TOWN_SPAWN.x, TOWN_SPAWN.z, PLAYER_BODY))).toBe(0);
    expect(intrusions(town, bodyAt(TOWN_PARKING.x, TOWN_PARKING.z, CAR_BODY))).toBe(0);
  }, 60_000);

  it('keeps every building off the roads and apart from the others', () => {
    for (const building of TOWN_BUILDINGS) {
      const triangles = placed.get(building.id) ?? new Float64Array(0);
      let nearest = Infinity;
      for (let at = 0; at + 2 < triangles.length; at += 3) {
        // Eaves may reach over a verge; walls, steps, and slabs may not reach a road.
        if ((triangles[at + 1] ?? 0) > 3) continue;
        nearest = Math.min(nearest, roadEdgeDistance(triangles[at] ?? 0, triangles[at + 2] ?? 0));
      }
      expect(nearest, building.id).toBeGreaterThan(1);
    }
    const outlines = TOWN_BUILDINGS.map((building) => {
      const geometry = models.get(building.id);
      if (geometry === undefined) throw new Error(building.id);
      return placedOutline(
        geometry,
        { x: building.pose.x, y: 0, z: building.pose.z, yaw: building.pose.heading, scale: 1 },
        0.05,
        3,
      );
    });
    for (let a = 0; a < outlines.length; a += 1) {
      for (let b = a + 1; b < outlines.length; b += 1) {
        const gap = outlineGap(outlines[a] ?? [], outlines[b] ?? []);
        expect(gap, `${TOWN_BUILDINGS[a]?.id} and ${TOWN_BUILDINGS[b]?.id}`).toBeGreaterThan(
          BUILDING_GAP_METERS,
        );
      }
    }
  }, 60_000);

  it("stands the merchant's counter under the scale, clear of him and of the shop", async () => {
    const merchant = CHARACTER_POSES.merchant;
    const { x, back, front, width, top } = MERCHANT_COUNTER;
    // The scale's pads stand on the counter top, its whole base on the counter.
    const pose = counterScalePose(merchant);
    expect(pose.y).toBeCloseTo(top, 6);
    const offset = scaleOffsetInModel();
    const scale = await readShipped(modelSlotOf('counter-scale').path);
    const extent = (axis: number) => {
      let low = Infinity;
      let high = -Infinity;
      for (let at = axis; at < scale.positions.length; at += 3) {
        low = Math.min(low, scale.positions[at] ?? 0);
        high = Math.max(high, scale.positions[at] ?? 0);
      }
      return { low, high };
    };
    const across = extent(0);
    const along = extent(2);
    expect(offset.x + across.low).toBeGreaterThan(x - width / 2);
    expect(offset.x + across.high).toBeLessThan(x + width / 2);
    expect(offset.z + along.low).toBeGreaterThan(back);
    expect(offset.z + along.high).toBeLessThan(front);
    expect(extent(1).low).toBeCloseTo(0, 2);
    // The merchant's model, in his frame, ends before the counter's back.
    const body = await readShipped(modelSlotOf('merchant').path);
    let reach = -Infinity;
    for (let at = 2; at < body.positions.length; at += 3)
      reach = Math.max(reach, body.positions[at] ?? 0);
    expect(reach).toBeLessThan(back);
    // The counter's model, once shipped, fills that footprint: its top exactly at the counter's
    // top (where the scale's pads stand), its base on the ground.
    if (modelSlotOf('merchant-counter').available) {
      const counter = await readShipped(modelSlotOf('merchant-counter').path);
      const bounds = [0, 1, 2].map((axis) => {
        let low = Infinity;
        let high = -Infinity;
        for (let at = axis; at < counter.positions.length; at += 3) {
          low = Math.min(low, counter.positions[at] ?? 0);
          high = Math.max(high, counter.positions[at] ?? 0);
        }
        return { low, high };
      });
      const [wide, tall, deep] = bounds;
      expect(tall?.high).toBeCloseTo(top, 3);
      expect(tall?.low).toBeCloseTo(0, 3);
      expect(wide?.low).toBeCloseTo(-width / 2, 3);
      expect(wide?.high).toBeCloseTo(width / 2, 3);
      expect(deep?.low).toBeCloseTo(-(front - back) / 2, 3);
      expect(deep?.high).toBeCloseTo((front - back) / 2, 3);
      // Flat where the scale stands: the top under the scale's whole base is at the top.
      const placed = placedTriangles(counter, {
        x: x,
        y: 0,
        z: (back + front) / 2,
        yaw: 0,
        scale: 1,
      });
      for (const ax of [across.low, across.high]) {
        for (const az of [along.low, along.high]) {
          const surfaces = surfacesAt(placed, offset.x + ax, offset.z + az);
          expect(Math.max(...surfaces)).toBeCloseTo(top, 3);
        }
      }
    }
    // The counter keeps out of the shop's model.
    for (const share of [-0.5, 0, 0.5]) {
      for (const depth of [back, front]) {
        const corner = localToWorld(merchant, x + share * width, depth);
        expect(intrusions(town, bodyAt(corner.x, corner.z, { radius: 0.1, top }))).toBe(0);
      }
    }
  }, 60_000);

  it('draws the separate fuel pumps only beside the placeholder station', () => {
    // The station's model stands pumps of its own on its islands, where the separate pumps
    // would stand: drawn as well, they would show twice and sink into the islands.
    const geometry = models.get('fuel-station');
    if (geometry === undefined) throw new Error('fuel-station');
    const station = placedTriangles(geometry, { x: 0, y: 0, z: 0, yaw: 0, scale: 1 });
    for (const [x, z] of FUEL_PUMP_SPOTS) {
      const island = footingRange(station, { x, z, radius: 0.4 }, 0, 0.8);
      expect(island.high).toBeGreaterThan(0.4);
      expect(intrusions(station, { x, z, radius: 0.6, bottom: 0.7, top: 1.8 })).toBeGreaterThan(0);
    }
    expect(stationModelHasPumps()).toBe(true);
  }, 60_000);
});

describe.skipIf(!townReady)('the terraces of Town against the shipped models', () => {
  const terraces = new Map<TownBuildingId, Terraces>();

  beforeAll(async () => {
    for (const building of TOWN_BUILDINGS) {
      const rule = TERRACED_SLOTS[building.id];
      if (rule === undefined) continue;
      terraces.set(
        building.id,
        measureTerraces(await readShipped(modelSlotOf(building.id).path), rule),
      );
    }
  }, 120_000);

  /** The box under a point of a building's frame: its top and whether it is a wall. */
  function standAt(id: TownBuildingId, x: number, z: number) {
    const box = terraces
      .get(id)
      ?.boxes.find((item) => x >= item.minX && x < item.maxX && z >= item.minZ && z < item.maxZ);
    return box === undefined ? { top: 0, wall: false } : { top: box.top, wall: box.wall };
  }

  it('measures every building of Town as terraces', () => {
    for (const building of TOWN_BUILDINGS) {
      if (TERRACED_SLOTS[building.id] === undefined) continue;
      expect(terraces.get(building.id)?.boxes.length, building.id).toBeGreaterThan(0);
    }
  });

  it('lets the player walk up the museum steps to its door, a step at a time', () => {
    // Up the middle of the flight, from the paving to the door of the hall.
    let height = 0;
    let highest = 0;
    for (let z = 8.5; z > 3; z -= 0.05) {
      const here = standAt('museum', 0.3, z);
      if (here.wall) break;
      expect(Math.abs(here.top - height), `at z ${z.toFixed(2)}`).toBeLessThanOrEqual(STEP_METERS);
      height = here.top;
      highest = Math.max(highest, height);
    }
    // The portico in front of the door lies level with the top step.
    expect(highest).toBeGreaterThan(1.2);
    const portico = standAt('museum', 0.3, 4.2);
    expect(portico.top).toBeCloseTo(1.28, 1);
    expect(portico.wall).toBe(false);
    // The curator stands on the paving in front of the steps.
    expect(standAt('museum', 0, 8.3).top).toBe(0);
  });

  it("stands the station's forecourt as a slab under the open canopy, with lanes to the pumps", () => {
    // The attendant's spot is the slab, as the footing measured.
    const attendant = standAt('fuel-station', 0, 3);
    expect(attendant.top).toBeCloseTo(0.28, 1);
    expect(attendant.wall).toBe(false);
    // Beside each pump island a lane as wide as a car runs from the front past the pumps (up to
    // the air pump by the kiosk), with
    // no wall in it, and the canopy over it clears the tallest vehicle.
    const geometry = placedTriangles(
      models.get('fuel-station') ?? { positions: new Float32Array(0) },
      { x: 0, y: 0, z: 0, yaw: 0, scale: 1 },
    );
    for (const lane of [
      { from: -5.4, to: -3.8 },
      { from: 3.9, to: 5.4 },
    ]) {
      for (let x = lane.from; x <= lane.to; x += 0.1) {
        for (let z = 1.4; z <= 4.4; z += 0.1) {
          const here = standAt('fuel-station', x, z);
          expect(here.wall, `${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(false);
          expect(here.top).toBeLessThan(0.35);
          const overhead = surfacesAt(geometry, x, z).filter((y) => y > 0.5);
          if (overhead.length > 0) expect(Math.min(...overhead)).toBeGreaterThan(4);
        }
      }
    }
    // The pumps stand as walls on their islands, one on each side of the attendant.
    for (const side of [-1, 1]) {
      const pumps = (terraces.get('fuel-station')?.boxes ?? []).filter((box) => {
        const x = ((box.minX + box.maxX) / 2) * side;
        const z = (box.minZ + box.maxZ) / 2;
        return box.wall && box.top > 1.5 && x > 1 && x < 3.7 && z > 1.4 && z < 3.6;
      });
      expect(pumps.length, `side ${side}`).toBeGreaterThan(0);
    }
    // Ramps carry the wheels onto the slab from the front.
    const ramps = terraces.get('fuel-station')?.ramps ?? [];
    const front = ramps.filter((ramp) => {
      let reach = -Infinity;
      for (let at = 2; at < ramp.points.length; at += 3) {
        reach = Math.max(reach, ramp.points[at] ?? 0);
      }
      return reach > 5;
    });
    expect(front.length).toBeGreaterThan(0);
  });
});

/** Shared models of the Town checks above, read once. */
const models = new Map<TownBuildingId, SolidGeometry>();
beforeAll(async () => {
  if (!townReady) return;
  for (const building of TOWN_BUILDINGS) {
    models.set(building.id, await readShipped(modelSlotOf(building.id).path));
  }
}, 120_000);

const PERSON_SLOTS = MODEL_SLOTS.filter(
  (slot) =>
    slot.available &&
    (slot.group === 'characters' || slot.group === 'animals' || slot.group === 'player'),
);

describe.skipIf(PERSON_SLOTS.length === 0)('people and animals', () => {
  it('stand with their soles at the origin of their model', async () => {
    for (const slot of PERSON_SLOTS) {
      const geometry = await readShipped(slot.path);
      let lowest = Infinity;
      for (let at = 1; at < geometry.positions.length; at += 3) {
        lowest = Math.min(lowest, geometry.positions[at] ?? 0);
      }
      expect(Math.abs(lowest), slot.id).toBeLessThan(0.02);
    }
  }, 120_000);
});

const POND = lakeLocation(LAKE.villagePond);
const pondReady = modelSlotOf('angler').available && locationAvailable(POND);

describe.skipIf(!pondReady)('the angler at Village Pond', () => {
  it('stands on flat ground of the location at the height the scene gives him', async () => {
    const layout = JSON.parse(
      readFileSync(path.join(PUBLIC, 'assets', 'locations', `${POND}.json`), 'utf8'),
    ) as { readonly groundModel: string };
    const ground = await readShipped(layout.groundModel);
    // The ground's file stands in the location frame: x is -across, z is toward.
    const triangles = placedTriangles(ground, { x: 0, y: 0, z: 0, yaw: 0, scale: 1 });
    // Any surface from the lakebed up to a step over the shore counts.
    const range = footingRange(
      triangles,
      { x: -ANGLER_SPOT.across, z: ANGLER_SPOT.toward, radius: FOOT_RADIUS_METERS },
      -10,
      10 + STEP_REACH_METERS,
    );
    expect(range.high - range.low).toBeLessThanOrEqual(FLAT_TOLERANCE);
    // `Characters` stands him at 0.
    expect(Math.abs(range.high)).toBeLessThanOrEqual(FLAT_TOLERANCE);
  }, 120_000);
});

/**
 * A placed prop may sink into the ground under its centre this share of its height, not more:
 * rocks and tufts on a slope sink to the low side of their footprint, never under the block of a
 * ledge above them.
 */
const BURIED_SHARE = 0.55;
/**
 * Props set at or under the water level are set into the water's edge or its bed by design (the
 * stones along Bridge Creek's water lines, half in the water and half in the bank).
 */
const WATERLINE_METERS = 0.05;

const shippedLocations = LOCATION_SLUGS.filter((slug) => locationAvailable(slug));

describe.skipIf(shippedLocations.length === 0)('the props of the fishing locations', () => {
  it('stand on the ground of their location, none buried under a ledge or a bank', async () => {
    const parts = new Map<string, SolidGeometry>();
    for (const slug of shippedLocations) {
      const layout = JSON.parse(
        readFileSync(path.join(PUBLIC, 'assets', 'locations', `${slug}.json`), 'utf8'),
      ) as {
        readonly groundModel: string;
        readonly water: { readonly level: number };
        readonly placements: readonly {
          readonly slug: string;
          readonly model: string | null;
          readonly across: number;
          readonly toward: number;
          readonly up: number;
          readonly scale: number;
        }[];
      };
      const ground = placedTriangles(await readShipped(layout.groundModel), {
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        scale: 1,
      });
      for (const [index, placement] of layout.placements.entries()) {
        if (placement.model === null) continue;
        if (placement.up <= layout.water.level + WATERLINE_METERS) continue;
        let part = parts.get(placement.model);
        if (part === undefined) {
          part = await readShipped(placement.model);
          parts.set(placement.model, part);
        }
        let low = Infinity;
        let high = -Infinity;
        for (let at = 1; at < part.positions.length; at += 3) {
          low = Math.min(low, part.positions[at] ?? 0);
          high = Math.max(high, part.positions[at] ?? 0);
        }
        const height = (high - low) * placement.scale;
        // The ground's file stands in the location frame: x is -across, z is toward.
        const surfaces = surfacesAt(ground, -placement.across, placement.toward);
        if (surfaces.length === 0) continue;
        const buried = Math.max(...surfaces) - (placement.up + low * placement.scale);
        expect(buried / height, `${slug} ${index} ${placement.slug}`).toBeLessThanOrEqual(
          BURIED_SHARE,
        );
      }
    }
  }, 180_000);
});
