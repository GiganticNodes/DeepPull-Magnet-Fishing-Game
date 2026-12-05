import { describe, expect, it } from 'vitest';

import { buildFenceGeometry } from '../../scenes/world/prop-geometries.ts';
import {
  BENCH_POSES,
  FUEL_PUMP_POSES,
  TOWN_BUILDINGS,
  footprintCorners,
  localToWorld,
} from '../../scenes/town/town-layout.ts';
import { placeSolid, type WorldSolid } from '../collision/solid-placement.ts';
import { ROAD_FURNITURE_SOLIDS, solidOf } from '../collision/solid-rules.ts';
import { CHUNK_RANGE } from '../terrain/chunks.ts';
import {
  FENCE_PANEL_METERS,
  fenceLinePanels,
  lampPosts,
  roadSigns,
  type FencePose,
} from '../terrain/furniture.ts';
import { groundHeight } from '../terrain/ground.ts';
import { BODY_RADIUS, SCATTER_KINDS, SCATTER_STRIDE, scatterChunk } from '../terrain/scatter.ts';
import { forwardOf, roadEdgeDistance, type Place } from '../world-layout.ts';
import { ACCESS_GAP_METERS, distanceToOutline, type AccessZone } from './access.ts';
import { dressingAccessZones, worldDressing } from './dressing.ts';
import { outlineGap, type GroundSpot } from './footing.ts';
import {
  FENCE_OPENING_CLEARANCE_METERS,
  MIN_FENCE_RUN_METERS,
  fenceRuns,
  roadFencePanels,
} from './road-fences.ts';
import { roadsideLots, roadsidePieces, townLampPieces } from './roadside-lots.ts';
import { accessZonesNear, worldAccessZones } from './world-access.ts';

/**
 * The access audit (developer's report: "the road is blocked by fences"): a long rail fence ran
 * along the road straight across the driveways and footpaths of the roadside lots, because the
 * fences were laid before the lots and knew nothing of their ways in. Every blocking piece of the
 * generated world (road fences and their colliders, lamps, signs, Town's furniture and
 * buildings, the lots' houses, cars, fences, hedges, and props, the dressing, the scattered trees,
 * bushes, and rocks) must now keep `ACCESS_GAP_METERS` from every way in (`access.ts`): each
 * driveway with its parked car's way out, each footpath to a door, each forecourt and farmyard,
 * Town's paths and parking, and the junction mouths.
 */

interface Blocker {
  readonly name: string;
  readonly outline: readonly GroundSpot[];
}

/** A regular polygon around a point. */
function disc(x: number, z: number, radius: number, sides = 12): GroundSpot[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = (index / sides) * Math.PI * 2;
    return { x: x + Math.cos(angle) * radius, z: z + Math.sin(angle) * radius };
  });
}

/** A fence panel on the ground: from its first post to its last, as thick as the posts. */
function panelOutline(panel: FencePose, thickness = 0.14): GroundSpot[] {
  const forward = forwardOf(panel.heading);
  const across = { x: forward.z, z: -forward.x };
  const end = { x: panel.x + forward.x * panel.length, z: panel.z + forward.z * panel.length };
  const half = thickness / 2;
  return [
    { x: panel.x + across.x * half, z: panel.z + across.z * half },
    { x: end.x + across.x * half, z: end.z + across.z * half },
    { x: end.x - across.x * half, z: end.z - across.z * half },
    { x: panel.x - across.x * half, z: panel.z - across.z * half },
  ];
}

/** The ground a collider takes. */
function solidFootprint(solid: WorldSolid): GroundSpot[] {
  switch (solid.kind) {
    case 'cylinder':
    case 'capsule':
      return disc(solid.x, solid.z, solid.radius);
    case 'cuboid': {
      const cos = Math.cos(solid.yaw);
      const sin = Math.sin(solid.yaw);
      return [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([sx = 0, sz = 0]) => {
        const x = sx * solid.halfX;
        const z = sz * solid.halfZ;
        return { x: solid.x + cos * x + sin * z, z: solid.z - sin * x + cos * z };
      });
    }
    case 'hull': {
      const points: GroundSpot[] = [];
      for (let at = 0; at + 2 < solid.points.length; at += 3) {
        points.push({ x: solid.points[at] ?? 0, z: solid.points[at + 2] ?? 0 });
      }
      return points;
    }
  }
}

