import { LAKE_IDS, type LakeId } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { distanceToOutline } from '../placement/access.ts';
import { roadJunctions } from '../placement/junctions.ts';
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
  mergeSpans,
  openingBreaks,
  paintBetween,
  roadOpenings,
  roadWidthAt,
  worldRoadPaint,
} from './road-markings.ts';
import { EDGE_LINE_METERS, buildRoadMesh, centerDashes, type RoadMesh } from './road-mesh.ts';
import { creekGaps, roadSurfaceHeight } from './road-surface.ts';

/**
 * The road markings stay on the road (bug 91): every painted triangle the game draws lies on a
 * carriageway or on a junction corner's curve, never inside a junction's crossing, never inside
 * another road's carriageway (an edge line running on across a road's mouth), and never over a
 * driveway, forecourt, or farmyard that opens onto the road. Measured on the drawn triangles.
 */

const LINE = linearOf(ROAD_COLORS.line);
/** A painted point may lie this far past the edge it is painted inside, in meters. */
const EDGE_TOLERANCE = 0.02;
/** A painted point keeps at least this far from a junction's crossing and a way in, in meters. */
const MARGIN = 0.1;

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

  it('breaks the edge lines at the driveways, forecourts, and farmyards that open onto a road', () => {
    const zones = roadOpenings();
    let breaks = 0;
    for (const lakeId of LAKE_IDS) {
      const open = openingBreaks(lakeId, zones);
      breaks += open.left.length + open.right.length;
    }
    // The settlements' lots open onto the roads in many places.
    expect(breaks).toBeGreaterThan(50);
  });

  it('paints only on a carriageway or a corner curve, clear of crossings and ways in', () => {
    const openings = roadOpenings();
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
            for (const zone of openings) {
              const near = zone.outline[0];
              if (near === undefined || Math.hypot(near.x - point.x, near.z - point.z) > 60)
                continue;
              expect(
                distanceToOutline(zone.outline, point.x, point.z),
                `paint over ${zone.id} at ${at}`,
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
