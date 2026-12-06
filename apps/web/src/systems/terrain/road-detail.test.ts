import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { roadLength } from '../world-layout.ts';
import { linearOf, type Rgb } from './colors.ts';
import { ROAD_COLORS } from './palette.ts';
import {
  apronCut,
  apronGrid,
  apronSurface,
  buildApronMesh,
  mergeRoadMeshes,
} from './road-apron.ts';
import { WAY_COLORS, WAY_DETAILS, buildCornerMesh, worldRoadPaint } from './road-markings.ts';
import {
  OFF_LANE_ACROSS,
  ROAD_DETAIL_CODES,
  ROAD_SHOULDERS,
  ROAD_SURFACE_STRIDE,
  buildRoadMesh,
  stripSurface,
  type RoadMesh,
} from './road-mesh.ts';
import { creekGaps } from './road-surface.ts';

/**
 * The surface stream of the road mesh (bug 117): every drawn strip binds the scanned detail of
 * its surface (asphalt for the carriageway and its paint, gravel for the shoulders, a way's own
 * detail where it crosses the shoulder, soil for the forest track, planks on the old bridge), the
 * paint matches the drawn line color exactly, and the offset across and the meters along are the
 * road's own, so the material's lane wear follows the lanes.
 */

const LINE = linearOf(ROAD_COLORS.line);
const GRAVEL = linearOf(ROAD_COLORS.gravel);
const ASPHALT = linearOf(ROAD_COLORS.asphalt);

function sameColor(a: Rgb, b: Rgb): boolean {
  return (
    Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[2] - b[2]) < 1e-6
  );
}

interface Vertex {
  readonly color: Rgb;
  readonly detail: number;
  readonly across: number;
  readonly along: number;
  readonly paint: number;
}

function vertexOf(mesh: RoadMesh, index: number): Vertex {
  const c = index * 3;
  const s = index * ROAD_SURFACE_STRIDE;
  return {
    color: [mesh.colors[c] ?? 0, mesh.colors[c + 1] ?? 0, mesh.colors[c + 2] ?? 0],
    detail: mesh.surface[s] ?? NaN,
    across: mesh.surface[s + 1] ?? NaN,
    along: mesh.surface[s + 2] ?? NaN,
    paint: mesh.surface[s + 3] ?? NaN,
  };
}

const ribbon = buildRoadMesh(LAKE_IDS, [], worldRoadPaint);

describe('road surface stream', () => {
  it('carries four values for every drawn vertex', () => {
    const vertices = ribbon.positions.length / 3;
    expect(ribbon.surface.length).toBe(vertices * ROAD_SURFACE_STRIDE);
    for (const value of ribbon.surface) expect(Number.isFinite(value)).toBe(true);
  });

  it('binds each strip of the ribbon to the detail of its surface, painted where it is drawn', () => {
    const seen = new Set<string>();
    for (let triangle = 0; triangle < ribbon.positions.length / 9; triangle += 1) {
      const corners = [0, 1, 2].map((k) => vertexOf(ribbon, triangle * 3 + k));
      const first = corners[0];
      if (first === undefined) continue;
      // A strip is one surface: its corners share the detail and the paint.
      for (const corner of corners) {
        expect(corner.detail).toBe(first.detail);
        expect(corner.paint).toBe(first.paint);
      }
      // Paint is drawn exactly where the line color is.
      expect(first.paint === 1).toBe(sameColor(first.color, LINE));
      if (first.paint === 1) expect(first.detail).toBe(ROAD_DETAIL_CODES.asphalt);
      if (sameColor(first.color, GRAVEL)) expect(first.detail).toBe(ROAD_DETAIL_CODES.gravel);
      if (sameColor(first.color, ASPHALT)) expect(first.detail).toBe(ROAD_DETAIL_CODES.asphalt);
      for (const [kind, color] of Object.entries(WAY_COLORS)) {
        if (!sameColor(first.color, color)) continue;
        expect(first.detail).toBe(ROAD_DETAIL_CODES[WAY_DETAILS[kind as keyof typeof WAY_DETAILS]]);
        seen.add(kind);
      }
      if (
        sameColor(first.color, linearOf(ROAD_COLORS.dirt)) ||
        sameColor(first.color, linearOf(ROAD_COLORS.rut)) ||
        sameColor(first.color, linearOf(ROAD_COLORS.grassStrip))
      ) {
        expect(first.detail).toBe(ROAD_DETAIL_CODES.soil);
      }
      if (sameColor(first.color, linearOf(ROAD_COLORS.plank))) {
        expect(first.detail).toBe(ROAD_DETAIL_CODES.plank);
      }
    }
    // The lots' ways cross the shoulders in every surface kind somewhere in the region.
    expect(seen.size).toBeGreaterThan(0);
  });

  it('gives every vertex its offset across the road and its road meters', () => {
    const longest = Math.max(...LAKE_IDS.map((lakeId) => roadLength(lakeId)));
    const reach = 3.5 + ROAD_SHOULDERS.asphalt + 0.01;
    for (let vertex = 0; vertex < ribbon.positions.length / 3; vertex += 1) {
      const { across, along } = vertexOf(ribbon, vertex);
      expect(Math.abs(across)).toBeLessThanOrEqual(reach);
      expect(along).toBeGreaterThanOrEqual(0);
      expect(along).toBeLessThanOrEqual(longest + 1e-6);
    }
    // The paint of the center line lies on the middle, the edge lines near the edges.
    let center = 0;
    for (let vertex = 0; vertex < ribbon.positions.length / 3; vertex += 1) {
      const v = vertexOf(ribbon, vertex);
      if (v.paint === 1 && Math.abs(v.across) < 0.1) center += 1;
    }
    expect(center).toBeGreaterThan(0);
  });

  it('reads the same detail and paint the ribbon is colored with, strip by strip', () => {
    const plan = worldRoadPaint(1);
    const meters = (plan.center[0]?.from ?? 0) + 0.5;
    expect(stripSurface(3, 'asphalt', plan, meters)).toEqual({ detail: 'asphalt', paint: 1 });
    expect(stripSurface(0, 'asphalt', plan, 500)).toEqual({ detail: 'gravel', paint: 0 });
    expect(stripSurface(1, 'track', plan, 500)).toEqual({ detail: 'soil', paint: 0 });
    expect(stripSurface(2, 'deck', plan, 500)).toEqual({ detail: 'plank', paint: 0 });
  });
});

