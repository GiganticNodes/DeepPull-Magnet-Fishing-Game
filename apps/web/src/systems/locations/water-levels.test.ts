import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS } from '@deeppull/game-data';
import { AppBase, AppOptions, NullGraphicsDevice, RenderComponentSystem } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  BRIDGE_CREEK,
  LOCATION_SLUGS,
  locationAvailable,
  locationPath,
  type LocationSlug,
} from '../../assets/manifest.ts';
import { buildWater } from '../../scenes/lake/location-build.ts';
import type { MountedLocation } from '../../state/location-store.ts';
import { channelCorridors, lakeSite } from '../world-layout.ts';
import { buildChannelWater } from './channel-mesh.ts';
import {
  CHANNEL_TAPER_METERS,
  channelWaterAt,
  channelWaterLevel,
  channelWaters,
} from './channel-water.ts';
import {
  frameOf,
  frameToWorld,
  insideOutline,
  parseLocation,
  type LocationData,
} from './location-data.ts';
import { placeholderWaterLevel, waterSurfaceAt } from './water-surface.ts';

/**
 * One height per water body: the surface the game draws and the surface the player wades and
 * swims by (`waterSurfaceAt`) agree for every location's water, both channels with and without
 * their locations, and every placeholder lake.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const STRIP_STEP_METERS = 6;

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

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

/** A point of the frame inside the outline: the first of a coarse grid. */
function insideWater(location: MountedLocation): { x: number; z: number } {
  for (let across = -70; across <= 70; across += 1) {
    for (let toward = -70; toward <= 70; toward += 1) {
      if (insideOutline(location.data.water.outline, across, toward)) {
        return frameToWorld(location.frame, across, toward);
      }
    }
  }
  throw new Error(`${location.data.location} has no water.`);
}

const SLUGS = LOCATION_SLUGS.filter((slug) => locationAvailable(slug));

describe('the water the player meets is the water on screen', () => {
  it.each(SLUGS)('at %s', (slug) => {
    const location = mounted(slug);
    const water = buildWater(app, location.data, location.frame);
    const drawn = water.entity.getPosition().y;
    water.dispose();
    const point = insideWater(location);
    const met = waterSurfaceAt({ [slug]: location }, point.x, point.z);
    expect(met?.kind).toBe('location');
    expect(met?.level).toBeCloseTo(drawn, 6);
  });

  const cases: readonly [string, Partial<Record<LocationSlug, MountedLocation>>][] = [
    ['without their locations', {}],
    [
      'with their locations',
      Object.fromEntries(
        (['city-river', BRIDGE_CREEK] as const)
          .filter((slug) => locationAvailable(slug))
          .map((slug) => [slug, mounted(slug)]),
      ),
    ],
  ];
  it.each(cases)('in the channels %s', (_, loaded) => {
    const waters = channelWaters(loaded);
    expect(waters.length).toBeGreaterThan(0);
    for (const channel of waters) {
      const { corridor } = channel;
      const location = loaded[corridor.id === 'creek' ? BRIDGE_CREEK : 'city-river'];
      // Drawn as `Channels.tsx` draws it: the strip of each side at the channel's level.
      const level = channelWaterLevel(corridor.id, location);
      expect(channel.level).toBe(level);
      const mesh = buildChannelWater(
        {
          frame: { origin: corridor.origin, heading: corridor.heading },
          section: channel.right,
          side: 1,
          innerRadius: channel.innerRadius,
          length: corridor.halfLength,
          step: STRIP_STEP_METERS,
          taper: CHANNEL_TAPER_METERS,
        },
        level,
      );
      expect(mesh.positions.length).toBeGreaterThan(0);
      for (let at = 1; at < mesh.positions.length; at += 3) {
        expect(mesh.positions[at]).toBeCloseTo(level, 5);
      }
      // A point over the drawn water, where the player meets it.
      const x = mesh.positions[0] ?? 0;
      const z = mesh.positions[2] ?? 0;
      const near = [0.2, 0.5, 1, 2].flatMap((step) =>
        [
          [x + step, z],
          [x - step, z],
          [x, z + step],
          [x, z - step],
        ].map(([px = 0, pz = 0]) => channelWaterAt(channel, px, pz)),
      );
      const met = near.find((point) => point !== undefined);
      expect(met?.level).toBe(level);
    }
    expect(channelCorridors().length).toBe(2);
  });

  it.each(LAKE_IDS)('at the placeholder of lake %s', (lakeId) => {
    const site = lakeSite(lakeId);
    const met = waterSurfaceAt({}, site.center.x, site.center.z);
    expect(met?.kind).toBe('lake');
    expect(met?.level).toBe(placeholderWaterLevel(lakeId));
  });
});
