import { describe, expect, it } from 'vitest';

import { QUALITIES } from '../../systems/quality.ts';
import {
  CAMERA_SLANT_SHARE,
  REDUCED_RAIN_SHARE,
  SPLASH_FAR_METERS,
  SPLASH_NEAR_METERS,
  STREAK_CAPACITY,
  STREAK_FADE,
  STREAK_MAX_METERS,
  STREAK_REACH_METERS,
  cabinBox,
  createRainParams,
  insideCabin,
  rainParams,
  splashSpot,
  streakColor,
  streakVector,
  volumeCenter,
  type CabinBox,
} from './rain-look.ts';
import { streakMeshArrays } from './rain-streaks.ts';

const DRIZZLE = 0.3;
const RAIN = 0.62;
const HEAVY = 1;

function paramsAt(
  strength: number,
  detail: 'full' | 'reduced' = 'full',
  quality = 'high' as const,
) {
  return rainParams(strength, quality, detail, createRainParams());
}

describe('the rain at a strength', () => {
  it('draws nothing when dry', () => {
    const dry = paramsAt(0);
    expect(dry.count).toBe(0);
    expect(dry.alpha).toBe(0);
    expect(dry.splashRate).toBe(0);
    expect(dry.rippleShare).toBe(0);
  });

  it('keeps every streak faint, thin, and short', () => {
    for (const strength of [DRIZZLE, RAIN, HEAVY]) {
      const rain = paramsAt(strength);
      expect(rain.alpha).toBeGreaterThanOrEqual(0.08);
      expect(rain.alpha).toBeLessThanOrEqual(0.25);
      expect(rain.widthPx).toBeGreaterThanOrEqual(1);
      expect(rain.widthPx).toBeLessThanOrEqual(2);
      expect(rain.fallSpeed * rain.exposure).toBeLessThan(0.5);
    }
  });

  it('grows from a drizzle to a heavy rain in every part', () => {
    const levels = [DRIZZLE, RAIN, HEAVY].map((strength) => paramsAt(strength));
    for (let index = 1; index < levels.length; index += 1) {
      const lighter = levels[index - 1];
      const harder = levels[index];
      if (lighter === undefined || harder === undefined) throw new Error('missing level');
      expect(harder.count).toBeGreaterThan(lighter.count);
      expect(harder.alpha).toBeGreaterThan(lighter.alpha);
      expect(harder.fallSpeed).toBeGreaterThan(lighter.fallSpeed);
      expect(harder.splashRate).toBeGreaterThan(lighter.splashRate);
      expect(harder.rippleShare).toBeGreaterThan(lighter.rippleShare);
    }
    expect(paramsAt(HEAVY).count).toBe(STREAK_CAPACITY.high);
  });

  it('draws fewer streaks on a cheaper preset, never more than the mesh holds', () => {
    let last = 0;
    for (const quality of QUALITIES) {
      const rain = rainParams(HEAVY, quality, 'full', createRainParams());
      expect(rain.count).toBeLessThanOrEqual(STREAK_CAPACITY[quality]);
      expect(rain.count).toBeGreaterThan(last);
      last = rain.count;
    }
  });

  it('keeps a share of the streaks and splashes with the reduced rain detail', () => {
    const full = paramsAt(RAIN);
    const reduced = paramsAt(RAIN, 'reduced');
    expect(reduced.count).toBeCloseTo(full.count * REDUCED_RAIN_SHARE, -1);
    expect(reduced.splashRate).toBeCloseTo(full.splashRate * REDUCED_RAIN_SHARE);
    expect(reduced.alpha).toBe(full.alpha);
  });
});

describe('the streak volume', () => {
  const camera = { x: 120, y: 14, z: -40 };

  it('leads the camera along its view on the ground', () => {
    const center = volumeCenter(camera, 0, -1, { x: 0, y: 0, z: 0 });
    expect(center.x).toBeCloseTo(camera.x);
    expect(center.y).toBe(camera.y);
    expect(center.z).toBeLessThan(camera.z);
    // Looking straight down: centered on the camera.
    expect(volumeCenter(camera, 0, 0, { x: 0, y: 0, z: 0 })).toEqual(camera);
  });

  it('holds every point within the reach in view, so no drop pops up where it shows', () => {
    // Up to 60 degrees to either side: wider than the view of an ultrawide screen.
    const center = { x: 0, y: 0, z: 0 };
    for (let turn = 0; turn < 16; turn += 1) {
      const heading = (turn / 16) * Math.PI * 2;
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      volumeCenter(camera, fx, fz, center);
      for (let a = -60; a <= 60; a += 10) {
        for (let pitch = -80; pitch <= 80; pitch += 20) {
          const yaw = heading + (a * Math.PI) / 180;
          const up = (pitch * Math.PI) / 180;
          const r = STREAK_FADE[3];
          const x = camera.x + Math.sin(yaw) * Math.cos(up) * r;
          const y = camera.y + Math.sin(up) * r;
          const z = camera.z + Math.cos(yaw) * Math.cos(up) * r;
          expect(Math.abs(x - center.x)).toBeLessThanOrEqual(STREAK_REACH_METERS + 1e-9);
          expect(Math.abs(y - center.y)).toBeLessThanOrEqual(STREAK_REACH_METERS + 1e-9);
          expect(Math.abs(z - center.z)).toBeLessThanOrEqual(STREAK_REACH_METERS + 1e-9);
        }
      }
    }
  });

  it('fades the streaks in a little in front of the lens and out before the edge', () => {
    const [nearStart, nearFull, farFull, farEnd] = STREAK_FADE;
    expect(nearStart).toBeGreaterThan(1);
    expect(nearFull).toBeGreaterThan(nearStart);
    expect(farFull).toBeGreaterThan(nearFull);
    expect(farEnd).toBeLessThanOrEqual(STREAK_REACH_METERS);
  });
});

