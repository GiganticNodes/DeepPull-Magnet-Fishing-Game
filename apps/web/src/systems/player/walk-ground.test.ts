import { LAKE_IDS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  WALK_SPEED,
} from '../../entities/player/on-foot.ts';
import { solidGroups } from '../collision/collision-groups.ts';
import { STEP_METERS } from '../locations/location-data.ts';
import { CHUNK_CELLS, CHUNK_METERS, chunkAt } from '../terrain/chunks.ts';
import { buildRoadCollider, roadSurfaceHeight } from '../terrain/road-surface.ts';
import { buildChunkHeights } from '../terrain/terrain-chunk.ts';
import { pointAlong, roadLength, terrainHeight } from '../world-layout.ts';
import { GROUND_LIFT_METERS, groundThroughBody, spawnHeight, walkFloor } from './walk-ground.ts';

/**
 * The ground of the walk in a Rapier world built as the game builds it: the shipped road
 * ribbons and the terrain heightfields under every road, and a raised road shaped like the
 * approaches of the Bridge Creek location (up to the deck 1.39 m over the meadow).
 */

const STEP = 1 / 60;
/** The raised road: along +Z from z = -20 to 20 at x = 0, its height at each sample. */
const RAISED: readonly (readonly [number, number])[] = [
  [-20, 0],
  [-10, 1.19],
  [0, 1.39],
  [10, 1.19],
  [20, 0],
];
const RAISED_HALF_WIDTH = 2.5;

function raisedHeight(z: number): number {
  for (let index = 0; index + 1 < RAISED.length; index += 1) {
    const [z0, h0] = RAISED[index] ?? [0, 0];
    const [z1, h1] = RAISED[index + 1] ?? [0, 0];
    if (z >= z0 && z <= z1) return h0 + ((h1 - h0) * (z - z0)) / (z1 - z0);
  }
  return 0;
}

/** A world with flat ground at 0, the raised road, a post on it, and a car beside it. */
async function raisedWorld(): Promise<{ R: Rapier; world: RapierWorld }> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  world.createCollider(R.ColliderDesc.cuboid(80, 0.5, 80).setTranslation(0, -0.5, 0));
  // The raised road as a triangle mesh with its sides sloping down to the meadow.
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const [z, h] of RAISED) {
    vertices.push(-RAISED_HALF_WIDTH - 2, 0, z, -RAISED_HALF_WIDTH, h, z);
    vertices.push(RAISED_HALF_WIDTH, h, z, RAISED_HALF_WIDTH + 2, 0, z);
  }
  for (let row = 0; row + 1 < RAISED.length; row += 1) {
    for (let edge = 0; edge < 3; edge += 1) {
      const here = row * 4 + edge;
      const next = here + 4;
      indices.push(here, here + 1, next, here + 1, next + 1, next);
    }
  }
  world.createCollider(
    R.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices)),
  );
  // A post on the shoulder (a prop: never ground) and a parked car (a body: never ground).
  world.createCollider(
    R.ColliderDesc.cuboid(0.15, 2, 0.15)
      .setTranslation(-6, 2, 0)
      .setCollisionGroups(solidGroups('thin')),
  );
  const car = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(6, 0.8, 0));
  world.createCollider(R.ColliderDesc.cuboid(0.9, 0.8, 2), car);
  world.step();
  return { R, world };
}

