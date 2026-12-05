import { readFileSync } from 'node:fs';
import path from 'node:path';

import { BRIDGE_ROAD_METERS, LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { beforeAll, describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import {
  BRIDGE_CREEK,
  lakeLocation,
  locationAvailable,
  type LocationSlug,
} from '../../assets/manifest.ts';
import { frameOf, parseLocation } from '../locations/location-data.ts';
import { placedTriangles, surfacesAt, type WorldTriangles } from '../placement/footing.ts';
import { bridgeOf, forwardOf, pointAlong, roadLength } from '../world-layout.ts';
import { linearOf } from './colors.ts';
import { ROAD_COLORS } from './palette.ts';
import {
  apronColor,
  apronCut,
  apronGrid,
  buildApronCollider,
  buildApronMesh,
  roadAprons,
  type Apron,
  type ApronGrid,
} from './road-apron.ts';
import { buildRoadMesh } from './road-mesh.ts';
import { creekGaps, roadSurfaceHeight } from './road-surface.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** The aprons while the Bridge Creek location is in the scene: every entrance has one. */
const cut = apronCut(creekGaps());

/** A point `across` meters to the right of the center line, `meters` along a road. */
function sideOf(lakeId: LakeId, meters: number, across: number): { x: number; z: number } {
  const at = pointAlong(lakeId, meters);
  const forward = forwardOf(at.heading);
  return { x: at.x - forward.z * across, z: at.z + forward.x * across };
}

/** The vertices of a row of a grid. */
function rowOf(grid: ApronGrid, row: number) {
  return grid.vertices.slice(row * grid.columns, (row + 1) * grid.columns);
}

/** The row of a grid where the apron leaves the ribbon, and the row at the joint. */
function endsOf(grid: ApronGrid) {
  const first = rowOf(grid, 0);
  const last = rowOf(grid, grid.rows - 1);
  return grid.apron.side === 1 ? { start: first, joint: last } : { start: last, joint: first };
}

/** Meters from the joint back toward the ribbon. */
function backFrom(apron: Apron, meters: number): number {
  return apron.joint - apron.side * meters;
}

describe('the aprons where the world road meets a location', () => {
  it('has one at the entrance of every location, the Bridge Creek ones while it is mounted', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('The Village Pond road has a bridge.');
    for (const lakeId of LAKE_IDS) {
      const landing = cut.aprons.find(
        (apron) => apron.lakeId === lakeId && apron.joint === roadLength(lakeId),
      );
      expect(landing, `landing of lake ${lakeId}`).toBeDefined();
    }
    const creek = cut.aprons.filter(
      (apron) => apron.joint === bridge.start || apron.joint === bridge.end,
    );
    expect(creek.map((apron) => apron.side).sort()).toEqual([-1, 1]);
    for (const apron of creek) {
      expect(apron.endWidth).toBe(BRIDGE_ROAD_METERS);
      expect(apron.end).toBe('dirt');
    }
    // Without the location the ribbon crosses the placeholder bridge: no joint there.
    expect(roadAprons([]).filter((apron) => apron.joint === bridge.start)).toEqual([]);
  });

  it('starts on the ribbon cut section, edge for edge, and leaves no ribbon under it', () => {
    const ribbon = buildRoadMesh(LAKE_IDS, cut.gaps);
    const triangles: WorldTriangles = Float64Array.from(ribbon.positions);
    for (const apron of cut.aprons) {
      const grid = apronGrid(apron);
      const { start } = endsOf(grid);
      const name = `lake ${apron.lakeId} at ${apron.joint}`;
      // The edges between strips are the ribbon's edges; the apron's finer columns lie on the
      // straight lines between them, as the ribbon's own triangles do.
      const edges = start.filter(
        (_, column) =>
          column === 0 ||
          column === grid.columns - 1 ||
          grid.strip[column - 1] !== grid.strip[column],
      );
      expect(edges.length, name).toBe(grid.strips.length + 1);
      for (const vertex of edges) {
        let nearest = Infinity;
        for (let i = 0; i < ribbon.positions.length; i += 3) {
          const dx = (ribbon.positions[i] ?? 0) - vertex.x;
          const dz = (ribbon.positions[i + 2] ?? 0) - vertex.z;
          if (Math.abs(dx) > 1 || Math.abs(dz) > 1) continue;
          const dy = (ribbon.positions[i + 1] ?? 0) - vertex.y;
          nearest = Math.min(nearest, Math.hypot(dx, dy, dz));
        }
        // No crack, no step: the apron shares the ribbon's edge.
        expect(nearest, name).toBeLessThan(0.002);
      }
      // One surface over the apron: the ribbon does not draw under it (no z-fighting).
      for (const across of [-1, 0, 1]) {
        const point = sideOf(apron.lakeId, backFrom(apron, apron.length / 2), across);
        expect(surfacesAt(triangles, point.x, point.z), name).toEqual([]);
      }
    }
  });

  it('narrows to the width of the location road and eases down to its ground at the joint', () => {
    for (const apron of cut.aprons) {
      const grid = apronGrid(apron);
      const { start, joint } = endsOf(grid);
      const name = `lake ${apron.lakeId} at ${apron.joint}`;
      const span = (row: typeof joint) => {
        const left = row[0];
        const right = row.at(-1);
        if (left === undefined || right === undefined) return 0;
        return Math.hypot(right.x - left.x, right.z - left.z);
      };
      // The road surface plus its narrowed shoulders: within a meter of the location's road.
      expect(span(joint), name).toBeGreaterThanOrEqual(apron.endWidth);
      expect(span(joint), name).toBeLessThanOrEqual(apron.endWidth + 1);
      expect(span(start), name).toBeGreaterThan(span(joint) - 0.01);
      for (const vertex of joint) {
        expect(vertex.y, name).toBeGreaterThan(apron.endHeight);
        expect(vertex.y, name).toBeLessThan(apron.endHeight + 0.02);
      }
    }
  });

  it('is walked and driven where it is drawn, with no step along the way', () => {
    for (const apron of cut.aprons) {
      const name = `lake ${apron.lakeId} at ${apron.joint}`;
      // From five meters before the apron to the joint, along the middle of the road.
      let previous: number | undefined;
      for (let back = apron.length + 5; back >= 0.05; back -= 0.1) {
        const point = sideOf(apron.lakeId, backFrom(apron, back), 0);
        const height = roadSurfaceHeight(point.x, point.z, creekGaps());
        expect(height, `${name}, ${back.toFixed(2)} m from the joint`).toBeGreaterThan(-Infinity);
        if (previous !== undefined) {
          expect(Math.abs(height - previous), `${name}, ${back.toFixed(2)} m`).toBeLessThan(0.01);
        }
        previous = height;
      }
    }
    // The collider is the drawn surface: as many triangles, on the same corners.
    const mesh = buildApronMesh(cut.aprons);
    const collider = buildApronCollider(cut.aprons);
    expect(collider.indices.length).toBe(mesh.positions.length / 3);
    for (const index of collider.indices) expect(index).toBeLessThan(collider.vertices.length / 3);
  });

  it('keeps the ribbon colors where it starts and takes the location surface at the joint', () => {
    for (const apron of cut.aprons) {
      const grid = apronGrid(apron);
      const { start, joint } = endsOf(grid);
      const name = `lake ${apron.lakeId} at ${apron.joint}`;
      start.forEach((vertex, column) => {
        const strip = grid.strips[grid.strip[Math.min(column, grid.strip.length - 1)] ?? 0];
        if (strip === undefined || strip === 'mark') return;
        expect(apronColor(strip, apron.end, vertex), name).toEqual(linearOf(ROAD_COLORS[strip]));
      });
      const end = linearOf(ROAD_COLORS[apron.end]);
      for (const vertex of joint) {
        if (vertex.edge > 0.75) continue;
        const color = apronColor('asphalt', apron.end, vertex);
        for (let channel = 0; channel < 3; channel += 1) {
          expect(color[channel], name).toBeCloseTo(end[channel] ?? 0, 5);
        }
      }
    }
  });
});

/** An entrance of a location: where the world road meets its surface. */
interface Entrance {
  readonly slug: LocationSlug;
  readonly lakeId: LakeId;
  readonly joint: number;
  readonly side: 1 | -1;
}

/** The five ways in: the landing of every lake, and both ends of the Bridge Creek span. */
const ENTRANCES: readonly Entrance[] = LAKE_IDS.flatMap((lakeId): Entrance[] => {
  const landing = {
    slug: lakeLocation(lakeId),
    lakeId,
    joint: roadLength(lakeId),
    side: 1,
  } as const;
  const bridge = bridgeOf(lakeId);
  if (bridge === undefined) return [landing];
  return [
    landing,
    { slug: BRIDGE_CREEK, lakeId, joint: bridge.start, side: 1 },
    { slug: BRIDGE_CREEK, lakeId, joint: bridge.end, side: -1 },
  ];
});

const shipped = ENTRANCES.every((entrance) => locationAvailable(entrance.slug));

describe.skipIf(!shipped)('the entrances of the shipped locations', () => {
  const grounds = new Map<LocationSlug, WorldTriangles>();

  beforeAll(async () => {
    for (const { slug } of ENTRANCES) {
      if (grounds.has(slug)) continue;
      const data = parseLocation(
        JSON.parse(readFileSync(path.join(PUBLIC, 'assets', 'locations', `${slug}.json`), 'utf8')),
        slug,
      );
      const frame = frameOf(data);
      const ground = await glbGeometry(readFileSync(path.join(PUBLIC, data.groundModel)));
      grounds.set(
        slug,
        placedTriangles(ground, {
          x: frame.origin.x,
          y: 0,
          z: frame.origin.z,
          yaw: frame.heading,
          scale: 1,
        }),
      );
    }
  }, 120_000);

  it('meet the ground of each location without a step, where the old ribbon stood 6 to 10 cm over it', () => {
    expect(ENTRANCES).toHaveLength(6);
    for (const entrance of ENTRANCES) {
      const ground = grounds.get(entrance.slug);
      if (ground === undefined) throw new Error(`No ground for ${entrance.slug}.`);
      const back = entrance.joint - entrance.side * 0.05;
      for (const across of [-1, 0, 1]) {
        const point = sideOf(entrance.lakeId, back, across);
        const road = roadSurfaceHeight(point.x, point.z, creekGaps());
        const below = Math.max(...surfacesAt(ground, point.x, point.z));
        const name = `${entrance.slug} at ${entrance.joint}, ${across} m across`;
        // On the middle at most 2 cm over it; a meter off the middle the ground of Forest Lake
        // has a hollow of its own 4 cm deep right at the joint.
        expect(road - below, name).toBeGreaterThanOrEqual(0);
        expect(road - below, name).toBeLessThanOrEqual(across === 0 ? 0.02 : 0.05);
      }
    }
  });
});
