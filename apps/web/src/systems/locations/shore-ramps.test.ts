import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_FRAME, LAKE_IDS, lakeOfLocation } from '@deeppull/game-data';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { Vec3, type Mat4 } from 'playcanvas';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  identity,
  localMatrix,
  multiply,
  parseGlb,
  type Matrix,
} from '../../assets/glb-geometry.ts';
import { LOCATION_SLUGS, locationPath, type LocationSlug } from '../../assets/manifest.ts';
import { poseMatrix } from '../../scenes/lake/level-instances.ts';
import { colliderLevelIndex } from '../../scenes/lake/location-build.ts';
import { SPOT_REACH_METERS } from '../fishing/shore-spot.ts';
import { LAKE_DRESSING } from '../placement/lake-dressing.ts';
import { LOCATION_SEAM_METERS } from '../player/walk-bounds.ts';
import { SWIM_ENTER_DEPTH, SWIM_LEAVE_DEPTH } from '../player/water-state.ts';
import { apronCut, buildApronMesh } from '../terrain/road-apron.ts';
import { buildRoadMesh } from '../terrain/road-mesh.ts';
import { creekGaps } from '../terrain/road-surface.ts';
import { LOCATION_ASSET_SOLIDS } from '../collision/solid-rules.ts';
import {
  STEP_METERS,
  frameOf,
  frameToWorld,
  locationDisc,
  parseLocation,
  worldToFrame,
  type LocationData,
  type LocationFrame,
} from './location-data.ts';
import { meshGround, type GroundAt } from './mesh-ground.ts';
import {
  SHORE_RAMPS,
  TOE_DEPTH,
  locationRamps,
  mergeArrays,
  type BuiltRamp,
  type LocationRamps,
  type RampArrays,
  type ShoreRampSpec,
} from './shore-ramps.ts';

/**
 * The shore ramps on the shipped locations (`shore-ramps.ts`): the collider is exactly the
 * drawn triangles; the walking surface is a slope the walk climbs; it reaches from a dry landing
 * level with the bank down under the depth where a swimmer stands up; and it keeps inside the
 * location, off the open water of the fishing grid, away from the fishing spot and its cast,
 * clear of placements and dressing, and away from the roads. That a swimmer really wades and
 * walks out up every ramp is `systems/player/shore-exits.test.ts`.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** The steepest designed slope (the toe, `TOE_GRADE`), in degrees, with rounding. */
const DESIGN_MAX_DEGREES = 34.5;
/** A draped ramp follows a natural bank: no steeper than this, short of the walk's 50 degrees. */
const DRAPED_MAX_DEGREES = 45;
/** The walking part of a ramp: where a wader or walker stands, down to this far under water. */
const WALKED_DEPTH = 1.6;
/** Over the core water a ramp lies at least `TOE_DEPTH` deep, or this close over the bed. */
const CORE_BED_METERS = 0.3;
/** Solid placements and dressing stay this far off the dry walking surface, in meters. */
const SOLID_CLEARANCE_METERS = 0.3;
/** The cast from the fishing spot to the grid passes this far from the dry walking surface. */
const CAST_CLEARANCE_METERS = 1;
/** Roads and their aprons keep this far from every ramp vertex, in meters. */
const ROAD_CLEARANCE_METERS = 2;
/** The ramps of one location stay within this many triangles. */
const MAX_TRIANGLES = 8000;

