import { describe, expect, it } from 'vitest';

import { TERRAIN_BOUNDS } from '../terrain/ground.ts';
import {
  WORLD_CEILING_METERS,
  WORLD_EDGE_MARGIN_METERS,
  WORLD_FLOOR_METERS,
  inWorld,
  recoveryPose,
  saneSpawn,
} from './position-guard.ts';
import { createFirmGround } from './walk-rescue.ts';

const SPAWN = { x: 3, z: -6, heading: Math.PI };

describe('a pose of the world (bug 149)', () => {
  it('accepts places over the land', () => {
    expect(inWorld({ x: 0, y: 1.2, z: 0 })).toBe(true);
    expect(inWorld({ x: TERRAIN_BOUNDS.maxX, z: TERRAIN_BOUNDS.minZ })).toBe(true);
    expect(inWorld({ x: 10, y: WORLD_FLOOR_METERS, z: 10 })).toBe(true);
  });

  it('refuses NaN, infinity, and places off the land, under the floor, or over the ceiling', () => {
    expect(inWorld({ x: Number.NaN, y: 0, z: 0 })).toBe(false);
    expect(inWorld({ x: 0, y: Number.NaN, z: 0 })).toBe(false);
    expect(inWorld({ x: 0, y: 0, z: Infinity })).toBe(false);
    expect(inWorld({ x: 0, y: WORLD_FLOOR_METERS - 1, z: 0 })).toBe(false);
    expect(inWorld({ x: 0, y: WORLD_CEILING_METERS + 1, z: 0 })).toBe(false);
    expect(inWorld({ x: TERRAIN_BOUNDS.maxX + WORLD_EDGE_MARGIN_METERS + 1, z: 0 })).toBe(false);
    expect(inWorld({ x: 0, z: TERRAIN_BOUNDS.minZ - WORLD_EDGE_MARGIN_METERS - 1 })).toBe(false);
  });
});

describe('a spawn request', () => {
  it('is kept when it is a real pose', () => {
    const request = { x: 40, y: 2, z: 12, heading: 0.5 };
    expect(saneSpawn(request, SPAWN)).toBe(request);
  });

  it('gives way to the area spawn when it is missing or went bad', () => {
    expect(saneSpawn(undefined, SPAWN)).toBe(SPAWN);
    expect(saneSpawn({ x: Number.NaN, z: 0, heading: 0 }, SPAWN)).toBe(SPAWN);
    expect(saneSpawn({ x: 0, y: Number.NaN, z: 0, heading: 0 }, SPAWN)).toBe(SPAWN);
  });

  it('keeps its place but takes the spawn heading when only the heading went bad', () => {
    expect(saneSpawn({ x: 1, z: 2, heading: Number.NaN }, SPAWN)).toEqual({
      x: 1,
      z: 2,
      heading: Math.PI,
    });
  });
});

describe('the nearest safe spawn of a player whose pose went bad', () => {
  it('is the last firm ground it walked on', () => {
    const firm = createFirmGround();
    Object.assign(firm, { x: 25, y: 1.5, z: -30, known: true });
    expect(recoveryPose(firm, 0.25, SPAWN)).toEqual({ x: 25, y: 1.5, z: -30, heading: 0.25 });
    expect(recoveryPose(firm, Number.NaN, SPAWN).heading).toBe(Math.PI);
  });

  it('is the spawn of the area when no firm ground is known or it went bad too', () => {
    expect(recoveryPose(createFirmGround(), 0, SPAWN)).toBe(SPAWN);
    const firm = createFirmGround();
    Object.assign(firm, { x: Number.NaN, y: 0, z: 0, known: true });
    expect(recoveryPose(firm, 0, SPAWN)).toBe(SPAWN);
  });
});
