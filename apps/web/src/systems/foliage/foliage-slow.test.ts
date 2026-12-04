import { describe, expect, it } from 'vitest';

import { LOCATION_ASSET_SOLIDS, SCATTER_SOLIDS, SLOT_SOLIDS } from '../collision/solid-rules.ts';
import { DRY_DRIVE, waterDrive } from '../driving/water-drag.ts';
import { VEHICLE_SPECS } from '../driving/vehicle-specs.ts';
import { createContact, type FoliageContact } from './foliage-field.ts';
import {
  FOLIAGE_LOOKS,
  LOCATION_FOLIAGE,
  SLOT_FOLIAGE,
  type FoliageKind,
} from './foliage-kinds.ts';
import { foliageDrive, walkFactor } from './foliage-slow.ts';

function inside(kind: FoliageKind, share: number): FoliageContact {
  return { ...createContact(), kind, share };
}

describe('the hold of soft plants on the walk', () => {
  it('slows a walker in the middle of a bush by 15 to 25 percent', () => {
    const factor = walkFactor(inside('bush', 1));
    expect(factor).toBeGreaterThanOrEqual(0.75);
    expect(factor).toBeLessThanOrEqual(0.85);
  });

  it('slows less at the edge, less in reeds and grass, and not at all outside', () => {
    expect(walkFactor(inside('bush', 0.4))).toBeGreaterThan(walkFactor(inside('bush', 1)));
    expect(walkFactor(inside('reeds', 1))).toBeGreaterThan(walkFactor(inside('bush', 1)));
    expect(walkFactor(inside('grass', 1))).toBeGreaterThan(walkFactor(inside('reeds', 1)));
    expect(walkFactor(createContact())).toBe(1);
  });
});

describe('the hold of soft plants on a vehicle', () => {
  const car = VEHICLE_SPECS[1];

  it('cuts a little engine and holds it back a little in a bush', () => {
    const drive = foliageDrive(DRY_DRIVE, inside('bush', 1));
    expect(drive.engineShare).toBeLessThan(1);
    expect(drive.engineShare).toBeGreaterThan(0.8);
    expect(drive.drag).toBeGreaterThan(0);
    expect(drive.drag).toBeLessThan(1);
    expect(foliageDrive(DRY_DRIVE, createContact())).toBe(DRY_DRIVE);
  });

  it('adds to the water and never wakes a drowned engine', () => {
    const shallow = waterDrive(car, 0.1, false);
    const both = foliageDrive(shallow, inside('reeds', 1));
    expect(both.drag).toBeGreaterThan(shallow.drag);
    expect(both.engineShare).toBeLessThan(shallow.engineShare);
    const drowned = waterDrive(car, 2, false);
    expect(foliageDrive(drowned, inside('reeds', 1))).toBe(drowned);
  });
});

describe('soft plants stay passable', () => {
  it('have no collider rule anywhere', () => {
    for (const code of LOCATION_FOLIAGE.keys()) expect(LOCATION_ASSET_SOLIDS.has(code)).toBe(false);
    for (const slot of Object.keys(SLOT_FOLIAGE)) {
      expect(SLOT_SOLIDS[slot as keyof typeof SLOT_SOLIDS]).toBeUndefined();
    }
    expect(SCATTER_SOLIDS.bush).toBeUndefined();
  });

  it('hold a walker back less than a quarter', () => {
    for (const look of Object.values(FOLIAGE_LOOKS)) {
      expect(look.walkHold).toBeGreaterThanOrEqual(0);
      expect(look.walkHold).toBeLessThanOrEqual(0.25);
    }
  });
});