interface LevelMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** Every level of a shipped GLB (nodes named `<name>_LOD<n>`), finest first (as `deck-walk`). */
async function levelsOf(url: string): Promise<LevelMesh[]> {
  await MeshoptDecoder.ready;
  const reader = parseGlb(readFileSync(path.join(PUBLIC, url.replace(/^\//, ''))));
  const nodes = reader.json.nodes ?? [];
  const found: { matrix: Matrix; mesh: number; level: number }[] = [];
  const visit = (index: number, parent: Matrix, level: number | undefined) => {
    const node = nodes[index];
    if (node === undefined) return;
    const matrix = multiply(parent, localMatrix(node));
    const match = /_LOD(\d+)$/.exec(node.name ?? '');
    const own = match?.[1] === undefined ? level : Number(match[1]);
    if (node.mesh !== undefined) found.push({ matrix, mesh: node.mesh, level: own ?? 0 });
    for (const child of node.children ?? []) visit(child, matrix, own);
  };
  const scene = reader.json.scenes?.[reader.json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, identity(), undefined);
  const levels = [...new Set(found.map((entry) => entry.level))].sort((a, b) => a - b);
  return levels.map((level) => {
    const positions: number[] = [];
    const indices: number[] = [];
    for (const { matrix, mesh, level: own } of found) {
      if (own !== level) continue;
      for (const primitive of reader.json.meshes?.[mesh]?.primitives ?? []) {
        const at = primitive.attributes.POSITION;
        if (at === undefined) continue;
        const position = reader.accessor(at);
        const base = positions.length / 3;
        const count = position.data.length / position.components;
        for (let vertex = 0; vertex < count; vertex += 1) {
          const x = position.data[vertex * position.components] ?? 0;
          const y = position.data[vertex * position.components + 1] ?? 0;
          const z = position.data[vertex * position.components + 2] ?? 0;
          for (let axis = 0; axis < 3; axis += 1) {
            positions.push(
              (matrix[axis] ?? 0) * x +
                (matrix[4 + axis] ?? 0) * y +
                (matrix[8 + axis] ?? 0) * z +
                (matrix[12 + axis] ?? 0),
            );
          }
        }
        const indexAccessor = (primitive as { readonly indices?: number }).indices;
        if (indexAccessor === undefined) {
          for (let vertex = 0; vertex < count; vertex += 1) indices.push(base + vertex);
        } else {
          for (const corner of reader.accessor(indexAccessor).data) indices.push(base + corner);
        }
      }
    }
    return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
  });
}

/** A level placed by a matrix. */
function placed(level: LevelMesh, matrix: Mat4): Float32Array {
  const out = new Float32Array(level.positions.length);
  const point = new Vec3();
  for (let at = 0; at + 2 < level.positions.length; at += 3) {
    point.set(level.positions[at] ?? 0, level.positions[at + 1] ?? 0, level.positions[at + 2] ?? 0);
    matrix.transformPoint(point, point);
    out[at] = point.x;
    out[at + 1] = point.y;
    out[at + 2] = point.z;
  }
  return out;
}

interface Site {
  readonly data: LocationData;
  readonly frame: LocationFrame;
  readonly level: number;
  readonly ground: GroundAt;
  readonly built: LocationRamps;
}

/** A location's ramps on its ground, as `buildLocation` builds them (`rampGroundMeshes`). */
async function siteOf(slug: LocationSlug): Promise<Site> {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  const data = parseLocation(raw, slug);
  const frame = frameOf(data);
  const levels = await levelsOf(data.groundModel);
  const matrix = poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1);
  const used = [...new Set([0, colliderLevelIndex(levels.length, 'ground')])];
  const ground = meshGround(
    used.flatMap((index) => {
      const level = levels[index];
      return level === undefined
        ? []
        : [{ vertices: placed(level, matrix), indices: level.indices }];
    }),
  );
  const level = data.water.level;
  return { data, frame, level, ground, built: locationRamps(slug, frame, level, ground) };
}

/** The vertices of triangle arrays, as world points. */
function pointsOf(arrays: RampArrays): { x: number; y: number; z: number }[] {
  const points: { x: number; y: number; z: number }[] = [];
  const p = arrays.positions;
  for (let at = 0; at + 2 < p.length; at += 3) {
    points.push({ x: p[at] ?? 0, y: p[at + 1] ?? 0, z: p[at + 2] ?? 0 });
  }
  return points;
}

/** The slope of every triangle, in degrees, with its lowest and highest corner. */
function slopesOf(arrays: RampArrays): { degrees: number; low: number; high: number }[] {
  const p = arrays.positions;
  const out: { degrees: number; low: number; high: number }[] = [];
  for (let at = 0; at + 2 < arrays.indices.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => (arrays.indices[at + k] ?? 0) * 3) as [
      number,
      number,
      number,
    ];
    const ux = (p[b] ?? 0) - (p[a] ?? 0);
    const uy = (p[b + 1] ?? 0) - (p[a + 1] ?? 0);
    const uz = (p[b + 2] ?? 0) - (p[a + 2] ?? 0);
    const vx = (p[c] ?? 0) - (p[a] ?? 0);
    const vy = (p[c + 1] ?? 0) - (p[a + 1] ?? 0);
    const vz = (p[c + 2] ?? 0) - (p[a + 2] ?? 0);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-9) continue;
    const ys = [p[a + 1] ?? 0, p[b + 1] ?? 0, p[c + 1] ?? 0];
    out.push({
      degrees: (Math.acos(Math.abs(ny) / length) * 180) / Math.PI,
      low: Math.min(...ys),
      high: Math.max(...ys),
    });
  }
  return out;
}

/**
 * The dry walking surface of a ramp in its own axes: from its back to where its middle line is
 * `depth` under the water, `half` to each side.
 */
function walkingBox(ramp: BuiltRamp, level: number, depth = 0) {
  const { spec } = ramp;
  const dirA = Math.sin(spec.turn);
  const dirT = Math.cos(spec.turn);
  const local = (across: number, toward: number) => {
    const da = across - spec.across;
    const dt = toward - spec.toward;
    return { along: da * dirA + dt * dirT, side: da * dirT - dt * dirA };
  };
  const dry = ramp.spine.filter((point) => point.y >= level - depth);
  const alongs = dry.map((point) => local(point.across, point.toward).along);
  const from = Math.min(...alongs);
  const to = Math.max(...alongs);
  const half = spec.width / 2;
  /** Distance from a frame point to the box, 0 inside. */
  const distance = (across: number, toward: number): number => {
    const { along, side } = local(across, toward);
    const outAlong = Math.max(0, from - along, along - to);
    const outSide = Math.max(0, Math.abs(side) - half);
    return Math.hypot(outAlong, outSide);
  };
  return { distance };
}

/**
 * Frame points from just outside the edge of a ramp's landing to its bank point: the way off the
 * landing onto the bank (behind a slipway, beside a ramp along a wall).
 */
function toBank(spec: ShoreRampSpec): (readonly [number, number])[] {
  const dirA = Math.sin(spec.turn);
  const dirT = Math.cos(spec.turn);
  const [bankAcross, bankToward] = spec.bank;
  const da = bankAcross - spec.across;
  const dt = bankToward - spec.toward;
  const bankAlong = da * dirA + dt * dirT;
  const bankSide = da * dirT - dt * dirA;
  const half = spec.width / 2;
  const edge =
    Math.abs(bankSide) > half
      ? {
          along: Math.min(0, Math.max(-spec.landing, bankAlong)),
          side: Math.sign(bankSide) * (half + 0.1),
        }
      : { along: -spec.landing - 0.1, side: bankSide };
  const frameOfLocal = (along: number, side: number) =>
    [spec.across + dirA * along + dirT * side, spec.toward + dirT * along - dirA * side] as const;
  const points: (readonly [number, number])[] = [];
  for (let share = 0; share <= 1 + 1e-9; share += 0.1) {
    points.push(
      frameOfLocal(
        edge.along + (bankAlong - edge.along) * share,
        edge.side + (bankSide - edge.side) * share,
      ),
    );
  }
  return points;
}

/** Distance in x and z from a point to a triangle, 0 inside. */
function triangleDistance(
  x: number,
  z: number,
  t: readonly [number, number, number, number, number, number],
): number {
  const [ax, az, bx, bz, cx, cz] = t;
  const side = (px: number, pz: number, qx: number, qz: number) =>
    (qx - px) * (z - pz) - (qz - pz) * (x - px);
  const s1 = side(ax, az, bx, bz);
  const s2 = side(bx, bz, cx, cz);
  const s3 = side(cx, cz, ax, az);
  if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) return 0;
  const segment = (px: number, pz: number, qx: number, qz: number) => {
    const dx = qx - px;
    const dz = qz - pz;
    const length = dx * dx + dz * dz;
    const share =
      length > 0 ? Math.min(1, Math.max(0, ((x - px) * dx + (z - pz) * dz) / length)) : 0;
    return Math.hypot(x - (px + dx * share), z - (pz + dz * share));
  };
  return Math.min(segment(ax, az, bx, bz), segment(bx, bz, cx, cz), segment(cx, cz, ax, az));
}

