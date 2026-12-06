import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { distanceToOutline } from '../placement/access.ts';
import { roadJunctions } from '../placement/junctions.ts';
import type { RoadSpan } from './road-mesh.ts';
import { roadLength, roadOf, type Place } from '../world-layout.ts';
import { linearOf } from './colors.ts';
import { groundSurface, layerGap } from './ground-layers.ts';
import { ROAD_COLORS } from './palette.ts';
import { apronCut, buildApronMesh } from './road-apron.ts';
import {
  CORNER_LIFT,
  CORNER_RADIUS_METERS,
  STOP_BAR_FROM_METERS,
  STOP_BAR_METERS,
  buildCornerMesh,
  junctionCorners,
  WAY_COLORS,
  mergeSpans,
  paintBetween,
  roadWays,
  roadWidthAt,
  wayMouths,
  worldRoadPaint,
} from './road-markings.ts';
import {
  EDGE_LINE_METERS,
  buildRoadMesh,
  centerDashes,
  inRoadGap,
  roadSections,
  surfaceOf,
  type RoadGap,
  type RoadMesh,
} from './road-mesh.ts';
import { creekGaps, roadSurfaceHeight } from './road-surface.ts';

/**
 * The road markings stay on the road (bug 91): every painted triangle the game draws lies on a
 * carriageway or on a junction corner's curve, never inside a junction's crossing, and never
 * inside another road's carriageway (an edge line running on across a road's mouth). The edge
 * lines run unbroken everywhere else (bug 97): past every driveway, footpath, forecourt, and
 * farmyard, whose surface takes over the gravel shoulder between the line and the lot. Measured
 * on the drawn triangles.
 */

const LINE = linearOf(ROAD_COLORS.line);
/** A painted point may lie this far past the edge it is painted inside, in meters. */
const EDGE_TOLERANCE = 0.02;
/** A painted point keeps at least this far from a junction's crossing, in meters. */
const MARGIN = 0.1;
/** The edge lines are probed this often along each road, in meters. */
const LINE_STEP = 0.025;
/** The longest stretch of an edge line allowed to go unpainted outside a junction, in meters. */
const LONGEST_GAP = 0.05;

/** Triangles of a mesh bucketed on a 1 m grid, with their colors, for point queries. */
interface TriangleGrid {
  readonly cells: Map<number, number[]>;
  readonly positions: Float32Array[];
  readonly colors: Float32Array[];
}

const cellOf = (x: number, z: number) => Math.floor(x) * 100_003 + Math.floor(z);

function triangleGrid(meshes: readonly RoadMesh[]): TriangleGrid {
  const cells = new Map<number, number[]>();
  const positions: Float32Array[] = [];
  const colors: Float32Array[] = [];
  for (const mesh of meshes) {
    for (let at = 0; at + 8 < mesh.positions.length; at += 9) {
      const id = positions.length;
      positions.push(mesh.positions.slice(at, at + 9));
      colors.push(mesh.colors.slice(at, at + 3));
      const xs = [
        mesh.positions[at] ?? 0,
        mesh.positions[at + 3] ?? 0,
        mesh.positions[at + 6] ?? 0,
      ];
      const zs = [
        mesh.positions[at + 2] ?? 0,
        mesh.positions[at + 5] ?? 0,
        mesh.positions[at + 8] ?? 0,
      ];
      for (let i = Math.floor(Math.min(...xs)); i <= Math.floor(Math.max(...xs)); i += 1) {
        for (let j = Math.floor(Math.min(...zs)); j <= Math.floor(Math.max(...zs)); j += 1) {
          const key = cellOf(i, j);
          const list = cells.get(key);
          if (list === undefined) cells.set(key, [id]);
          else list.push(id);
        }
      }
    }
  }
  return { cells, positions, colors };
}

/** The colors of the triangles that hold a point seen from above (edges included). */
function colorsAt(grid: TriangleGrid, point: Place): Float32Array[] {
  const found: Float32Array[] = [];
  for (const id of grid.cells.get(cellOf(point.x, point.z)) ?? []) {
    const t = grid.positions[id];
    const color = grid.colors[id];
    if (t === undefined || color === undefined) continue;
    const [ax, az, bx, bz, cx, cz] = [t[0], t[2], t[3], t[5], t[6], t[8]].map((v) => v ?? 0) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const d1 = (point.x - bx) * (az - bz) - (ax - bx) * (point.z - bz);
    const d2 = (point.x - cx) * (bz - cz) - (bx - cx) * (point.z - cz);
    const d3 = (point.x - ax) * (cz - az) - (cx - ax) * (point.z - az);
    const epsilon = 1e-9;
    const negative = d1 < -epsilon || d2 < -epsilon || d3 < -epsilon;
    const positive = d1 > epsilon || d2 > epsilon || d3 > epsilon;
    if (!(negative && positive)) found.push(color);
  }
  return found;
}

