import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { glbGeometry } from '../../assets/glb-geometry.ts';
import {
  LOCATION_SLUGS,
  locationAvailable,
  locationPath,
  type LocationSlug,
} from '../../assets/manifest.ts';
import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import { poseMatrix } from '../../scenes/lake/level-instances.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { noteTerrainCollider, walkFilter } from '../collision/terrain-colliders.ts';
import {
  frameOf,
  frameToWorld,
  locationDisc,
  parseLocation,
  type LocationData,
} from '../locations/location-data.ts';
import { channelGround, waterSurfaceAt } from '../locations/water-surface.ts';
import { CHUNK_CELLS, CHUNK_METERS } from '../terrain/chunks.ts';
import { buildChunkHeights } from '../terrain/terrain-chunk.ts';
import { channelCorridors, terrainHeight } from '../world-layout.ts';
import { LOCATION_SEAM_METERS } from './walk-bounds.ts';
import { groundUnder } from './walk-ground.ts';
import { walkGroundAt, walkLocationAt } from './walk-location.ts';
import { createWaterProbe } from '../../entities/player/water-probe.ts';
import {
  DEEP_FROM,
  SWIM_BED_CLEARANCE,
  SWIM_ENTER_DEPTH,
  SWIM_LEAVE_DEPTH,
  SWIM_WATERLINE_METERS,
  WADE_FROM,
  floatHeight,
  nextWaterMode,
  swimFigureDrop,
  type WaterMode,
} from './water-state.ts';

/**
 * The ground the walk stands on over the water of every location, measured on the shipped
 * ground models and the region's terrain heightfield as the game builds them: the feet go down
 * to the real bed, and no stand in surface of the region holds a player up over water too deep
 * to wade. At City River the heightfield under the river (flat at 0 past the placeholder lake's
 * square, the square's bank and shallow bed inside it) held a player who had not traveled there
 * on the water, and held a swimmer's body up on the surface.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
/** The grid the water is sampled on, in meters. */
const SAMPLE_METERS = 2.5;
/** The walk's ground may differ from the bed by this much: the collider's level of detail. */
const BED_TOLERANCE = 0.03;

function layout(slug: LocationSlug): LocationData {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  return parseLocation(raw, slug);
}

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly location: MountedLocation;
}

