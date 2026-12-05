import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { LOCATION_SLUGS, locationAvailable } from '../../assets/manifest.ts';
import { HERDS, homeOf } from '../../entities/animals/habitats.ts';
import { CHARACTER_POSES } from '../../entities/characters/roster.ts';
import {
  BENCH_POSES,
  FUEL_PUMP_POSES,
  LAMP_POSES,
  TOWN_BUILDINGS,
  TOWN_PARKING,
  TOWN_SPAWN,
  footprintCorners,
  localToWorld,
} from '../../scenes/town/town-layout.ts';
import { CHUNK_RANGE } from '../terrain/chunks.ts';
import { LAMP_SETBACK_METERS, lampPosts, roadSigns } from '../terrain/furniture.ts';
import { groundHeight } from '../terrain/ground.ts';
import { BODY_RADIUS, SCATTER_KINDS, SCATTER_STRIDE, scatterChunk } from '../terrain/scatter.ts';
import type { SolidGeometry } from '../collision/solid-shapes.ts';
import {
  frameOfSlug,
  frameToWorld,
  placementWorldYaw,
  worldToFrame,
} from '../locations/location-data.ts';
import {
  bridgeOf,
  forwardOf,
  pointAlong,
  roadEdgeDistance,
  roadLength,
  roadOf,
  type Place,
} from '../world-layout.ts';
import { placedTriangles } from './footing.ts';
import { roadFencePanels } from './road-fences.ts';
import { roadsidePieces } from './roadside-lots.ts';

/**
 * The road clearance audit: nothing that stands in the world stands on a road. Every prop of
 * every kind (street lamps of Town, the roads, and the lots; signs, benches, fences, hedges,
 * parked cars, stalls, the fuel stop and the garage, houses, scattered trees, bushes, and rocks,
 * the people of the counters and the angler, the homes of the animals, the props of the fishing
 * locations) keeps its whole footprint off the drivable surface: the carriageway of every road
 * plus a shoulder margin, measured along the curved center lines with the drawn widths, at the
 * junction, on every bend, and at both ends of the bridge.
 */

/** The shoulder beside the carriageway that must stay clear too. */
const SHOULDER_MARGIN_METERS = 0.5;
/** Outlines are walked in steps of this length. */
const SAMPLE_METERS = 0.2;

interface Footprint {
  readonly name: string;
  /** Ground points of the footprint: its outline walked in small steps, and its middle. */
  readonly points: readonly Place[];
}

/** A disc on the ground as points on its rim and its middle. */
function disc(name: string, x: number, z: number, radius: number): Footprint {
  const steps = Math.max(8, Math.ceil((2 * Math.PI * radius) / SAMPLE_METERS));
  const points: Place[] = [{ x, z }];
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * 2 * Math.PI;
    points.push({ x: x + Math.cos(angle) * radius, z: z + Math.sin(angle) * radius });
  }
  return { name, points };
}

/** A closed outline walked in small steps, with its middle. */
function outline(name: string, corners: readonly Place[]): Footprint {
  const points: Place[] = [];
  let sx = 0;
  let sz = 0;
  for (const [index, from] of corners.entries()) {
    const to = corners[(index + 1) % corners.length] ?? from;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / SAMPLE_METERS));
    for (let step = 0; step < steps; step += 1) {
      const share = step / steps;
      points.push({ x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share });
    }
    sx += from.x;
    sz += from.z;
  }
  points.push({ x: sx / corners.length, z: sz / corners.length });
  return { name, points };
}

/** A rectangle `width` across and `length` along a heading, around a middle point. */
function rectangle(
  name: string,
  middle: Place,
  heading: number,
  width: number,
  length: number,
): Footprint {
  const pose = { ...middle, heading };
  const corners = [
    localToWorld(pose, -width / 2, -length / 2),
    localToWorld(pose, width / 2, -length / 2),
    localToWorld(pose, width / 2, length / 2),
    localToWorld(pose, -width / 2, length / 2),
  ];
  return outline(name, corners);
}

/** How deep a footprint reaches into the drivable surface; at most 0 when it stays clear. */
function intrusion(footprint: Footprint): number {
  let nearest = Infinity;
  for (const point of footprint.points) {
    nearest = Math.min(nearest, roadEdgeDistance(point.x, point.z));
  }
  return SHOULDER_MARGIN_METERS - nearest;
}