const FENCE_SHAPE = solidOf(ROAD_FURNITURE_SOLIDS.fence, {
  positions: buildFenceGeometry().positions,
});

/** The collider `RoadSolids` gives a fence panel. */
function fenceCollider(panel: FencePose): GroundSpot[] {
  if (FENCE_SHAPE === undefined) throw new Error('The fence measures no shape.');
  const solid = placeSolid(FENCE_SHAPE, {
    ...panel,
    yaw: panel.heading,
    scale: 1,
    stretch: panel.length / FENCE_PANEL_METERS,
  });
  if (solid === undefined) throw new Error('A fence panel has no collider.');
  return solidFootprint(solid);
}

function fenceBlockers(panels: readonly FencePose[]): Blocker[] {
  return panels.flatMap((panel, index) => [
    { name: `road fence ${index}`, outline: panelOutline(panel) },
    { name: `road fence collider ${index}`, outline: fenceCollider(panel) },
  ]);
}

/** Flat things a wheel or a foot crosses: never in the way. */
const FLAT_MODELS: ReadonlySet<string> = new Set(['mud-patch']);

function worldBlockers(): Blocker[] {
  const blockers: Blocker[] = [
    ...fenceBlockers(roadFencePanels()),
    ...lampPosts().map((lamp, index) => ({
      name: `road lamp ${index}`,
      outline: disc(lamp.x, lamp.z, 0.2),
    })),
    ...roadSigns().map((sign) => ({
      name: `road sign ${sign.kind}`,
      outline: disc(sign.pose.x, sign.pose.z, 0.15),
    })),
    ...townLampPieces().map((piece, index) => ({
      name: `Town lamp ${index}`,
      outline: piece.outline,
    })),
    ...BENCH_POSES.map((pose, index) => ({
      name: `Town bench ${index}`,
      outline: [
        localToWorld(pose, -0.9, -0.3),
        localToWorld(pose, 0.9, -0.3),
        localToWorld(pose, 0.9, 0.3),
        localToWorld(pose, -0.9, 0.3),
      ],
    })),
    ...FUEL_PUMP_POSES.map((pose, index) => ({
      name: `Town fuel pump ${index}`,
      outline: disc(pose.x, pose.z, 0.6),
    })),
    ...TOWN_BUILDINGS.map((building) => ({
      name: `Town building ${building.id}`,
      outline: footprintCorners(building),
    })),
    ...roadsidePieces()
      .filter((piece) => !FLAT_MODELS.has(piece.model))
      .map((piece) => ({
        name: `lot ${piece.model} at ${piece.x.toFixed(1)}, ${piece.z.toFixed(1)}`,
        outline: piece.outline,
      })),
    ...worldDressing()
      .filter((piece) => !FLAT_MODELS.has(piece.model))
      .map((piece) => ({
        name: `${piece.zone} ${piece.model} at ${piece.x.toFixed(1)}, ${piece.z.toFixed(1)}`,
        outline: piece.outline,
      })),
  ];
  for (let column = CHUNK_RANGE.minColumn; column <= CHUNK_RANGE.maxColumn; column += 1) {
    for (let row = CHUNK_RANGE.minRow; row <= CHUNK_RANGE.maxRow; row += 1) {
      const props = scatterChunk(column, row, groundHeight);
      for (const kind of SCATTER_KINDS) {
        const placed = props[kind];
        for (let offset = 0; offset < placed.length; offset += SCATTER_STRIDE) {
          const x = placed[offset] ?? 0;
          const z = placed[offset + 2] ?? 0;
          // Every way in reaches a road: far from them, nothing to meet.
          if (roadEdgeDistance(x, z) > 40) continue;
          const radius = BODY_RADIUS[kind] * (placed[offset + 4] ?? 1);
          blockers.push({
            name: `scatter ${kind} at ${x.toFixed(1)}, ${z.toFixed(1)}`,
            outline: disc(x, z, radius),
          });
        }
      }
    }
  }
  return blockers;
}