const sameColor = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  [0, 1, 2].every((index) => Math.abs((a[index] ?? 0) - (b[index] ?? 0)) < 1e-4);

/**
 * A point across a road's drawn cross section at `meters`: `share` of the way from edge `from`
 * to edge `from + 1` (the ribbon's own sections, as it interpolates them).
 */
function acrossAt(lakeId: LakeId, meters: number, from: number, share: number): Place {
  const road = roadOf(lakeId);
  const sections = roadSections(lakeId);
  let index = 0;
  while (index < road.length - 2 && (road[index + 1]?.meters ?? Infinity) <= meters) index += 1;
  const start = road[index]?.meters ?? 0;
  const end = road[index + 1]?.meters ?? start;
  const along = end > start ? (meters - start) / (end - start) : 0;
  const at = (section: number, edge: number) => {
    const a = sections[section]?.[edge] ?? { x: 0, z: 0 };
    const b = sections[section + 1]?.[edge] ?? a;
    return { x: a.x + (b.x - a.x) * along, z: a.z + (b.z - a.z) * along };
  };
  const p = at(index, from);
  const q = at(index, from + 1);
  return { x: p.x + (q.x - p.x) * share, z: p.z + (q.z - p.z) * share };
}

/** True when the road's ribbon is asphalt on both ends of the segment holding `meters`. */
function asphaltAt(lakeId: LakeId, meters: number): boolean {
  const road = roadOf(lakeId);
  let index = 0;
  while (index < road.length - 2 && (road[index + 1]?.meters ?? Infinity) <= meters) index += 1;
  const a = road[index];
  const b = road[index + 1];
  return (
    a !== undefined &&
    b !== undefined &&
    surfaceOf(lakeId, a) === 'asphalt' &&
    surfaceOf(lakeId, b) === 'asphalt'
  );
}

/** The stretches of a road side where the edge line gives way to a junction corner's curve. */
function cornerBreaks(lakeId: LakeId, side: 'left' | 'right'): RoadSpan[] {
  return junctionCorners().flatMap((corner) =>
    corner.roads
      .filter((road) => road.lakeId === lakeId && road.side === side)
      .map((road) => ({
        from: Math.min(road.junction, road.tangent),
        to: Math.max(road.junction, road.tangent),
      })),
  );
}

/** True when `meters` lies in a gap the ribbon leaves out (the bridge span, an apron's stretch). */
const inGap = (gaps: readonly RoadGap[], lakeId: LakeId, meters: number) =>
  inRoadGap(gaps, lakeId, meters, meters);

/** Where a point lies against a road: its distance along it and across its center line. */
function placeOnRoad(lakeId: LakeId, point: Place): { meters: number; across: number } {
  const road = roadOf(lakeId);
  let best = { meters: 0, across: Infinity };
  for (let index = 0; index < road.length - 1; index += 1) {
    const a = road[index];
    const b = road[index + 1];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0) continue;
    const raw = ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared;
    // Past the square ends of the road there is no road.
    if ((raw < 0 && index === 0) || (raw > 1 && index === road.length - 2)) continue;
    const share = Math.min(1, Math.max(0, raw));
    const across = Math.hypot(point.x - (a.x + dx * share), point.z - (a.z + dz * share));
    if (across < best.across) {
      best = { meters: a.meters + (b.meters - a.meters) * share, across };
    }
  }
  return best;
}

/** The painted triangles of a mesh: their corners pulled 1 cm toward the middle, and the middle. */
function paintedPoints(mesh: RoadMesh): Place[][] {
  const triangles: Place[][] = [];
  for (let at = 0; at + 8 < mesh.positions.length; at += 9) {
    const color = [mesh.colors[at] ?? 0, mesh.colors[at + 1] ?? 0, mesh.colors[at + 2] ?? 0];
    if (color.some((channel, index) => Math.abs(channel - (LINE[index] ?? 0)) > 1e-4)) continue;
    const corners = [0, 3, 6].map((offset) => ({
      x: mesh.positions[at + offset] ?? 0,
      z: mesh.positions[at + offset + 2] ?? 0,
    }));
    const middle = {
      x: corners.reduce((sum, p) => sum + p.x, 0) / 3,
      z: corners.reduce((sum, p) => sum + p.z, 0) / 3,
    };
    const pulled = corners.map((p) => {
      const dx = middle.x - p.x;
      const dz = middle.z - p.z;
      const length = Math.hypot(dx, dz);
      const step = Math.min(0.01, length / 2);
      return length > 0 ? { x: p.x + (dx / length) * step, z: p.z + (dz / length) * step } : p;
    });
    triangles.push([...pulled, middle]);
  }
  return triangles;
}