/** The location's ground collider and the terrain chunks under its disc, as the game makes them. */
async function scene(slug: LocationSlug): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const data = layout(slug);
  const frame = frameOf(data);
  const geometry = await glbGeometry(
    readFileSync(path.join(PUBLIC, data.groundModel.replace(/^\//, ''))),
  );
  const matrix = poseMatrix(frame.origin.x, 0, frame.origin.z, frame.heading, 1);
  const elements = matrix.data;
  const vertices = new Float32Array(geometry.positions.length);
  for (let at = 0; at + 2 < geometry.positions.length; at += 3) {
    const x = geometry.positions[at] ?? 0;
    const y = geometry.positions[at + 1] ?? 0;
    const z = geometry.positions[at + 2] ?? 0;
    for (let axis = 0; axis < 3; axis += 1) {
      vertices[at + axis] =
        (elements[axis] ?? 0) * x +
        (elements[4 + axis] ?? 0) * y +
        (elements[8 + axis] ?? 0) * z +
        (elements[12 + axis] ?? 0);
    }
  }
  const indices = Uint32Array.from(
    geometry.indices ?? Array.from({ length: vertices.length / 3 }, (_, index) => index),
  );
  const ground = world.createCollider(R.ColliderDesc.trimesh(vertices, indices));
  const disc = locationDisc(frame);
  const half = CHUNK_METERS / 2;
  for (
    let column = Math.floor((disc.x - disc.radius) / CHUNK_METERS);
    column <= Math.floor((disc.x + disc.radius) / CHUNK_METERS);
    column += 1
  ) {
    for (
      let row = Math.floor((disc.z - disc.radius) / CHUNK_METERS);
      row <= Math.floor((disc.z + disc.radius) / CHUNK_METERS);
      row += 1
    ) {
      const terrain = world.createCollider(
        R.ColliderDesc.heightfield(CHUNK_CELLS, CHUNK_CELLS, buildChunkHeights(column, row), {
          x: CHUNK_METERS,
          y: 1,
          z: CHUNK_METERS,
        }).setTranslation(column * CHUNK_METERS + half, 0, row * CHUNK_METERS + half),
      );
      noteTerrainCollider(world, terrain);
    }
  }
  world.step();
  const location: MountedLocation = {
    data,
    frame,
    stance: undefined,
    approach: undefined,
    colliders: new Set([ground.handle]),
  };
  return { R, world, location };
}

/** A point over the location's water, its bed, and the ground the walk stands on there. */
interface WaterSample {
  readonly x: number;
  readonly z: number;
  readonly level: number;
  readonly bed: number;
  readonly stand: number;
}

/** Every grid point over the location's water deeper than a shore's wet margin. */
function sampleWater({ R, world, location }: Scene, slug: LocationSlug): WaterSample[] {
  const loaded = { [slug]: location };
  const filter = walkFilter(world);
  const onGround = (collider: { handle: number }) => location.colliders.has(collider.handle);
  const samples: WaterSample[] = [];
  const reach = locationDisc(location.frame).radius;
  for (let across = -reach; across <= reach; across += SAMPLE_METERS) {
    for (let toward = -reach; toward <= reach; toward += SAMPLE_METERS) {
      const { x, z } = frameToWorld(location.frame, across, toward);
      const water = waterSurfaceAt(loaded, x, z);
      if (water?.kind !== 'location') continue;
      const level = water.level;
      const bed = groundUnder(R, world, x, z, level + 3, 40, onGround);
      // The shore inside the outline's wet margin, or a hole in the ground.
      if (bed === undefined || bed > level - 0.05) continue;
      // The walk, as `PlayerRig` sets it up: its filter, and its floor out in the region.
      const ground = walkGroundAt(loaded, { x, z });
      filter.state.location = ground.location;
      filter.state.channel = ground.channel;
      const top = groundUnder(R, world, x, z, level + 3, 40, filter.keep) ?? -Infinity;
      const floor =
        ground.location === undefined
          ? (channelGround(loaded, x, z) ?? terrainHeight(x, z))
          : -Infinity;
      samples.push({ x, z, level, bed, stand: Math.max(top, floor) });
    }
  }
  return samples;
}

const SLUGS = LOCATION_SLUGS.filter((slug) => locationAvailable(slug));

describe.each(SLUGS)('the walk over the water of %s', (slug) => {
  it('stands on the real bed wherever the water is, whichever place the chain says', async () => {
    const built = await scene(slug);
    const samples = sampleWater(built, slug);
    expect(samples.length).toBeGreaterThan(20);
    const lifted = samples.filter((sample) => sample.stand - sample.bed > BED_TOLERANCE);
    expect(
      lifted.slice(0, 5).map((sample) => ({
        x: +sample.x.toFixed(1),
        z: +sample.z.toFixed(1),
        level: sample.level,
        bed: +sample.bed.toFixed(2),
        stand: +sample.stand.toFixed(2),
      })),
    ).toEqual([]);
    built.world.free();
  });

  it('has no walkable surface near the top of water too deep to wade', async () => {
    const built = await scene(slug);
    const deep = sampleWater(built, slug).filter(
      (sample) => sample.level - sample.bed >= SWIM_ENTER_DEPTH,
    );
    for (const sample of deep) {
      expect(sample.stand).toBeLessThanOrEqual(sample.level - SWIM_ENTER_DEPTH + BED_TOLERANCE);
      // A swimmer is drawn where the clips want the body, never held up by the ground: over a
      // bed too high to float freely the body rests on it and the figure is drawn lower.
      const root = Math.max(floatHeight(sample.level, 0), sample.stand + SWIM_BED_CLEARANCE);
      const drawn = root - swimFigureDrop(sample.level, sample.stand);
      expect(Math.abs(drawn - (sample.level - SWIM_WATERLINE_METERS))).toBeLessThan(0.02);
    }
    built.world.free();
  });
});

/** The mode the game gives a player at `sample`: its depth read by the swim's own water probe. */
function modeAt(built: Scene, slug: LocationSlug, sample: WaterSample, previous: WaterMode) {
  const probe = createWaterProbe(built.world, built.R);
  const water = waterSurfaceAt({ [slug]: built.location }, sample.x, sample.z);
  if (water === undefined) return 'dry';
  const bed = probe.bed(water, sample.x, sample.z);
  const depth = bed === undefined ? undefined : water.level - bed;
  // Wading, the feet stand on the bed; swimming, the body floats over it.
  return nextWaterMode(previous, depth ?? 0, depth);
}

/** The lakes deep enough to swim in, and Bridge Creek, which is a wade across everywhere. */
const SWIM_LAKES: readonly LocationSlug[] = SLUGS.filter((slug) => slug !== 'bridge-creek');
/** The waters with natural banks to wade in at; Quarry Lake and City River end at walls. */
const BANKED: readonly LocationSlug[] = ['village-pond', 'forest-lake', 'bridge-creek'];

describe.each(SLUGS)('swimming and wading in %s (bug 137)', (slug) => {
  it('swims wherever the water reaches the chest, and wades at the edges', async () => {
    const built = await scene(slug);
    const samples = sampleWater(built, slug);
    const deep = samples.filter((sample) => sample.level - sample.bed >= SWIM_ENTER_DEPTH);
    const edge = samples.filter((sample) => {
      const depth = sample.level - sample.bed;
      return depth >= WADE_FROM && depth < DEEP_FROM;
    });
    if (SWIM_LAKES.includes(slug)) expect(deep.length).toBeGreaterThan(10);
    else expect(deep).toEqual([]);
    if (BANKED.includes(slug)) expect(edge.length).toBeGreaterThan(0);
    // Walking in from the shore: deep water swims, whatever mode the player came in with.
    for (const sample of deep) {
      expect(modeAt(built, slug, sample, 'deep')).toBe('swim');
      expect(modeAt(built, slug, sample, 'swim')).toBe('swim');
    }
    // Knee to hip deep the feet stand on the bed, coming in or swimming back to the shore.
    for (const sample of edge) {
      expect(modeAt(built, slug, sample, 'dry')).toBe('wade');
      if (sample.level - sample.bed < SWIM_LEAVE_DEPTH) {
        expect(modeAt(built, slug, sample, 'swim')).not.toBe('swim');
      }
    }
    built.world.free();
  });
});

describe('walkGroundAt', () => {
  const river = layout('city-river');
  const frame = frameOf(river);
  const location: MountedLocation = {
    data: river,
    frame,
    stance: undefined,
    approach: undefined,
    colliders: new Set(),
  };
  const loaded = { 'city-river': location } as const;
  const radius = locationDisc(frame).radius;

  it('is the location inside its disc, short of the seam', () => {
    const middle = frameToWorld(frame, 0, 0);
    expect(walkLocationAt(loaded, middle)).toBe(location);
    const land = frameToWorld(frame, 0, -(radius - LOCATION_SEAM_METERS - 0.1));
    expect(walkLocationAt(loaded, land)).toBe(location);
    const seam = frameToWorld(frame, 0, -(radius - 1));
    expect(walkLocationAt(loaded, seam)).toBeUndefined();
  });

  it('is the location over its water up to the rim, and the river channel past it', () => {
    // The river runs along `across` to the rim of the disc and on as the region's channel.
    const band = frameToWorld(frame, -(radius - 1), 0);
    expect(walkGroundAt(loaded, band)).toEqual({ location, channel: false });
    const corridor = channelCorridors().find((candidate) => candidate.id === 'river');
    expect(corridor).toBeDefined();
    const past = frameToWorld(frame, -(radius + 1), 0);
    expect(walkGroundAt(loaded, past)).toEqual({ location: undefined, channel: true });
  });

  it('keeps the old walk behind a development switch, for before and after checks', () => {
    const middle = frameToWorld(frame, 0, 0);
    const flags = globalThis as { __deepPullAreaGround?: boolean };
    flags.__deepPullAreaGround = true;
    try {
      expect(walkGroundAt(loaded, middle, 0).location).toBeUndefined();
      expect(walkGroundAt(loaded, middle, 3).location).toBe(location);
    } finally {
      delete flags.__deepPullAreaGround;
    }
    expect(walkGroundAt(loaded, middle, 0).location).toBe(location);
  });

  it('is nothing of the location while it is not in the scene', () => {
    expect(walkGroundAt({}, frameToWorld(frame, 0, 0))).toEqual({
      location: undefined,
      channel: false,
    });
  });
});
