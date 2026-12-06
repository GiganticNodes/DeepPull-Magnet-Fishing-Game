import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import {
  LOCATION_SLUGS,
  locationAvailable,
  locationPath,
  type LocationSlug,
} from '../../assets/manifest.ts';
import {
  frameOf,
  insideOutline,
  locationDisc,
  parseLocation,
  worldToFrame,
  type FramePoint,
  type LocationFrame,
} from '../locations/location-data.ts';
import { bridgeOf, pointAlong } from '../world-layout.ts';
import { apronCut, buildApronMesh } from './road-apron.ts';
import { buildRoadMesh, type RoadMesh } from './road-mesh.ts';
import { creekGaps } from './road-surface.ts';

/**
 * The world's roads end on land (bug 59: at Quarry Lake a brown surface seemed to run from the
 * road down into the lake). Every vertex and every triangle center of the road ribbons and of the
 * aprons that end them lies outside the water of every fishing location, and at least
 * `CLEARANCE_METERS` from its waterline, whether the Bridge Creek location is in the scene or not.
 * Only the bridge deck crosses water, and only while the region draws the bridge itself.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** Road and apron surfaces keep this far from any location's waterline, in meters. */
const CLEARANCE_METERS = 2;

interface Water {
  readonly slug: LocationSlug;
  readonly frame: LocationFrame;
  readonly outline: readonly FramePoint[];
  readonly disc: { readonly x: number; readonly z: number; readonly radius: number };
}

const WATERS: readonly Water[] = LOCATION_SLUGS.filter(locationAvailable).map((slug) => {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  const data = parseLocation(raw, slug);
  const frame = frameOf(data);
  return { slug, frame, outline: data.water.outline, disc: locationDisc(frame) };
});

/** Distance from a frame point to an outline's edges, in meters. */
function outlineDistance(outline: readonly FramePoint[], across: number, toward: number): number {
  let best = Infinity;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const [ai, ti] = outline[i] ?? [0, 0];
    const [aj, tj] = outline[j] ?? [0, 0];
    const da = aj - ai;
    const dt = tj - ti;
    const length = da * da + dt * dt;
    const share =
      length > 0 ? Math.min(1, Math.max(0, ((across - ai) * da + (toward - ti) * dt) / length)) : 0;
    best = Math.min(best, Math.hypot(across - (ai + da * share), toward - (ti + dt * share)));
  }
  return best;
}

interface Offender {
  readonly slug: LocationSlug;
  readonly x: number;
  readonly z: number;
  readonly inside: boolean;
  readonly distance: number;
}

/** Points of a mesh: its vertices and the centers of its triangles. */
function samplePoints(mesh: RoadMesh): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  const p = mesh.positions;
  for (let at = 0; at + 8 < p.length; at += 9) {
    const ax = p[at] ?? 0;
    const az = p[at + 2] ?? 0;
    const bx = p[at + 3] ?? 0;
    const bz = p[at + 5] ?? 0;
    const cx = p[at + 6] ?? 0;
    const cz = p[at + 8] ?? 0;
    points.push({ x: ax, z: az }, { x: bx, z: bz }, { x: cx, z: cz });
    points.push({ x: (ax + bx + cx) / 3, z: (az + bz + cz) / 3 });
  }
  return points;
}

/** The points that lie in a location's water or within the clearance of its waterline. */
function offenders(
  points: readonly { x: number; z: number }[],
  waters: readonly Water[],
  exempt: (x: number, z: number) => boolean = () => false,
): Offender[] {
  const found: Offender[] = [];
  for (const { x, z } of points) {
    for (const water of waters) {
      if (Math.hypot(x - water.disc.x, z - water.disc.z) > water.disc.radius) continue;
      const { across, toward } = worldToFrame(water.frame, x, z);
      const inside = insideOutline(water.outline, across, toward);
      const distance = outlineDistance(water.outline, across, toward);
      if ((inside || distance < CLEARANCE_METERS) && !exempt(x, z)) {
        found.push({ slug: water.slug, x, z, inside, distance });
      }
    }
  }
  return found;
}

/** The nearest any point comes to each location's waterline (outside its water). */
function nearestPerLocation(points: readonly { x: number; z: number }[]): Record<string, number> {
  const nearest: Record<string, number> = {};
  for (const water of WATERS) {
    let best = Infinity;
    for (const { x, z } of points) {
      if (Math.hypot(x - water.disc.x, z - water.disc.z) > water.disc.radius) continue;
      const { across, toward } = worldToFrame(water.frame, x, z);
      best = Math.min(best, outlineDistance(water.outline, across, toward));
    }
    nearest[water.slug] = best;
  }
  return nearest;
}

/** True on the stretch of a road that is the bridge span: the deck crosses the creek. */
function onBridgeDeck(x: number, z: number): boolean {
  return LAKE_IDS.some((lakeId) => {
    const span = bridgeOf(lakeId);
    if (span === undefined) return false;
    for (let meters = span.start; meters <= span.end; meters += 0.5) {
      const at = pointAlong(lakeId, meters);
      if (Math.hypot(x - at.x, z - at.z) < 6) return true;
    }
    return false;
  });
}

describe('roads end on land', () => {
  it('reads the water of every shipped location', () => {
    expect(WATERS.map((water) => water.slug).sort()).toEqual(
      LOCATION_SLUGS.filter(locationAvailable).slice().sort(),
    );
    for (const water of WATERS) expect(water.outline.length).toBeGreaterThan(8);
  });

  it('keeps the ribbons and aprons out of the water while Bridge Creek is in the scene', () => {
    const cut = apronCut(creekGaps());
    const ribbon = samplePoints(buildRoadMesh(LAKE_IDS, cut.gaps));
    const aprons = samplePoints(buildApronMesh(cut.aprons));
    expect(ribbon.length).toBeGreaterThan(1000);
    expect(aprons.length).toBeGreaterThan(1000);
    expect(offenders(ribbon, WATERS)).toEqual([]);
    expect(offenders(aprons, WATERS)).toEqual([]);
  });

  it('keeps them out of the water while Bridge Creek is away, but for the bridge deck', () => {
    const cut = apronCut([]);
    const points = [
      ...samplePoints(buildRoadMesh(LAKE_IDS, cut.gaps)),
      ...samplePoints(buildApronMesh(cut.aprons)),
    ];
    const lakes = WATERS.filter((water) => water.slug !== 'bridge-creek');
    expect(offenders(points, lakes)).toEqual([]);
    expect(offenders(points, WATERS, onBridgeDeck)).toEqual([]);
  });

  it('ends every lake road on the dry ground of its landing, short of the shore', () => {
    const cut = apronCut(creekGaps());
    const nearest = nearestPerLocation(samplePoints(buildApronMesh(cut.aprons)));
    for (const slug of ['village-pond', 'forest-lake', 'city-river', 'quarry-lake'] as const) {
      if (!locationAvailable(slug)) continue;
      // The landing lies 14 m before the near shore of the fishing grid (LANDING_TO_SHORE_METERS).
      expect(nearest[slug]).toBeGreaterThan(CLEARANCE_METERS);
    }
  });
});