describe('the streak of a drop', () => {
  it('falls with the wind when the camera stands', () => {
    const rain = paramsAt(RAIN);
    const streak = streakVector(rain, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(streak.y).toBeCloseTo(-rain.fallSpeed * rain.exposure);
    expect(streak.x).toBeCloseTo(rain.windX * rain.exposure);
  });

  it('slants toward a camera that drives forward, and never grows past the cap', () => {
    const rain = paramsAt(HEAVY);
    const driving = streakVector(rain, { x: 0, y: 0, z: 25 }, { x: 0, y: 0, z: 0 });
    // The drops come at the camera: their streak points back along -z.
    expect(driving.z).toBeLessThan(0);
    expect(Math.hypot(driving.x, driving.y, driving.z)).toBeLessThanOrEqual(
      STREAK_MAX_METERS + 1e-9,
    );
    const slow = streakVector(rain, { x: 0, y: 0, z: 2 }, { x: 0, y: 0, z: 0 });
    expect(slow.z).toBeCloseTo((rain.windZ - 2 * CAMERA_SLANT_SHARE) * rain.exposure);
  });
});

describe('the cabin', () => {
  const box: CabinBox = { x: 0, y: 0, z: 0, heading: 0, halfWidth: 0, height: 0, halfLength: 0 };

  it('keeps the rain out of a vehicle, turned with it', () => {
    cabinBox(
      { x: 10, y: 2, z: 5, heading: Math.PI / 2 },
      { width: 1.7, height: 1.5, length: 3.9 },
      box,
    );
    // Heading pi/2 faces +x: the length lies along x.
    expect(insideCabin(box, 10 + 1.8, 2.8, 5)).toBe(true);
    expect(insideCabin(box, 10, 2.8, 5 + 1.8)).toBe(false);
    expect(insideCabin(box, 10, 2 + 1.8, 5)).toBe(false);
    expect(insideCabin(box, 10, 2.5, 5)).toBe(true);
  });

  it('is empty without a vehicle', () => {
    cabinBox({ x: 0, y: 0, z: 0, heading: 0 }, undefined, box);
    expect(insideCabin(box, 0, 0.5, 0)).toBe(false);
  });
});

describe('the splashes', () => {
  it('land in a ring around the focus, in front of the camera', () => {
    const spot = { x: 0, y: 0, z: 0 };
    for (let u = 0; u < 1; u += 0.1) {
      for (let v = 0; v < 1; v += 0.1) {
        splashSpot(u, v, 50, 50, 0, 1, spot);
        const distance = Math.hypot(spot.x - 50, spot.z - 50);
        expect(distance).toBeGreaterThanOrEqual(SPLASH_NEAR_METERS - 1e-9);
        expect(distance).toBeLessThanOrEqual(SPLASH_FAR_METERS + 1e-9);
        // Within 108 degrees of the view: never behind the camera.
        expect((spot.z - 50) / distance).toBeGreaterThan(Math.cos((108 * Math.PI) / 180) - 1e-9);
      }
    }
  });
});

describe('the streak color', () => {
  it('is a little lighter than the sky, and dark at night', () => {
    const day = streakColor([0.55, 0.58, 0.6], [0, 0, 0]);
    const night = streakColor([0.08, 0.1, 0.13], [0, 0, 0]);
    expect(day[2]).toBeGreaterThan(day[0]);
    expect(night[0]).toBeLessThan(day[0] / 5);
    expect(Math.max(...day)).toBeLessThan(1);
  });
});

describe('the streak mesh', () => {
  it('holds one quad of two triangles per drop, every index inside the mesh', () => {
    const { seeds, corners, indices } = streakMeshArrays(300);
    expect(seeds.length).toBe(300 * 4 * 3);
    expect(corners.length).toBe(300 * 4 * 4);
    expect(indices.length).toBe(300 * 6);
    expect(Math.max(...indices)).toBe(300 * 4 - 1);
    for (const value of seeds) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