/** The roads whose carriageway holds a point, at least `inside` meters in from the edge. */
function carriagewaysAt(point: Place, inside: number): LakeId[] {
  return LAKE_IDS.filter((lakeId) => {
    const { meters, across } = placeOnRoad(lakeId, point);
    return across <= roadWidthAt(lakeId, meters) / 2 - inside;
  });
}

/** True when a point lies on a corner's curved line (its band from the curve inward). */
function onCornerLine(point: Place): boolean {
  return junctionCorners().some((corner) => {
    const distance = Math.hypot(point.x - corner.center.x, point.z - corner.center.z);
    if (distance < corner.radius - EDGE_TOLERANCE) return false;
    if (distance > corner.radius + EDGE_LINE_METERS + EDGE_TOLERANCE) return false;
    let angle = Math.atan2(point.z - corner.center.z, point.x - corner.center.x) - corner.fromAngle;
    while (angle > Math.PI) angle -= 2 * Math.PI;
    while (angle < -Math.PI) angle += 2 * Math.PI;
    const share = angle / corner.sweep;
    return share >= -0.01 && share <= 1.01;
  });
}

/** The crossing of every junction: the outline through the corners where the edges meet. */
function crossings(): Place[][] {
  return roadJunctions().map((junction) => {
    const points = junctionCorners()
      .filter((corner) => corner.junctionId === junction.id)
      .map((corner) => corner.corner);
    // Counter clockwise around the junction's middle.
    return points.sort(
      (a, b) =>
        Math.atan2(a.z - junction.z, a.x - junction.x) -
        Math.atan2(b.z - junction.z, b.x - junction.x),
    );
  });
}

/** Distance from a point to an outline's edges, negative inside it. */
function signedDistance(outline: readonly Place[], point: Place): number {
  const outside = distanceToOutline(outline, point.x, point.z);
  if (outside > 0) return outside;
  let nearest = Infinity;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    if (a === undefined || b === undefined) continue;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const length = ex * ex + ez * ez;
    const share =
      length === 0
        ? 0
        : Math.min(1, Math.max(0, ((point.x - a.x) * ex + (point.z - a.z) * ez) / length));
    nearest = Math.min(nearest, Math.hypot(a.x + ex * share - point.x, a.z + ez * share - point.z));
  }
  return -nearest;
}

