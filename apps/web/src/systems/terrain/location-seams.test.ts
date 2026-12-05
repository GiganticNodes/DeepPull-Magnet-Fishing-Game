import { LOCATION_SLUGS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { SKIRT_OPTIONS, buildGroundSkirt, type SkirtSource } from '../locations/ground-skirt.ts';
import { frameOfSlug, frameToWorld, locationDisc } from '../locations/location-data.ts';
import { terrainArcHeight } from '../locations/skirt-height.ts';
import { LAKE_AREA_RADIUS_METERS, locationGroundDiscs, nearChannel } from '../world-layout.ts';
import { CHUNK_METERS } from './chunks.ts';
import { drawnGroundHeight } from './drawn-ground.ts';
import { groundHeight } from './ground.ts';
import { buildChunkHeights, surfaceHeight } from './terrain-chunk.ts';

/**
 * The seam between the region terrain and a location's own ground (ADR 0008). Once a location
 * is mounted, the terrain does not draw inside its disc, and the location's ground (with its
 * skirt) meets the circle at height 0. Were the region ground higher than that on the circle,
 * the terrain would end there in a cut edge over the location's ground, and the sky would show
 * through the gap under it: the "see-through hills" around Bridge Creek, whose disc the terrain
 * used to roll over in hills of up to 15 m.
 */

/** How far the region ground may stand over the location's rim: well under the skirt's drop. */
const SEAM_TOLERANCE_METERS = 0.01;

/** Points around a circle, one per degree. */
function circle(x: number, z: number, radius: number): { x: number; z: number }[] {
  return Array.from({ length: 360 }, (_, degree) => {
    const angle = (degree * Math.PI) / 180;
    return { x: x + radius * Math.cos(angle), z: z + radius * Math.sin(angle) };
  });
}

describe('location ground seams', () => {
  it('flattens the region ground over the disc of every location, Bridge Creek included', () => {
    const discs = locationGroundDiscs();
    for (const slug of LOCATION_SLUGS) {
      const hole = locationDisc(frameOfSlug(slug));
      const disc = discs.find(
        (candidate) => Math.hypot(candidate.x - hole.x, candidate.z - hole.z) < 1e-6,
      );
      expect(disc, slug).toBeDefined();
      expect(disc?.radius, slug).toBeGreaterThanOrEqual(hole.radius);
    }
  });

  it('keeps the region ground level with the location rim on and just past the hole', () => {
    for (const slug of LOCATION_SLUGS) {
      const { x, z, radius } = locationDisc(frameOfSlug(slug));
      expect(radius).toBe(LAKE_AREA_RADIUS_METERS);
      // On the circle, and over the skirt that runs on past it under the terrain.
      for (const reach of [radius - 1, radius, radius + SKIRT_OPTIONS.outset]) {
        for (const point of circle(x, z, reach)) {
          // A channel crossing the circle has its own ground and its own hole.
          if (nearChannel(point.x, point.z, 0)) continue;
          const height = groundHeight(point.x, point.z);
          expect(
            Math.abs(height),
            `${slug} at ${point.x.toFixed(1)}, ${point.z.toFixed(1)}`,
          ).toBeLessThanOrEqual(SEAM_TOLERANCE_METERS);
        }
      }
    }
  });
});

/**
 * A location ground in its own plane like Bridge Creek's: a fan to a rim of 1.5 m edges on the
 * circle, the rim a little under the region ground (Bridge Creek's sinks to -0.18 m).
 */
function sunkenGround(height: number): SkirtSource {
  const corners = Math.ceil((2 * Math.PI * SKIRT_OPTIONS.radius) / 1.5);
  const position = [0, height, 0];
  const index: number[] = [];
  for (let corner = 0; corner < corners; corner += 1) {
    const angle = (corner / corners) * 2 * Math.PI;
    position.push(
      Math.cos(angle) * SKIRT_OPTIONS.radius,
      height,
      Math.sin(angle) * SKIRT_OPTIONS.radius,
    );
    index.push(0, 1 + ((corner + 1) % corners), 1 + corner);
  }
  return { position, index, attributes: [] };
}

describe('the edge between a location skirt and the region terrain', () => {
  it('reads the terrain as its mesh draws it', () => {
    for (const [column, row] of [
      [0, -3],
      [-1, 8],
      [7, -8],
    ] as const) {
      const heights = buildChunkHeights(column, row);
      for (let sample = 0; sample < 200; sample += 1) {
        const localX = ((sample * 37) % 128) + 0.31;
        const localZ = ((sample * 53) % 128) + 0.67;
        expect(
          drawnGroundHeight(column * CHUNK_METERS + localX, row * CHUNK_METERS + localZ),
        ).toBeCloseTo(surfaceHeight(heights, localX, localZ), 4);
      }
    }
  });

  it('meets the drawn terrain on the circle with no step for the sky to show through', () => {
    for (const slug of LOCATION_SLUGS) {
      const frame = frameOfSlug(slug);
      const skirt = buildGroundSkirt(sunkenGround(-0.18), SKIRT_OPTIONS, terrainArcHeight(frame));
      if (skirt === undefined) throw new Error(`${slug}: the ground has a rim.`);
      const { position } = skirt;
      const far = SKIRT_OPTIONS.radius + SKIRT_OPTIONS.outset;
      let checked = 0;
      for (let vertex = 0; vertex < position.length / 3; vertex += 1) {
        const x = position[vertex * 3] ?? 0;
        const y = position[vertex * 3 + 1] ?? 0;
        const z = position[vertex * 3 + 2] ?? 0;
        // The outer ring, past the circle: it sinks from the arc on the circle, `drop` above it.
        if (Math.hypot(x, z) <= SKIRT_OPTIONS.radius + 1e-3) continue;
        const scale = SKIRT_OPTIONS.radius / far;
        // The ground plane turns with the frame: its (x, z) is the frame point (-x, z).
        const edge = frameToWorld(frame, -x * scale, z * scale);
        const where = `${slug} at ${edge.x.toFixed(1)}, ${edge.z.toFixed(1)}`;
        // A channel draws its own ground in a hole of its own; the skirt keeps the rim there.
        if (nearChannel(edge.x, edge.z, 0)) continue;
        checked += 1;
        // On the circle the skirt stands at the drawn terrain's edge, with no step under it.
        const arc = y + SKIRT_OPTIONS.drop;
        expect(Math.abs(arc - drawnGroundHeight(edge.x, edge.z)), where).toBeLessThan(1e-4);
        // Past it the skirt stays under the terrain that covers it.
        const past = frameToWorld(frame, -x, z);
        expect(y, where).toBeLessThan(drawnGroundHeight(past.x, past.z) - SKIRT_OPTIONS.drop / 2);
      }
      expect(checked, slug).toBeGreaterThan(0);
    }
  });
});
