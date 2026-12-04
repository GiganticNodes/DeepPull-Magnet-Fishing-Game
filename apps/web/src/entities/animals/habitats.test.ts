import { BRIDGE_CREEK, LAKE_AREA_RADIUS_METERS } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { WILDLIFE_SPECIES } from '../../knowledge/wildlife.ts';
import { TOWN_SPAWN } from '../../scenes/town/town-layout.ts';
import { TOWN_PARKING } from '../../systems/driving/route.ts';
import { frameOfSlug, worldToFrame } from '../../systems/locations/location-data.ts';
import { clearOfLots } from '../../systems/placement/roadside-lots.ts';
import { TOWN_RADIUS_METERS, placeOf } from '../../systems/world-layout.ts';
import { HERDS, animalSlots, homeOf, isHerdAnimal, seededRandom } from './habitats.ts';
import { SPECIES_TRAITS, clipOf, isOut } from './species.ts';

describe('HERDS', () => {
  it('houses every species of the journal but the fireflies', () => {
    const housed = new Set(HERDS.map((herd) => herd.species));
    expect([...housed].sort()).toEqual(
      WILDLIFE_SPECIES.filter((species) => species !== 'fireflies').sort(),
    );
  });

  it('keeps every home inside its area', () => {
    for (const herd of HERDS.filter((each) => each.site === undefined)) {
      const home = homeOf(herd);
      const center = placeOf(herd.area);
      const limit = herd.area === 0 ? TOWN_RADIUS_METERS : LAKE_AREA_RADIUS_METERS;
      expect(Math.hypot(home.x - center.x, home.z - center.z) + herd.radius).toBeLessThan(limit);
    }
  });

  it('puts the ducks on lakes only', () => {
    for (const herd of HERDS.filter((each) => SPECIES_TRAITS[each.species].swims)) {
      expect(herd.area).not.toBe(0);
    }
  });

  it('keeps the home of a site herd inside its location', () => {
    for (const herd of HERDS.filter((each) => each.site !== undefined)) {
      const site = herd.site ?? BRIDGE_CREEK;
      const home = homeOf(herd);
      const local = worldToFrame(frameOfSlug(site), home.x, home.z);
      expect(local.across).toBeCloseTo(herd.home[0], 6);
      expect(local.toward).toBeCloseTo(herd.home[1], 6);
    }
    expect(HERDS.some((herd) => herd.site === BRIDGE_CREEK)).toBe(true);
  });

  it('owns every animal a location places, and nothing else', () => {
    expect(isHerdAnimal({ slot: 'duck' })).toBe(true);
    expect(isHerdAnimal({ slot: 'kingfisher' })).toBe(true);
    expect(isHerdAnimal({ slot: 'deer' })).toBe(true);
    expect(isHerdAnimal({ slot: 'willow-tree-by-the-water' })).toBe(false);
    expect(isHerdAnimal({ slot: null })).toBe(false);
    // Each location animal of the shipped layouts has a herd at that place.
    const placed: readonly [string, number | typeof BRIDGE_CREEK][] = [
      ['duck', 1],
      ['deer', 2],
      ['kingfisher', 3],
      ['kingfisher', BRIDGE_CREEK],
    ];
    for (const [species, where] of placed) {
      expect(
        HERDS.some((herd) =>
          typeof where === 'number'
            ? herd.species === species && herd.area === where && herd.site === undefined
            : herd.species === species && herd.site === where,
        ),
        `${species} at ${String(where)}`,
      ).toBe(true);
    }
  });

  it('lists one slot per animal', () => {
    const total = HERDS.reduce((sum, herd) => sum + herd.count, 0);
    expect(animalSlots()).toHaveLength(total);
  });
});

describe('seededRandom', () => {
  it('repeats for a seed and stays within [0, 1)', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    for (let i = 0; i < 1_000; i += 1) {
      const value = a();
      expect(value).toBe(b());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('species', () => {
  it('plays only the clips each model has', () => {
    expect(clipOf('walk', 'eagle')).toBe('idle');
    expect(clipOf('flee', 'chicken')).toBe('walk');
    expect(clipOf('peck', 'chicken')).toBe('peck');
    expect(clipOf('peck', 'dog')).toBe('idle');
    expect(clipOf('flee', 'deer')).toBe('flee');
  });

  it('sends day animals away at night and shy ones away in the rain', () => {
    expect(isOut('macaque', true, false)).toBe(false);
    expect(isOut('macaque', false, false)).toBe(true);
    expect(isOut('cat', false, true)).toBe(false);
    expect(isOut('deer', true, true)).toBe(true);
    expect(isOut('duck', false, true)).toBe(true);
  });
});

describe('the town dogs', () => {
  const herd = HERDS.find((entry) => entry.species === 'dog' && entry.area === 0);
  // The camera of the spawn view: behind the player, looking the way the player faces.
  const forward = { x: Math.sin(TOWN_SPAWN.heading), z: Math.cos(TOWN_SPAWN.heading) };
  const camera = { x: TOWN_SPAWN.x - forward.x * 5.2, z: TOWN_SPAWN.z - forward.z * 5.2 };
  /** The angle off the view's axis of a point, in radians. */
  const offAxis = (x: number, z: number): number => {
    const turn = Math.atan2(x - camera.x, z - camera.z) - Math.atan2(forward.x, forward.z);
    return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
  };

  it('live off to the side of the spawn view, never behind the parked vehicle', () => {
    expect(herd).toBeDefined();
    if (herd === undefined) return;
    const home = homeOf(herd);
    // The parked vehicle is in view; every point the dogs can reach is outside it (a 16:9
    // view of 55 degrees spans about 46 degrees to each side).
    expect(offAxis(TOWN_PARKING.x, TOWN_PARKING.z)).toBeLessThan(0.8);
    for (let step = 0; step < 32; step += 1) {
      const angle = (step / 32) * Math.PI * 2;
      const x = home.x + Math.sin(angle) * herd.radius;
      const z = home.z + Math.cos(angle) * herd.radius;
      expect(offAxis(x, z)).toBeGreaterThan(0.85);
    }
  });

  it('keep clear of the roadside lots', () => {
    if (herd === undefined) return;
    const home = homeOf(herd);
    expect(clearOfLots(home.x, home.z, herd.radius)).toBe(true);
  });
});