/** The road ribbons and their aprons, as triangles in x and z. */
function roadTriangles(): (readonly [number, number, number, number, number, number])[] {
  const cut = apronCut(creekGaps());
  const triangles: (readonly [number, number, number, number, number, number])[] = [];
  for (const mesh of [buildRoadMesh(LAKE_IDS, cut.gaps), buildApronMesh(cut.aprons)]) {
    const p = mesh.positions;
    for (let at = 0; at + 8 < p.length; at += 9) {
      triangles.push([
        p[at] ?? 0,
        p[at + 2] ?? 0,
        p[at + 3] ?? 0,
        p[at + 5] ?? 0,
        p[at + 6] ?? 0,
        p[at + 8] ?? 0,
      ]);
    }
  }
  return triangles;
}

describe('shore ramps on the shipped locations', () => {
  const sites = new Map<LocationSlug, Site>();
  beforeAll(async () => {
    for (const slug of LOCATION_SLUGS) sites.set(slug, await siteOf(slug));
  }, 120_000);

  const site = (slug: LocationSlug): Site => {
    const found = sites.get(slug);
    if (found === undefined) throw new Error(`${slug}: not built`);
    return found;
  };

  it('builds no ramp where its bank has no ground', () => {
    const { frame, level } = site('village-pond');
    const none = locationRamps('village-pond', frame, level, () => undefined);
    expect(none.ramps).toEqual([]);
    expect(none.collider).toBeUndefined();
  });

  it('gives every fishing water at least one ramp', () => {
    for (const slug of LOCATION_SLUGS) expect(SHORE_RAMPS[slug].length).toBeGreaterThan(0);
  });

  for (const slug of LOCATION_SLUGS) {
    describe(slug, () => {
      it('collides with exactly the triangles it draws, in at most two draws per style', () => {
        const { built } = site(slug);
        const drawn: RampArrays[] = [];
        for (const [style, top] of built.tops) {
          drawn.push(top);
          const sides = built.sides.get(style);
          if (sides !== undefined) drawn.push(sides);
        }
        const merged = mergeArrays(drawn);
        expect(built.collider).toBeDefined();
        expect(built.collider?.vertices).toEqual(merged.positions);
        expect(built.collider?.indices).toEqual(merged.indices);
        // Every ramp's own triangles are in it, and nothing else.
        const own = built.ramps.reduce(
          (sum, ramp) => sum + ramp.top.indices.length + ramp.sides.indices.length,
          0,
        );
        expect(merged.indices.length).toBe(own);
        const vertexCount = merged.positions.length / 3;
        expect(merged.indices.every((index) => index < vertexCount)).toBe(true);
        expect(merged.positions.every(Number.isFinite)).toBe(true);
        expect(merged.normals.every(Number.isFinite)).toBe(true);
        expect(built.tops.size + built.sides.size).toBeLessThanOrEqual(4);
        expect(merged.indices.length / 3).toBeLessThanOrEqual(MAX_TRIANGLES);
      });

      for (const spec of SHORE_RAMPS[slug]) {
        describe(spec.id, () => {
          const rampOf = (): BuiltRamp => {
            const ramp = site(slug).built.ramps.find((entry) => entry.spec.id === spec.id);
            if (ramp === undefined) throw new Error(`${spec.id}: not built`);
            return ramp;
          };

          it('closes a filled landing with a wedge and kerb onto the bank', () => {
            const ramp = rampOf();
            expect(ramp.wing).toHaveLength(spec.drape ? 0 : 3);
            if (spec.drape) return;
            // The wedge's deck meets the bank along its bank edge: no ledge up, no gap down.
            const { frame, ground } = site(slug);
            const [, inner, point] = ramp.wing;
            if (inner === undefined || point === undefined) return;
            const [dirA, dirT] = [point[0] - inner[0], point[1] - inner[1]];
            const length = Math.hypot(dirA, dirT);
            const [bankA, bankT] = [spec.bank[0] - inner[0], spec.bank[1] - inner[1]];
            // The bank lies off the wedge's bank edge on this side.
            const cross = dirA * bankT - dirT * bankA;
            const [offA, offT] = [
              (-dirT / length) * Math.sign(cross) * 0.3,
              (dirA / length) * Math.sign(cross) * 0.3,
            ];
            for (let share = 0; share <= 1 + 1e-9; share += 0.1) {
              const across = inner[0] + dirA * share + offA;
              const toward = inner[1] + dirT * share + offT;
              const at = frameToWorld(frame, across, toward);
              const bankY = ground(at.x, at.z);
              expect(bankY, `${spec.id} ground beside the wedge`).toBeDefined();
              expect(
                Math.abs(ramp.topHeight - (bankY ?? 0)),
                `${spec.id} wedge to bank at ${across.toFixed(1)}, ${toward.toFixed(1)}`,
              ).toBeLessThanOrEqual(STEP_METERS);
            }
          });

          it('is a slope the walk climbs', () => {
            const { level } = site(slug);
            const limit = spec.drape ? DRAPED_MAX_DEGREES : DESIGN_MAX_DEGREES;
            const walked = slopesOf(rampOf().top).filter((t) => t.high > level - WALKED_DEPTH);
            expect(walked.length).toBeGreaterThan(10);
            const steepest = Math.max(...walked.map((t) => t.degrees));
            expect(steepest, `${spec.id} steepest walked slope`).toBeLessThanOrEqual(limit);
          });

          it('runs from a dry landing level with the bank to under the swimmers', () => {
            const { level, frame, ground } = site(slug);
            const ramp = rampOf();
            const heights = ramp.spine.map((point) => point.y);
            // Deeper than a swimmer stands up, so the swim ends on the ramp; or, in water too
            // shallow to swim in (Bridge Creek), down onto its bed.
            const last = ramp.spine.at(-1);
            expect(last).toBeDefined();
            const end = frameToWorld(frame, last?.across ?? 0, last?.toward ?? 0);
            const bed = ground(end.x, end.z) ?? -Infinity;
            const deep = Math.min(...heights) <= level - SWIM_LEAVE_DEPTH - 0.05;
            const onShallowBed =
              (last?.y ?? Infinity) <= bed + 0.01 && level - bed < SWIM_ENTER_DEPTH;
            expect(deep || onShallowBed, `${spec.id} reaches under the swimmers`).toBe(true);
            // The landing is dry.
            expect(ramp.topHeight).toBeGreaterThan(level + 0.2);
            // From the landing's edge to the bank point, the ground stays within a step of the
            // landing: no ledge up and no gap down between the ramp and the bank.
            for (const [across, toward] of toBank(spec)) {
              const at = frameToWorld(frame, across, toward);
              const bankY = ground(at.x, at.z);
              expect(bankY, `${spec.id} ground at ${across}, ${toward}`).toBeDefined();
              expect(
                Math.abs(ramp.topHeight - (bankY ?? 0)),
                `${spec.id} landing to bank at ${across}, ${toward}`,
              ).toBeLessThanOrEqual(STEP_METERS);
            }
          });

          it('keeps inside the location and off the open water of the fishing grid', () => {
            const { level, frame, ground } = site(slug);
            const ramp = rampOf();
            const radius = locationDisc(frame).radius - LOCATION_SEAM_METERS;
            const core = LAKE_FRAME.coreHalf;
            for (const point of [...pointsOf(ramp.top), ...pointsOf(ramp.sides)]) {
              const { across, toward } = worldToFrame(frame, point.x, point.z);
              expect(Math.hypot(across, toward)).toBeLessThan(radius);
              if (Math.abs(across) >= core || Math.abs(toward) >= core) continue;
              const deep = point.y <= level - TOE_DEPTH + 0.02;
              const onBed = point.y - (ground(point.x, point.z) ?? -Infinity) <= CORE_BED_METERS;
              expect(deep || onBed, `${spec.id} over the core at ${across}, ${toward}`).toBe(true);
            }
          });

          it('leaves the fishing spot, its cast, the placements, and the dressing clear', () => {
            const { level, data } = site(slug);
            const ramp = rampOf();
            const box = walkingBox(ramp, level, 0.3);
            // The wedge behind a filled ramp's landing, with its kerb, counts as the ramp's own.
            const [w0, w1, w2] = ramp.wing;
            const dry = {
              distance: (across: number, toward: number) =>
                w0 === undefined || w1 === undefined || w2 === undefined
                  ? box.distance(across, toward)
                  : Math.min(
                      box.distance(across, toward),
                      triangleDistance(across, toward, [...w0, ...w1, ...w2]),
                    ),
            };
            const spot = data.fishingSpot;
            if (spot !== null) {
              expect(dry.distance(spot.across, spot.toward)).toBeGreaterThanOrEqual(
                SPOT_REACH_METERS,
              );
              // The cast: from the spot to the middle of the grid, while over the shore.
              for (let share = 0; share <= 1; share += 0.02) {
                const across = spot.across * (1 - share);
                const toward = spot.toward * (1 - share);
                const core = LAKE_FRAME.coreHalf;
                if (Math.abs(across) < core && Math.abs(toward) < core) break;
                expect(dry.distance(across, toward)).toBeGreaterThanOrEqual(CAST_CLEARANCE_METERS);
              }
            }
            for (const placement of data.placements) {
              const solid = LOCATION_ASSET_SOLIDS.has(placement.asset);
              const clearance = solid ? SOLID_CLEARANCE_METERS : 0;
              expect(
                dry.distance(placement.across, placement.toward),
                `${spec.id} and ${placement.asset} at ${placement.across}, ${placement.toward}`,
              ).toBeGreaterThan(clearance);
            }
            const lakeId = lakeOfLocation(slug);
            for (const item of lakeId === undefined ? [] : LAKE_DRESSING[lakeId]) {
              expect(
                dry.distance(item.across, item.toward),
                `${spec.id} and ${item.model} at ${item.across}, ${item.toward}`,
              ).toBeGreaterThan(SOLID_CLEARANCE_METERS);
            }
          });
        });
      }
    });
  }

  it('keeps every ramp away from the roads and their aprons', () => {
    const roads = roadTriangles();
    expect(roads.length).toBeGreaterThan(1000);
    for (const slug of LOCATION_SLUGS) {
      const { frame, built } = site(slug);
      const disc = locationDisc(frame);
      const near = roads.filter(
        ([ax, az]) => Math.hypot(ax - disc.x, az - disc.z) < disc.radius + 20,
      );
      let nearest = Infinity;
      for (const ramp of built.ramps) {
        for (const point of [...pointsOf(ramp.top), ...pointsOf(ramp.sides)]) {
          for (const triangle of near) {
            nearest = Math.min(nearest, triangleDistance(point.x, point.z, triangle));
          }
        }
      }
      expect(nearest, `${slug} ramps to the nearest road`).toBeGreaterThanOrEqual(
        ROAD_CLEARANCE_METERS,
      );
    }
  });
});
