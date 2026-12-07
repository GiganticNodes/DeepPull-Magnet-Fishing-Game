import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import { lakeLocation, locationAvailable } from '../../assets/manifest.ts';
import { drawnBounds, solidBounds, uncoveredSides } from '../../systems/collision/solid-audit.ts';
import { placeSolid, type WorldSolid } from '../../systems/collision/solid-placement.ts';
import { LOCATION_ASSET_SOLIDS, solidOf } from '../../systems/collision/solid-rules.ts';
import type { SolidGeometry } from '../../systems/collision/solid-shapes.ts';
import { parkingPose } from '../../systems/driving/route.ts';
import {
  frameOf,
  frameToWorld,
  parseLocation,
  placementWorldYaw,
  type LocationData,
  type LocationFrame,
} from '../../systems/locations/location-data.ts';
import {
  placedTriangles,
  surfacesAt,
  type WorldTriangles,
} from '../../systems/placement/footing.ts';
import { LANDING_APRON_METERS } from '../../systems/terrain/road-apron.ts';
import { creekGaps, roadSurfaceHeight } from '../../systems/terrain/road-surface.ts';
import { forwardOf, pointAlong, roadLength } from '../../systems/world-layout.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/**
 * Room kept clear around the parking place, in meters from its middle to the nearest collider:
 * the parked car's half length and a car's width more, so it drives off the pad in any way.
 */
const PARKING_ROOM_METERS = 4.5;
/**
 * The most a pad's edge may stand above the location's ground, in meters: far below a wheel's
 * radius and the body's ground clearance, so a car rolls on and off the pad without a jolt and
 * never meets its edge with the body.
 */
const MAX_EDGE_STEP_METERS = 0.05;

/** A lake as the game builds it: its layout, frame, ground, and the models its solids use. */
interface Lake {
  readonly lakeId: LakeId;
  readonly data: LocationData;
  readonly frame: LocationFrame;
  readonly ground: WorldTriangles;
  readonly models: ReadonlyMap<string, SolidGeometry>;
}

/** A location solid as `locationSolids` places it, with the box of what is drawn for it. */
interface PlacedLocationSolid {
  readonly name: string;
  readonly solid: WorldSolid;
  readonly positions: Float32Array;
  readonly pose: { x: number; y: number; z: number; yaw: number; scale: number };
}

function readJson(...parts: string[]): unknown {
  return JSON.parse(readFileSync(path.join(PUBLIC, ...parts), 'utf8'));
}

async function loadLake(lakeId: LakeId): Promise<Lake> {
  const slug = lakeLocation(lakeId);
  const data = parseLocation(readJson('assets', 'locations', `${slug}.json`), slug);
  const frame = frameOf(data);
  const groundGeometry = await glbGeometry(readFileSync(path.join(PUBLIC, data.groundModel)));
  const ground = placedTriangles(groundGeometry, {
    x: frame.origin.x,
    y: 0,
    z: frame.origin.z,
    yaw: frame.heading,
    scale: 1,
  });
  const models = new Map<string, SolidGeometry>();
  for (const placement of data.placements) {
    if (!LOCATION_ASSET_SOLIDS.has(placement.asset) || models.has(placement.model)) continue;
    models.set(
      placement.model,
      await glbGeometry(readFileSync(path.join(PUBLIC, placement.model))),
    );
  }
  return { lakeId, data, frame, ground, models };
}

/** The solids of a lake's placements, measured and placed as `location-solids.ts` does. */
function locationSolids(lake: Lake): PlacedLocationSolid[] {
  const placed: PlacedLocationSolid[] = [];
  for (const [index, placement] of lake.data.placements.entries()) {
    const rule = LOCATION_ASSET_SOLIDS.get(placement.asset);
    const geometry = lake.models.get(placement.model);
    if (rule === undefined || geometry === undefined) continue;
    const shape = solidOf(rule, geometry);
    if (shape === undefined) continue;
    const at = frameToWorld(lake.frame, placement.across, placement.toward);
    const pose = {
      x: at.x,
      y: placement.up,
      z: at.z,
      yaw: placementWorldYaw(lake.frame, placement.rotationY),
      scale: placement.scale,
    };
    const solid = placeSolid(shape, pose);
    if (solid === undefined) continue;
    placed.push({
      name: `${lake.data.location} ${placement.asset} #${index}`,
      solid,
      positions: Float32Array.from(geometry.positions),
      pose,
    });
  }
  return placed;
}

