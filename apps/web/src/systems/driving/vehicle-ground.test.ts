import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { locationPath, type LocationSlug } from '../../assets/manifest.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import {
  frameOf,
  frameToWorld,
  locationDisc,
  parseLocation,
  type LocationData,
} from '../locations/location-data.ts';
import { LOCATION_SEAM_METERS } from '../player/walk-bounds.ts';
import { walkGroundAt } from '../player/walk-location.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';
import { vehicleLeavesTerrain, vehicleLocationAt } from './vehicle-ground.ts';

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

function layout(slug: LocationSlug): LocationData {
  const raw = JSON.parse(readFileSync(path.join(PUBLIC, locationPath(slug)), 'utf8')) as unknown;
  return parseLocation(raw, slug);
}

function mounted(slug: LocationSlug): MountedLocation {
  const data = layout(slug);
  return {
    data,
    frame: frameOf(data),
    stance: undefined,
    approach: undefined,
    colliders: new Set(),
  };
}

describe('the ground of a vehicle at a location', () => {
  const location = mounted('city-river');
  const { frame } = location;
  const loaded = { 'city-river': location } as const;
  const radius = locationDisc(frame).radius;
  const longest = Math.max(...Object.values(VEHICLE_SPECS).map((spec) => spec.length));

  it("is the location's own over its water, where the stand-in heightfield held cars up", () => {
    // The river runs along `across` through the middle of the disc.
    const onWater = frameToWorld(frame, 0, 0);
    expect(vehicleLocationAt(loaded, onWater, longest / 2)).toBe(location);
    expect(vehicleLeavesTerrain(loaded, onWater, longest / 2)).toBe(true);
    // Over the water at the rim too, where the river channel takes over past it.
    const rimWater = frameToWorld(frame, -(radius - 1), 0);
    expect(vehicleLeavesTerrain(loaded, rimWater, longest / 2)).toBe(true);
    const past = frameToWorld(frame, -(radius + 1), 0);
    expect(vehicleLeavesTerrain(loaded, past, longest / 2)).toBe(true);
  });

  it('waits on land until the whole vehicle is inside the seam the walk keeps', () => {
    const reach = longest / 2;
    const inside = frameToWorld(frame, 0, -(radius - LOCATION_SEAM_METERS - reach - 0.1));
    expect(vehicleLeavesTerrain(loaded, inside, reach)).toBe(true);
    // The walk already stands on the location's ground here; a vehicle reaching past the rim
    // keeps the terrain under its far wheels.
    const nearRim = frameToWorld(frame, 0, -(radius - LOCATION_SEAM_METERS - reach + 0.5));
    expect(walkGroundAt(loaded, nearRim).location).toBe(location);
    expect(vehicleLeavesTerrain(loaded, nearRim, reach)).toBe(false);
    const outside = frameToWorld(frame, 0, -(radius + 5));
    expect(vehicleLeavesTerrain(loaded, outside, reach)).toBe(false);
  });

  it('keeps the terrain where no location is mounted', () => {
    const middle = frameToWorld(frame, 0, -20);
    expect(vehicleLeavesTerrain({}, middle, longest / 2)).toBe(false);
  });
});
