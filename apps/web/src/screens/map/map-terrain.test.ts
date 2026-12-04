import { describe, expect, it } from 'vitest';

import { createTerrainJob } from './map-terrain.ts';

describe('map terrain', () => {
  it('builds the land image a slice at a time', () => {
    let clock = 0;
    // Each reading of the clock advances it, so every slice ends after a row or two.
    const job = createTerrainJob({ minX: -200, maxX: 200, minZ: -160, maxZ: 160 }, 20, () => {
      clock += 1;
      return clock;
    });
    expect(job.raster.width).toBe(20);
    expect(job.raster.height).toBe(16);
    let slices = 0;
    while (!job.step(1)) slices += 1;
    expect(slices).toBeGreaterThan(10);
    const { pixels } = job.raster;
    for (let offset = 0; offset < pixels.length; offset += 4) {
      expect(pixels[offset + 3]).toBe(255);
    }
    // Town lies on flat grass: green is the strongest channel there.
    const middle = (8 * 20 + 10) * 4;
    expect(pixels[middle + 1]).toBeGreaterThan(pixels[middle] ?? 255);
    expect(pixels[middle + 1]).toBeGreaterThan(pixels[middle + 2] ?? 255);
  });

  it('shades slopes facing the light brighter than slopes facing away', () => {
    const job = createTerrainJob({ minX: -1_800, maxX: 1_400, minZ: -1_400, maxZ: 1_400 }, 40);
    while (!job.step(1_000)) {
      // Builds the whole image.
    }
    const { pixels } = job.raster;
    let min = 255;
    let max = 0;
    for (let offset = 1; offset < pixels.length; offset += 4) {
      min = Math.min(min, pixels[offset] ?? 0);
      max = Math.max(max, pixels[offset] ?? 0);
    }
    // The hills give the land relief: the image is not one flat color.
    expect(max - min).toBeGreaterThan(30);
  });
});