/** A point `across` meters to the right of a lake road's center line, `meters` along it. */
function sideOf(lakeId: LakeId, meters: number, across: number): { x: number; z: number } {
  const at = pointAlong(lakeId, meters);
  const forward = forwardOf(at.heading);
  return { x: at.x - forward.z * across, z: at.z + forward.x * across };
}

const shipped = LAKE_IDS.every((lakeId) => locationAvailable(lakeLocation(lakeId)));

describe.skipIf(!shipped)('the parking places of the lakes (bug 140)', () => {
  const lakes: Lake[] = [];

  beforeAll(async () => {
    for (const lakeId of LAKE_IDS) lakes.push(await loadLake(lakeId));
  }, 120_000);

  it('give every tree, rock, and sign of a lake a collider inside what is drawn for it', () => {
    const misses: string[] = [];
    let count = 0;
    for (const lake of lakes) {
      for (const item of locationSolids(lake)) {
        count += 1;
        const drawn = drawnBounds(item.positions, {
          x: item.pose.x,
          y: item.pose.y,
          z: item.pose.z,
          heading: item.pose.yaw,
          sx: item.pose.scale,
          sy: item.pose.scale,
          sz: item.pose.scale,
        });
        const sides = uncoveredSides(item.solid, drawn);
        if (sides !== undefined) misses.push(`${item.name}: ${sides}`);
      }
    }
    expect(count).toBeGreaterThan(50);
    expect(misses).toEqual([]);
  });

  it('keep the parking place and the room around it clear of colliders', () => {
    for (const lake of lakes) {
      const parked = parkingPose(lake.lakeId);
      for (const item of locationSolids(lake)) {
        const box = solidBounds(item.solid);
        const dx = Math.max(0, box.minX - parked.x, parked.x - box.maxX);
        const dz = Math.max(0, box.minZ - parked.z, parked.z - box.maxZ);
        expect(Math.hypot(dx, dz), item.name).toBeGreaterThanOrEqual(PARKING_ROOM_METERS);
      }
    }
  });

  it('meet the ground at the edges of the pad without a step a wheel cannot roll over', () => {
    let edges = 0;
    for (const lake of lakes) {
      const joint = roadLength(lake.lakeId);
      // Rows across the apron, from where it leaves the ribbon to the joint, reaching past its
      // sides: an edge is where the drawn surface ends and the location's ground begins, and
      // the joint row is the edge a car drives off the pad over.
      for (let back = 0; back <= LANDING_APRON_METERS; back += 0.5) {
        const row: { across: number; step: number | undefined }[] = [];
        for (let across = -6; across <= 6; across += 0.25) {
          const point = sideOf(lake.lakeId, joint - back, across);
          const road = roadSurfaceHeight(point.x, point.z, creekGaps());
          const ground = Math.max(...surfacesAt(lake.ground, point.x, point.z));
          row.push({ across, step: road === -Infinity ? undefined : road - ground });
        }
        for (const [index, { across, step }] of row.entries()) {
          if (step === undefined) continue;
          const side = row[index - 1]?.step === undefined || row[index + 1]?.step === undefined;
          if (!side && back !== 0) continue;
          edges += 1;
          const name = `${lake.data.location}, ${String(back)} m back, ${String(across)} m across`;
          expect(step, name).toBeGreaterThanOrEqual(-0.02);
          expect(step, name).toBeLessThanOrEqual(MAX_EDGE_STEP_METERS);
        }
      }
    }
    expect(edges).toBeGreaterThan(100);
  });
});