describe('road markings', () => {
  const states = [apronCut([]), apronCut(creekGaps())];

  it('splits spans and dashes as painted', () => {
    expect(
      mergeSpans([
        { from: 5, to: 8 },
        { from: 0, to: 2 },
        { from: 7, to: 9 },
      ]),
    ).toEqual([
      { from: 0, to: 2 },
      { from: 5, to: 9 },
    ]);
    expect(
      paintBetween(0, 20, [
        { from: 4, to: 5 },
        { from: 6, to: 12 },
      ]),
    ).toEqual([
      { from: 0, to: 4 },
      { from: 12, to: 20 },
    ]);
    // The apron's dashes (floor(meters / 6) even) are the ribbon's.
    for (const dash of centerDashes(0, 100)) {
      expect(Math.floor(dash.from / 6) % 2).toBe(0);
      expect(dash.to - dash.from).toBeLessThanOrEqual(6);
    }
  });

  it('turns every edge line around the junction corners on a curve', () => {
    const corners = junctionCorners();
    const ribbon = buildRoadMesh(LAKE_IDS, [], worldRoadPaint);
    // The Town crossroads: four roads, four corners.
    expect(corners).toHaveLength(4);
    for (const corner of corners) {
      expect(Math.abs(corner.sweep)).toBeCloseTo(Math.PI / 2, 1);
      expect(corner.radius).toBe(CORNER_RADIUS_METERS);
      for (const [index, road] of corner.roads.entries()) {
        // The curve leaves the road's drawn edge where the straight line stops: the ribbon is
        // cut there, and the cut's edge vertex is the curve's end.
        const leaves = index === 0 ? corner.start : corner.end;
        let nearest = Infinity;
        for (let at = 0; at < ribbon.positions.length; at += 3) {
          const dx = (ribbon.positions[at] ?? 0) - leaves.x;
          const dz = (ribbon.positions[at + 2] ?? 0) - leaves.z;
          if (Math.abs(dx) > 1 || Math.abs(dz) > 1) continue;
          nearest = Math.min(nearest, Math.hypot(dx, dz));
        }
        expect(nearest, `road ${road.lakeId} ${road.side}`).toBeLessThan(0.005);
        const plan = worldRoadPaint(road.lakeId);
        // The line leaves the junction exactly where the curve leaves the edge.
        const first = plan.edge[road.side][0];
        expect(first?.from, `road ${road.lakeId} ${road.side}`).toBeCloseTo(road.tangent, 6);
        // The shoulders inside the crossing are asphalt.
        expect(plan.paved[road.side][0]?.to).toBeCloseTo(road.crossing, 6);
        // The crossing ends at the other road's edge, about half its width from the middle.
        expect(Math.abs(road.crossing - road.junction)).toBeGreaterThan(3.3);
        expect(Math.abs(road.crossing - road.junction)).toBeLessThan(3.7);
      }
    }
  });

  it('starts the center line at the stop bar of the lane into the junction', () => {
    for (const lakeId of LAKE_IDS) {
      const plan = worldRoadPaint(lakeId);
      expect(plan.center[0]?.from).toBeCloseTo(STOP_BAR_FROM_METERS, 6);
      // One bar across the lane into the junction, the left of a road leaving toward its lake.
      expect(plan.stop.left).toHaveLength(1);
      expect(plan.stop.left[0]?.from).toBeCloseTo(STOP_BAR_FROM_METERS, 6);
      expect(plan.stop.left[0]?.to).toBeCloseTo(STOP_BAR_FROM_METERS + STOP_BAR_METERS, 6);
      expect(plan.stop.right).toEqual([]);
      expect(plan.center.at(-1)?.to ?? 0).toBeLessThanOrEqual(roadLength(lakeId));
    }
  });

  it('runs the edge lines past every way in, its surface taking over the shoulder', () => {
    const ways = roadWays();
    const cut = apronCut([]);
    const ribbon = triangleGrid([buildRoadMesh(LAKE_IDS, cut.gaps, worldRoadPaint)]);
    let mouths = 0;
    const kinds = new Set<string>();
    for (const lakeId of LAKE_IDS) {
      const plan = worldRoadPaint(lakeId);
      const crossing = { left: plan.paved.left, right: plan.paved.right };
      for (const side of ['left', 'right'] as const) {
        expect(plan.shoulder[side]).toEqual(wayMouths(lakeId, ways)[side]);
        // Only the junction corners break the line: every stretch without it lies in one.
        const breaks = cornerBreaks(lakeId, side);
        let at = 0;
        for (const span of [...plan.edge[side], { from: roadLength(lakeId), to: Infinity }]) {
          if (span.from > at) {
            expect(
              breaks.some((corner) => corner.from <= at + 1e-9 && corner.to >= span.from - 1e-9),
              `road ${lakeId} ${side}: no line from ${at.toFixed(2)} to ${span.from.toFixed(2)}`,
            ).toBe(true);
          }
          at = span.to;
        }
        for (const mouth of plan.shoulder[side]) {
          const middle = (mouth.from + mouth.to) / 2;
          if (!asphaltAt(lakeId, middle) || inGap(cut.gaps, lakeId, middle)) continue;
          if (crossing[side].some((span) => middle >= span.from && middle < span.to)) continue;
          mouths += 1;
          const kind = Object.entries(WAY_COLORS).find(([, color]) =>
            sameColor(color, mouth.color),
          )?.[0];
          if (kind !== undefined) kinds.add(kind);
          // The line runs on over the way's mouth.
          expect(
            plan.edge[side].some((span) => span.from <= mouth.from && span.to >= mouth.to),
            `line over the way at ${lakeId} ${side} ${middle.toFixed(2)}`,
          ).toBe(true);
          // The drawn shoulder there is the way's surface (edge 0 to 1 on the left, 6 to 7 on
          // the right).
          const point = acrossAt(lakeId, middle, side === 'left' ? 0 : 6, 0.5);
          const colors = colorsAt(ribbon, point);
          expect(
            colors.length,
            `shoulder at ${lakeId} ${side} ${middle.toFixed(2)}`,
          ).toBeGreaterThan(0);
          for (const color of colors) expect(sameColor(color, mouth.color)).toBe(true);
        }
      }
    }
    // The settlements' lots meet the roads in many places, with every kind of way that crosses
    // the shoulder. Footpaths stop at its outer edge, so the shoulder runs on past them, as a
    // sidewalk does (`footpaths.test.ts`).
    expect(mouths).toBeGreaterThan(100);
    expect([...kinds].sort()).toEqual(['driveway', 'farmyard', 'forecourt']);
  });

  it('draws every edge line unbroken outside the junction corners', () => {
    for (const cut of states) {
      const painted = triangleGrid([
        buildRoadMesh(LAKE_IDS, cut.gaps, worldRoadPaint),
        buildApronMesh(cut.aprons),
        buildCornerMesh(),
      ]);
      let probed = 0;
      for (const lakeId of LAKE_IDS) {
        const length = roadLength(lakeId);
        for (const side of ['left', 'right'] as const) {
          const breaks = cornerBreaks(lakeId, side);
          let gap = 0;
          let longest = { meters: 0, gap: 0 };
          for (let meters = 0; meters <= length; meters += LINE_STEP) {
            // No line at a junction corner (its curve), in a gap the ribbon leaves out (the
            // aprons fade their paint into the location's surface), or off the asphalt.
            const skip =
              breaks.some((span) => meters >= span.from && meters <= span.to) ||
              inGap(cut.gaps, lakeId, meters) ||
              !asphaltAt(lakeId, meters);
            if (skip) {
              gap = 0;
              continue;
            }
            probed += 1;
            // The middle of the line strip: edge 1 to 2 on the left, 5 to 6 on the right.
            const point = acrossAt(lakeId, meters, side === 'left' ? 1 : 5, 0.5);
            const line = colorsAt(painted, point).some((color) => sameColor(color, LINE));
            gap = line ? 0 : gap + LINE_STEP;
            if (gap > longest.gap) longest = { meters, gap };
          }
          expect(
            longest.gap,
            `road ${lakeId} ${side}: unpainted line at ${longest.meters.toFixed(2)} m`,
          ).toBeLessThanOrEqual(LONGEST_GAP);
        }
      }
      expect(probed).toBeGreaterThan(100_000);
    }
  }, 180_000);

  it('paints only on a carriageway or a corner curve, clear of the crossings', () => {
    const crossingOutlines = crossings();
    for (const cut of states) {
      const meshes = [
        buildRoadMesh(LAKE_IDS, cut.gaps, worldRoadPaint),
        buildApronMesh(cut.aprons),
        buildCornerMesh(),
      ];
      let painted = 0;
      for (const mesh of meshes) {
        for (const triangle of paintedPoints(mesh)) {
          painted += 1;
          for (const point of triangle) {
            const at = `(${point.x.toFixed(2)}, ${point.z.toFixed(2)})`;
            // On the road surface: a carriageway or a corner's curve.
            const onRoad = carriagewaysAt(point, -EDGE_TOLERANCE).length > 0 || onCornerLine(point);
            expect(onRoad, `paint off the road at ${at}`).toBe(true);
            // Never well inside two carriageways at once: no line across a road's mouth.
            expect(carriagewaysAt(point, 0.05).length, `paint in a crossing at ${at}`).toBeLessThan(
              2,
            );
            for (const outline of crossingOutlines) {
              expect(
                signedDistance(outline, point),
                `paint in a crossing at ${at}`,
              ).toBeGreaterThan(MARGIN);
            }
          }
        }
      }
      expect(painted).toBeGreaterThan(1000);
    }
  }, 180_000);

  it('lays the corner pieces over the ribbons without touching them', () => {
    const corners = buildCornerMesh();
    expect(corners.positions.length).toBeGreaterThan(0);
    for (let at = 0; at < corners.positions.length; at += 3) {
      const x = corners.positions[at] ?? 0;
      const y = corners.positions[at + 1] ?? 0;
      const z = corners.positions[at + 2] ?? 0;
      expect(y - roadSurfaceHeight(x, z)).toBeGreaterThan(CORNER_LIFT - 1e-4);
    }
    // Between the vertices too: the triangles never dip into a ribbon's crown.
    const ribbon = groundSurface(buildRoadMesh(LAKE_IDS, [], worldRoadPaint).positions);
    const gap = layerGap(ribbon, groundSurface(corners.positions), 0.02);
    expect(gap.overlap).toBeGreaterThan(0);
    expect(gap.gap).toBeGreaterThan(0.002);
  });
});