function middleOf(outline: readonly GroundSpot[]): Place {
  const sum = outline.reduce((total, point) => ({ x: total.x + point.x, z: total.z + point.z }), {
    x: 0,
    z: 0,
  });
  return { x: sum.x / outline.length, z: sum.z / outline.length };
}

/** Each blocker that comes nearer than the gap to a way in that is not its own destination. */
function offences(blockers: readonly Blocker[], gap = ACCESS_GAP_METERS): string[] {
  const found: string[] = [];
  for (const blocker of blockers) {
    const middle = middleOf(blocker.outline);
    const reach = Math.max(
      ...blocker.outline.map((point) => Math.hypot(point.x - middle.x, point.z - middle.z)),
    );
    const zones = [
      ...accessZonesNear(middle.x, middle.z, reach + gap + 1),
      ...dressingAccessZones(),
    ];
    for (const zone of zones) {
      if (zone.serves.includes(blocker.outline)) continue;
      const apart = outlineGap(blocker.outline, zone.outline);
      if (apart < gap - 1e-6) {
        found.push(`${blocker.name} is ${apart.toFixed(2)} m from ${zone.kind} ${zone.id}`);
      }
    }
  }
  return found;
}

/** The ways in a set of fence panels crosses. */
function crossed(panels: readonly FencePose[]): Set<AccessZone> {
  const zones = new Set<AccessZone>();
  for (const panel of panels) {
    const outline = panelOutline(panel);
    const middle = middleOf(outline);
    for (const zone of accessZonesNear(middle.x, middle.z, panel.length)) {
      if (outlineGap(outline, zone.outline) <= 0) zones.add(zone);
    }
  }
  return zones;
}

describe('the ways in', () => {
  const zones = worldAccessZones();

  it('cover every lot paving, Town, and the junction mouths', () => {
    const pavings = roadsideLots().reduce((sum, lot) => sum + lot.paving.length, 0);
    expect(
      zones.filter(
        (zone) => zone.kind !== 'townPath' && zone.kind !== 'parking' && zone.kind !== 'junction',
      ),
    ).toHaveLength(pavings);
    expect(zones.some((zone) => zone.kind === 'junction')).toBe(true);
    expect(zones.filter((zone) => zone.kind === 'townPath')).toHaveLength(3);
    expect(zones.some((zone) => zone.kind === 'parking')).toBe(true);
    // The dressing's car park keeps its way out to its street.
    expect(dressingAccessZones().map((zone) => zone.id)).toEqual(['car-park']);
  });

  it("give the dressing's car park a way out straight onto its street", () => {
    const cars = worldDressing().filter((piece) => piece.model.startsWith('ambient-car'));
    expect(cars.length).toBe(3);
    const [way] = dressingAccessZones();
    if (way === undefined) throw new Error('No way out.');
    expect(
      Math.min(...way.outline.map((point) => roadEdgeDistance(point.x, point.z))),
    ).toBeLessThanOrEqual(0);
    for (const car of cars) {
      // Its nose looks at the road across the way out.
      const ahead = forwardOf(car.heading);
      let reached = false;
      for (let meters = 0; meters < 8 && !reached; meters += 0.25) {
        reached = roadEdgeDistance(car.x + ahead.x * meters, car.z + ahead.z * meters) <= 0;
      }
      expect(reached, car.model).toBe(true);
    }
  });

  it('measure distances to a zone as zero inside and the gap outside', () => {
    const square = [
      { x: 0, z: 0 },
      { x: 2, z: 0 },
      { x: 2, z: 2 },
      { x: 0, z: 2 },
    ];
    expect(distanceToOutline(square, 1, 1)).toBe(0);
    expect(distanceToOutline(square, 3, 1)).toBeCloseTo(1);
    expect(distanceToOutline(square, 3, 3)).toBeCloseTo(Math.SQRT2);
  });
});