/** The offenders among the footprints, each with how far it reaches in. */
function offenders(footprints: readonly Footprint[]): string[] {
  return footprints.flatMap((footprint) => {
    const depth = intrusion(footprint);
    return depth > 0 ? [`${footprint.name} reaches ${depth.toFixed(2)} m into the road`] : [];
  });
}

/** The plinth of the street lamps drawn from code, and of the lots' lamp model. */
const LAMP_PLINTH_RADIUS = 0.2;
const LOT_LAMP_PLINTH_RADIUS = 0.46;

function furnitureFootprints(): Footprint[] {
  return [
    ...lampPosts().map((lamp, index) =>
      disc(`road lamp ${index}`, lamp.x, lamp.z, LAMP_PLINTH_RADIUS),
    ),
    ...roadFencePanels().map((panel, index) => {
      const forward = forwardOf(panel.heading);
      const middle = {
        x: panel.x + (forward.x * panel.length) / 2,
        z: panel.z + (forward.z * panel.length) / 2,
      };
      return rectangle(`road fence ${index}`, middle, panel.heading, 0.3, panel.length);
    }),
    ...roadSigns().map((sign) =>
      disc(`road sign ${sign.kind} at ${sign.pose.x.toFixed(1)}`, sign.pose.x, sign.pose.z, 0.15),
    ),
  ];
}

/** A person standing: the room of the feet and the swing of the arms. */
const PERSON_RADIUS = 0.4;

function townFootprints(): Footprint[] {
  return [
    ...LAMP_POSES.map((pose, index) =>
      disc(`Town lamp ${index}`, pose.x, pose.z, LAMP_PLINTH_RADIUS),
    ),
    ...BENCH_POSES.map((pose, index) =>
      rectangle(`Town bench ${index}`, pose, pose.heading, 1.8, 0.6),
    ),
    ...FUEL_PUMP_POSES.map((pose, index) => disc(`Town fuel pump ${index}`, pose.x, pose.z, 0.6)),
    ...TOWN_BUILDINGS.map((building) =>
      outline(`Town building ${building.id}`, footprintCorners(building)),
    ),
    ...Object.entries(CHARACTER_POSES).map(([id, pose]) =>
      disc(`person ${id}`, pose.x, pose.z, PERSON_RADIUS),
    ),
    rectangle('Town parking', TOWN_PARKING, TOWN_PARKING.heading, 2.2, 4.8),
    disc('Town spawn', TOWN_SPAWN.x, TOWN_SPAWN.z, PERSON_RADIUS),
    // A herd roams around its home; the home itself (where the animals start) is off the road.
    ...HERDS.map((herd, index) => {
      const home = homeOf(herd);
      return disc(`home of herd ${index} (${herd.species})`, home.x, home.z, 1);
    }),
  ];
}

function lotFootprints(): Footprint[] {
  return roadsidePieces().map((piece, index) =>
    piece.model === 'lamp-post'
      ? disc(`lot lamp ${index}`, piece.x, piece.z, LOT_LAMP_PLINTH_RADIUS)
      : outline(
          `lot ${piece.model} ${index} at ${piece.x.toFixed(1)}, ${piece.z.toFixed(1)}`,
          piece.outline,
        ),
  );
}

function scatterFootprints(): Footprint[] {
  const footprints: Footprint[] = [];
  for (let column = CHUNK_RANGE.minColumn; column <= CHUNK_RANGE.maxColumn; column += 1) {
    for (let row = CHUNK_RANGE.minRow; row <= CHUNK_RANGE.maxRow; row += 1) {
      const props = scatterChunk(column, row, groundHeight);
      for (const kind of SCATTER_KINDS) {
        const placed = props[kind];
        for (let offset = 0; offset < placed.length; offset += SCATTER_STRIDE) {
          const x = placed[offset] ?? 0;
          const z = placed[offset + 2] ?? 0;
          // Far from every road: no need to walk its rim.
          if (roadEdgeDistance(x, z) > 20) continue;
          const radius = BODY_RADIUS[kind] * (placed[offset + 4] ?? 1);
          footprints.push(
            disc(`scatter ${kind} at ${x.toFixed(1)}, ${z.toFixed(1)}`, x, z, radius),
          );
        }
      }
    }
  }
  return footprints;
}

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