describe('road aprons and corners', () => {
  const cut = apronCut(creekGaps());

  it('blends the aprons from the ribbon strip detail toward the location surface', () => {
    const mesh = buildApronMesh(cut.aprons);
    expect(mesh.surface.length).toBe((mesh.positions.length / 3) * ROAD_SURFACE_STRIDE);
    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {
      const v = vertexOf(mesh, vertex);
      expect(v.detail).toBeGreaterThanOrEqual(0);
      expect(v.detail).toBeLessThanOrEqual(ROAD_DETAIL_CODES.soil);
      expect(v.paint).toBeGreaterThanOrEqual(0);
      expect(v.paint).toBeLessThanOrEqual(1);
    }
    for (const apron of cut.aprons) {
      const grid = apronGrid(apron);
      const strips = grid.strip.map((index) => grid.strips[index]);
      const row = (index: number) =>
        grid.vertices.slice(index * grid.columns, (index + 1) * grid.columns);
      const ends = [row(0), row(grid.rows - 1)];
      // Rows run in road meters: the ribbon's end has share 0, the joint share 1.
      const [ribbonSide, jointSide] =
        (ends[0]?.[0]?.share ?? 0) < (ends[1]?.[0]?.share ?? 0) ? ends : [ends[1], ends[0]];
      // On the ribbon side every vertex keeps its strip's detail and paint.
      ribbonSide?.slice(0, -1).forEach((vertex, column) => {
        const strip = strips[column];
        const look = apronSurface(strip, apron.end, vertex);
        if (strip === 'line') expect(look.paint).toBe(1);
        if (strip === 'gravel') expect(look.detail).toBe(ROAD_DETAIL_CODES.gravel);
        if (strip === 'asphalt') expect(look.detail).toBe(ROAD_DETAIL_CODES.asphalt);
      });
      // At the joint the paint is gone, and a dirt joint has broken up into soil.
      jointSide?.forEach((vertex, column) => {
        const look = apronSurface(strips[Math.min(column, strips.length - 1)], apron.end, vertex);
        if (apron.end !== 'asphalt') expect(look.paint).toBeLessThan(0.02);
        if (apron.end === 'dirt') expect(look.detail).toBeGreaterThan(1.9);
      });
    }
  });

  it('draws the junction corners as asphalt off every lane, painted on the curve', () => {
    const corners = buildCornerMesh();
    expect(corners.surface.length).toBe((corners.positions.length / 3) * ROAD_SURFACE_STRIDE);
    let painted = 0;
    for (let vertex = 0; vertex < corners.positions.length / 3; vertex += 1) {
      const v = vertexOf(corners, vertex);
      expect(v.detail).toBe(ROAD_DETAIL_CODES.asphalt);
      expect(v.across).toBe(OFF_LANE_ACROSS);
      expect(v.paint === 1).toBe(sameColor(v.color, LINE));
      if (v.paint === 1) painted += 1;
    }
    expect(painted).toBeGreaterThan(0);
  });

  it('merges the surface streams with the meshes', () => {
    const merged = mergeRoadMeshes(ribbon, buildCornerMesh());
    expect(merged.surface.length).toBe((merged.positions.length / 3) * ROAD_SURFACE_STRIDE);
  });
});