describe('the fences along the roads', () => {
  it('ran across driveways and footpaths before they opened at them (the old placement)', () => {
    // The fence line as it used to stand: whole panels, blind to the lots.
    const blocked = crossed(fenceLinePanels());
    const kinds = new Set([...blocked].map((zone) => zone.kind));
    expect(blocked.size).toBeGreaterThan(20);
    expect(kinds.has('path')).toBe(true);
    expect(kinds.has('driveway')).toBe(true);
  });

  it('open at every driveway, footpath, forecourt, and farmyard, colliders included', () => {
    const panels = roadFencePanels();
    expect(crossed(panels).size).toBe(0);
    expect(offences(fenceBlockers(panels))).toEqual([]);
  });

  it('end in a post either side of an opening, a step clear of the way in', () => {
    // Every panel has a post at both ends (`buildFenceGeometry`), and every end stands clear.
    for (const [index, panel] of roadFencePanels().entries()) {
      const forward = forwardOf(panel.heading);
      for (const share of [0, 1]) {
        const x = panel.x + forward.x * panel.length * share;
        const z = panel.z + forward.z * panel.length * share;
        for (const zone of accessZonesNear(x, z, 3)) {
          expect(
            distanceToOutline(zone.outline, x, z),
            `post ${share} of panel ${index} by ${zone.id}`,
          ).toBeGreaterThanOrEqual(FENCE_OPENING_CLEARANCE_METERS - 0.12);
        }
      }
      // No half rail: each panel is close to a whole one, stretched at most a third.
      expect(panel.length, `panel ${index}`).toBeGreaterThan(MIN_FENCE_RUN_METERS - 0.2);
      expect(panel.length, `panel ${index}`).toBeLessThan(FENCE_PANEL_METERS * 1.5);
    }
  });

  it('keep the fence everywhere else: the openings are only as wide as the ways in', () => {
    const line = fenceLinePanels().reduce((sum, panel) => sum + panel.length, 0);
    const kept = roadFencePanels().reduce((sum, panel) => sum + panel.length, 0);
    expect(kept / line).toBeGreaterThan(0.85);
    expect(kept / line).toBeLessThan(1.01);
  });

  it('split a stretch into runs between the openings', () => {
    const open = (meters: number) => (meters > 4 && meters < 7) || meters > 19.95;
    expect(fenceRuns(0, 30, open)).toEqual([
      { from: 0, to: expect.closeTo(4, 5) as number },
      { from: expect.closeTo(7, 5) as number, to: expect.closeTo(19.9, 5) as number },
    ]);
    // A run shorter than the shortest panel is left out.
    expect(fenceRuns(0, 10, (meters) => meters < 4 || meters > 5)).toEqual([]);
  });
});

describe('nothing in the world blocks a way in', { timeout: 120_000 }, () => {
  it('keeps every lamp, sign, building, lot piece, dressing piece, and scattered prop out', () => {
    const blockers = worldBlockers();
    expect(blockers.length).toBeGreaterThan(2000);
    expect(offences(blockers)).toEqual([]);
  });

  it('catches a piece standing in a driveway, a path, or a junction mouth (the audit works)', () => {
    const probes = worldAccessZones()
      .filter((zone) => ['driveway', 'path', 'junction'].includes(zone.kind))
      .slice(0, 30)
      .map((zone) => {
        const middle = middleOf(zone.outline);
        return { name: `probe in ${zone.id}`, outline: disc(middle.x, middle.z, 0.3) };
      });
    expect(probes.length).toBe(30);
    expect(new Set(offences(probes).map((text) => text.split(' is ')[0])).size).toBe(30);
  });
});