interface ShippedPlacement {
  readonly slug: string;
  readonly model: string | null;
  readonly across: number;
  readonly toward: number;
  readonly up: number;
  readonly rotationY: number;
  readonly scale: number;
}

interface ShippedLayout {
  readonly placements: readonly ShippedPlacement[];
  /** The bridge's road: its height along the span, by meters from the middle. */
  readonly span: {
    readonly middleMeters: number;
    readonly profile: readonly [number, number][];
    /** The clear roadway through the bridge, measured by the asset pipeline (frame meters). */
    readonly clearance: { readonly width: number; readonly from: number; readonly to: number };
  } | null;
}

/** A vehicle and its driver take this much room above the road surface. */
const VEHICLE_CLEARANCE_METERS = 2.4;

/**
 * The height of the drivable surface at a point: the ribbon a few centimeters over the flat
 * ground, or the bridge's ramps and deck over its span.
 */
function roadHeightAt(layout: ShippedLayout, x: number, z: number): number {
  const span = layout.span;
  const bridge = bridgeOf(1);
  if (span === null || bridge === undefined) return 0;
  // The point of the bridge's road nearest to (x, z), by its distance along the road.
  let nearest = { meters: 0, distance: Infinity };
  for (let meters = bridge.start; meters <= bridge.end; meters += 0.25) {
    const center = pointAlong(1, meters);
    const distance = Math.hypot(center.x - x, center.z - z);
    if (distance < nearest.distance) nearest = { meters, distance };
  }
  const along = nearest.meters - span.middleMeters;
  let height = 0;
  for (const [toward, up] of span.profile) {
    if (toward <= along) height = up;
  }
  return height;
}

/**
 * The props of the fishing locations near a road, by the parts of their models that a vehicle
 * would meet: what lies between the road surface and the roof of a vehicle. A tree's canopy high
 * over the verge, a sign's face over the head, and a boulder in the creek bed under the bridge
 * deck do not stand on the road; a trunk, a post, or a rock on the asphalt does. The bridge
 * itself is the road.
 */
async function locationFootprints(): Promise<Footprint[]> {
  const footprints: Footprint[] = [];
  const models = new Map<string, SolidGeometry>();
  for (const slug of LOCATION_SLUGS) {
    if (!locationAvailable(slug)) continue;
    const file = path.join(PUBLIC, 'assets', 'locations', `${slug}.json`);
    if (!existsSync(file)) continue;
    const layout = JSON.parse(readFileSync(file, 'utf8')) as ShippedLayout;
    const frame = frameOfSlug(slug);
    for (const [index, placement] of layout.placements.entries()) {
      if (placement.model === null) continue;
      if (placement.slug === 'old-weight-limited-pond-bridge') continue;
      const at = frameToWorld(frame, placement.across, placement.toward);
      if (roadEdgeDistance(at.x, at.z) > 15) continue;
      let model = models.get(placement.model);
      if (model === undefined) {
        model = await glbGeometry(readFileSync(path.join(PUBLIC, placement.model)));
        models.set(placement.model, model);
      }
      const triangles = placedTriangles(model, {
        x: at.x,
        y: placement.up,
        z: at.z,
        yaw: placementWorldYaw(frame, placement.rotationY),
        scale: placement.scale,
      });
      const points: Place[] = [];
      for (let corner = 0; corner + 2 < triangles.length; corner += 3) {
        const x = triangles[corner] ?? 0;
        const y = triangles[corner + 1] ?? 0;
        const z = triangles[corner + 2] ?? 0;
        if (roadEdgeDistance(x, z) > SHOULDER_MARGIN_METERS + 1) continue;
        const road = roadHeightAt(layout, x, z);
        if (y < road - 0.05 || y > road + VEHICLE_CLEARANCE_METERS) continue;
        points.push({ x, z });
      }
      if (points.length > 0)
        footprints.push({ name: `${slug} ${index} ${placement.slug}`, points });
    }
  }
  return footprints;
}

