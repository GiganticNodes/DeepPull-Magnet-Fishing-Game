import { describe, expect, it } from 'vitest';

import { createSkyLook, skyLookAt } from '../../systems/time-of-day/sky-look.ts';
import {
  LAKE_AMBIENT_INTENSITY,
  LAKE_SUN_INTENSITY,
  createLakeLight,
  lakeLightInto,
  rgbOfHex,
} from './lake-light.ts';

const PALETTE_SKY = rgbOfHex('#bfe3ee');
const CLEAR = { overcast: 0, rain: 0 };

function lightAt(hour: number, mix = CLEAR, strength = 0) {
  const look = skyLookAt(hour, mix, createSkyLook(), strength);
  return { look, light: lakeLightInto(look, PALETTE_SKY, createLakeLight()) };
}

const brightness = (rgb: readonly number[]) => rgb.reduce((sum, value) => sum + value, 0);

describe('the light of the fishing view', () => {
  it('keeps the palette sky and the full light at a clear midday', () => {
    const { light } = lightAt(13);
    for (let channel = 0; channel < 3; channel += 1) {
      expect(light.clear[channel]).toBeCloseTo(PALETTE_SKY[channel] ?? 0, 2);
    }
    expect(light.sunIntensity).toBeGreaterThan(LAKE_SUN_INTENSITY * 0.9);
    expect(light.ambient[0]).toBeGreaterThan((LAKE_AMBIENT_INTENSITY / Math.PI) * 0.8);
  });

  it('shows the night sky and dims the light at night, keeping the grid readable', () => {
    const day = lightAt(13).light;
    const { look, light } = lightAt(1);
    expect(look.night).toBe(true);
    for (let channel = 0; channel < 3; channel += 1) {
      expect(light.clear[channel]).toBeCloseTo(look.skyColor[channel] ?? 0, 3);
    }
    expect(brightness(light.clear)).toBeLessThan(brightness(day.clear) * 0.5);
    expect(light.sunIntensity).toBeLessThan(day.sunIntensity * 0.4);
    expect(brightness(light.ambient)).toBeLessThan(brightness(day.ambient));
    expect(brightness(light.ambient)).toBeGreaterThan(brightness(day.ambient) * 0.3);
  });

  it('greys and darkens the view in the rain', () => {
    const day = lightAt(13).light;
    const { look, light } = lightAt(13, { overcast: 1, rain: 1 }, 1);
    expect(light.sunIntensity).toBeLessThan(day.sunIntensity * 0.3);
    // The background is mostly the rain sky.
    const toRain = Math.abs(brightness(light.clear) - brightness(look.skyColor));
    const toPalette = Math.abs(brightness(light.clear) - brightness(PALETTE_SKY));
    expect(toRain).toBeLessThan(toPalette);
  });

  it('warms the sun at dusk', () => {
    const { light } = lightAt(18.6);
    expect(light.sunColor[0]).toBeGreaterThan(light.sunColor[2]);
  });
});