describe('the ground the player on foot stands on', () => {
  it('stands a player put down on a raised road on its surface, not in it', async () => {
    const { R, world } = await raisedWorld();
    for (let z = -18; z <= 18; z += 3) {
      expect(spawnHeight(R, world, 0, z, 0), `z ${z}`).toBeCloseTo(raisedHeight(z), 3);
    }
    // Beside it the meadow; a post and a car are not ground.
    expect(spawnHeight(R, world, 0, 40, 0)).toBeCloseTo(0, 6);
    expect(spawnHeight(R, world, -6, 0, 0)).toBeCloseTo(0, 6);
    expect(spawnHeight(R, world, 6, 0, 0)).toBeCloseTo(0, 6);
    world.free();
  });

  it('lifts a player found knee deep in a raised road onto it, but not one walking under a deck', async () => {
    const { R, world } = await raisedWorld();
    const surface = raisedHeight(0);
    // Knee deep: half a meter under the surface.
    expect(walkFloor(R, world, 0, 0, surface - 0.5, 0)).toBeCloseTo(surface, 3);
    // Standing on it: the floor is the surface itself.
    expect(walkFloor(R, world, 0, 0, surface, 0)).toBeCloseTo(surface, 3);
    // Far under it (deeper than the lift): left alone, on the terrain.
    expect(walkFloor(R, world, 0, 0, surface - GROUND_LIFT_METERS - 0.2, 0)).toBe(0);
    world.free();
  });

  it('stands a player caught inside a raised road that streamed in around it on top', async () => {
    const { R, world } = await raisedWorld();
    const body = CAPSULE_CENTER * 2;
    const surface = raisedHeight(0);
    // On the placeholder at road level, the deck now 1.39 m up cuts through the body.
    expect(surface).toBeGreaterThan(GROUND_LIFT_METERS);
    expect(groundThroughBody(R, world, 0, 0, 0, body)).toBeCloseTo(surface, 3);
    // Standing on it, or on the meadow beside it: nothing to climb onto.
    expect(groundThroughBody(R, world, 0, 0, surface, body)).toBeUndefined();
    expect(groundThroughBody(R, world, 0, 40, 0, body)).toBeUndefined();
    // A post or a car beside the player is never ground.
    expect(groundThroughBody(R, world, -6, 0, 0, body)).toBeUndefined();
    expect(groundThroughBody(R, world, 6, 0, 0, body)).toBeUndefined();
    // A deck over the player's head is left alone.
    world.createCollider(R.ColliderDesc.cuboid(2, 0.1, 2).setTranslation(20, 2.4, 20));
    world.step();
    expect(groundThroughBody(R, world, 20, 20, 0, body)).toBeUndefined();
    // A jetty 0.32 m over the bank a player was put down on before its location mounted.
    world.createCollider(R.ColliderDesc.cuboid(1, 0.1, 3).setTranslation(-20, 0.02, -40));
    world.step();
    expect(groundThroughBody(R, world, -20, -40, -0.2, body)).toBeCloseTo(0.12, 3);
    // Standing on it: nothing new.
    expect(groundThroughBody(R, world, -20, -40, 0.12, body)).toBeUndefined();
    world.free();
  });

  it('walks a player put down knee deep along the raised road on top of it', async () => {
    const { R, world } = await raisedWorld();
    // Put down at the terrain height half a meter inside the raised road (knees deep), as a
    // spawn without a height was.
    const startZ = -15.8;
    expect(raisedHeight(startZ)).toBeCloseTo(0.5, 2);
    const body = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, CAPSULE_CENTER, startZ),
    );
    const capsule = world.createCollider(
      R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS),
      body,
    );
    const controller = world.createCharacterController(0.02);
    controller.enableAutostep(STEP_METERS, 0.15, false);
    controller.enableSnapToGround(0.4);
    controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    world.step();
    let fallSpeed = 0;
    const depths: number[] = [];
    // Four seconds along the road toward the deck, as `PlayerRig` steps on the region's ground.
    for (let frame = 0; frame < 240; frame += 1) {
      fallSpeed += GRAVITY * STEP;
      controller.computeColliderMovement(capsule, {
        x: 0,
        y: -fallSpeed * STEP,
        z: WALK_SPEED * STEP,
      });
      if (controller.computedGrounded()) fallSpeed = 0;
      const move = controller.computedMovement();
      const at = body.translation();
      const feet = at.y - CAPSULE_CENTER + move.y;
      const x = at.x + move.x;
      const z = at.z + move.z;
      const floor = walkFloor(R, world, x, z, feet, 0);
      const y = Math.max(feet, floor);
      if (y === floor) fallSpeed = 0;
      body.setNextKinematicTranslation({ x, y: y + CAPSULE_CENTER, z });
      world.step();
      if (frame > 2) depths.push(raisedHeight(z) - y);
    }
    // From the first steps on, the feet stay on the surface: never more than a few centimeters
    // inside it.
    expect(Math.max(...depths)).toBeLessThan(0.05);
    expect(body.translation().z).toBeGreaterThan(startZ + 4);
    world.free();
  }, 30_000);

  it('stands a player on the drawn road everywhere along every road', async () => {
    const R = await loadRapier();
    const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
    const road = buildRoadCollider();
    world.createCollider(R.ColliderDesc.trimesh(road.vertices, road.indices));
    // The terrain heightfields under the roads, as the streamer makes them.
    const chunks = new Set<string>();
    for (const lakeId of LAKE_IDS) {
      for (let meters = 0; meters <= roadLength(lakeId); meters += 20) {
        const { x, z } = pointAlong(lakeId, meters);
        for (const dx of [-12, 12]) {
          for (const dz of [-12, 12]) {
            const { column, row } = chunkAt(x + dx, z + dz);
            chunks.add(`${column}:${row}`);
          }
        }
      }
    }
    const half = CHUNK_METERS / 2;
    for (const key of chunks) {
      const [column = 0, row = 0] = key.split(':').map(Number);
      world.createCollider(
        R.ColliderDesc.heightfield(CHUNK_CELLS, CHUNK_CELLS, buildChunkHeights(column, row), {
          x: CHUNK_METERS,
          y: 1,
          z: CHUNK_METERS,
        }).setTranslation(column * CHUNK_METERS + half, 0, row * CHUNK_METERS + half),
      );
    }
    world.step();
    let worst = 0;
    for (const lakeId of LAKE_IDS) {
      // Up to the square end of each ribbon, where a ray on the very edge may miss it.
      for (let meters = 0; meters < roadLength(lakeId) - 0.5; meters += 5) {
        const { x, z } = pointAlong(lakeId, meters);
        const terrain = terrainHeight(x, z);
        const drawn = Math.max(terrain, roadSurfaceHeight(x, z));
        const stood = spawnHeight(R, world, x, z, terrain);
        // Never under the drawn road; a heightfield cell may bulge a little over a sample.
        worst = Math.max(worst, drawn - stood);
        expect(stood, `road ${lakeId} at ${meters} m`).toBeGreaterThan(drawn - 0.02);
      }
    }
    expect(worst).toBeLessThan(0.02);
    world.free();
  }, 60_000);
});