/** The region holds thousands of props: the checks over all of them take a few seconds. */
const WHOLE_REGION_MS = 120_000;

describe('nothing stands on a road', { timeout: WHOLE_REGION_MS }, () => {
  it('keeps the lamps, fences, and signs along the roads off them', () => {
    expect(offenders(furnitureFootprints())).toEqual([]);
  });

  it('keeps everything of Town off its streets: lamps, benches, pumps, buildings, people, animals', () => {
    expect(offenders(townFootprints())).toEqual([]);
  });

  it('keeps every piece of the roadside lots off the roads', () => {
    const footprints = lotFootprints();
    expect(footprints.length).toBeGreaterThan(500);
    expect(offenders(footprints)).toEqual([]);
  });

  it('keeps the scattered trees, bushes, and rocks off the roads', () => {
    const footprints = scatterFootprints();
    expect(footprints.length).toBeGreaterThan(100);
    expect(offenders(footprints)).toEqual([]);
  });

  describe('at the fishing locations', () => {
    let footprints: Footprint[] = [];
    beforeAll(async () => {
      footprints = await locationFootprints();
    }, WHOLE_REGION_MS);

    it('keeps the props of the locations off the roads that reach them', () => {
      expect(footprints.length).toBeGreaterThan(0);
      expect(offenders(footprints)).toEqual([]);
    });

    it.skipIf(!locationAvailable('bridge-creek'))(
      "stands the bridge's weight limit sign on the ramp's verge, outside the deck's roadway",
      async () => {
        // `bridge-creek.py` stands the 3 t sign on the ramp's 1.6 m verge with its plate inside
        // the ramp top. The check above holds it off the road by the shoulder margin; here its
        // whole model stands outside the clear roadway the pipeline measured through the bridge
        // (`span.clearance`), so it neither narrows the way onto the deck nor stands in the
        // driver's line through it, and it stands before the deck, where its limit applies.
        const sign = footprints.find((item) => item.name.endsWith('weight-limit-road-sign'));
        expect(sign, 'the sign is beside the road').toBeDefined();
        expect(intrusion(sign ?? { name: '', points: [] })).toBeLessThan(0);
        const file = path.join(PUBLIC, 'assets', 'locations', 'bridge-creek.json');
        const layout = JSON.parse(readFileSync(file, 'utf8')) as ShippedLayout;
        const clearance = layout.span?.clearance;
        if (clearance === undefined) throw new Error('Bridge Creek has no measured clearance.');
        const placement = layout.placements.find((item) => item.slug === 'weight-limit-road-sign');
        if (placement?.model === undefined || placement.model === null) throw new Error('No sign.');
        const frame = frameOfSlug('bridge-creek');
        const at = frameToWorld(frame, placement.across, placement.toward);
        const triangles = placedTriangles(
          await glbGeometry(readFileSync(path.join(PUBLIC, placement.model))),
          {
            x: at.x,
            y: placement.up,
            z: at.z,
            yaw: placementWorldYaw(frame, placement.rotationY),
            scale: placement.scale,
          },
        );
        let nearest = Infinity;
        let latest = -Infinity;
        for (let corner = 0; corner + 2 < triangles.length; corner += 3) {
          const local = worldToFrame(frame, triangles[corner] ?? 0, triangles[corner + 2] ?? 0);
          nearest = Math.min(nearest, Math.abs(local.across));
          latest = Math.max(latest, local.toward);
        }
        expect(nearest).toBeGreaterThan(clearance.width / 2);
        expect(latest).toBeLessThan(clearance.from);
      },
    );
  });

  it('checks the audit itself: a prop on a bend, at the junction, or by the bridge is caught', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('No bridge.');
    const spots: [LakeId, number][] = [
      [1, 0],
      [1, 66],
      [3, 70],
      [4, 520],
      [1, bridge.start - 2],
      [1, bridge.end + 2],
    ];
    for (const [lakeId, meters] of spots) {
      const center = pointAlong(lakeId, meters);
      expect(offenders([disc('probe', center.x, center.z, 0.2)])).toHaveLength(1);
    }
  });
});

/**
 * The developer's spot: at dusk, on a street leaving Town, a street lamp stood on the asphalt of
 * the left lane. The roads bend gently inside Town (up to about 4.7 m off the axes), and Town's
 * lamps were placed 5.6 m off the axes as if the roads ran straight, so two of them stood on the
 * road and two others on its very edge. Every street lamp now stands at the same setback past the
 * edge of the road it lights, faces it, and hangs its lantern over the edge line.
 */
describe('the street lamps', () => {
  /** The nearest road and the point of its center line nearest to a spot. */
  function nearestRoad(x: number, z: number): { lakeId: LakeId; meters: number } {
    let best = { lakeId: 1 as LakeId, meters: 0, distance: Infinity };
    for (const lakeId of LAKE_IDS) {
      for (const point of roadOf(lakeId)) {
        const distance = Math.hypot(point.x - x, point.z - z);
        if (distance < best.distance) best = { lakeId, meters: point.meters, distance };
      }
    }
    // Refine along the road around the nearest sample.
    let meters = best.meters;
    let distance = Infinity;
    for (let at = best.meters - 8; at <= best.meters + 8; at += 0.05) {
      const center = pointAlong(best.lakeId, Math.min(Math.max(at, 0), roadLength(best.lakeId)));
      const away = Math.hypot(center.x - x, center.z - z);
      if (away < distance) {
        distance = away;
        meters = at;
      }
    }
    return { lakeId: best.lakeId, meters };
  }

  /** A street lamp: its foot and the way its arm reaches. */
  interface StreetLamp {
    readonly name: string;
    readonly x: number;
    readonly z: number;
    readonly arm: Place;
  }

  const lamps: StreetLamp[] = [
    // Town's street lamps; the four on the corners of the square light the square, not a road.
    ...LAMP_POSES.slice(4).map((pose, index) => ({
      name: `Town lamp ${index + 4}`,
      x: pose.x,
      z: pose.z,
      arm: forwardOf(pose.heading),
    })),
    ...lampPosts().map((lamp, index) => ({
      name: `road lamp ${index}`,
      x: lamp.x,
      z: lamp.z,
      arm: forwardOf(lamp.heading),
    })),
    // The lots' lamp model reaches with its +X.
    ...roadsidePieces()
      .filter((piece) => piece.model === 'lamp-post')
      .map((piece, index) => ({
        name: `lot lamp ${index}`,
        x: piece.x,
        z: piece.z,
        arm: { x: Math.cos(piece.heading), z: -Math.sin(piece.heading) },
      })),
  ];

  it('stand at the same setback past the edge of the road on both sides', () => {
    const off = lamps.flatMap((lamp) => {
      const edge = roadEdgeDistance(lamp.x, lamp.z);
      return Math.abs(edge - LAMP_SETBACK_METERS) > 0.1
        ? [`${lamp.name} stands ${edge.toFixed(2)} m past the edge`]
        : [];
    });
    expect(lamps.length).toBeGreaterThan(40);
    expect(off).toEqual([]);
  });

  it('turn their arms square to the road they light', () => {
    const askew = lamps.flatMap((lamp) => {
      const { lakeId, meters } = nearestRoad(lamp.x, lamp.z);
      const center = pointAlong(lakeId, meters);
      const toRoad = { x: center.x - lamp.x, z: center.z - lamp.z };
      const length = Math.hypot(toRoad.x, toRoad.z);
      const cosine = (toRoad.x * lamp.arm.x + toRoad.z * lamp.arm.z) / length;
      // Within 5 degrees of square to the road.
      return cosine < Math.cos((5 * Math.PI) / 180) ? [`${lamp.name}: ${cosine.toFixed(3)}`] : [];
    });
    expect(askew).toEqual([]);
  });

  it('stand the lamps of the streets leaving Town on the verge, not in a lane', () => {
    // North road at 66 m and south road at 70 m: the two that stood in the left lane.
    for (const index of [5, 9]) {
      const pose = LAMP_POSES[index];
      if (pose === undefined) throw new Error(`No Town lamp ${index}.`);
      expect(roadEdgeDistance(pose.x, pose.z), `Town lamp ${index}`).toBeCloseTo(
        LAMP_SETBACK_METERS,
        1,
      );
    }
  });
});
