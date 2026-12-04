import { describe, expect, it } from 'vitest';

import { linearColor } from '../math/color.ts';
import { EnvironmentRadiance, cubeTexelDirection } from './environment-radiance.ts';

function sample(radiance: EnvironmentRadiance, x: number, y: number, z: number): number[] {
  const out = [0, 0, 0];
  radiance.sample(x, y, z, out);
  return out;
}

describe('EnvironmentRadiance', () => {
  it("bakes three's hemisphere light as a sky half and a ground half, divided by pi", () => {
    const radiance = new EnvironmentRadiance({
      resolution: 16,
      formers: [],
      hemisphere: { sky: '#ffffff', ground: '#000000', intensity: Math.PI },
    });
    expect(sample(radiance, 0, 1, 0)).toEqual([1, 1, 1]);
    expect(sample(radiance, 0, -1, 0)).toEqual([0, 0, 0]);
  });

  it('adds a former where a ray meets it, scaled by the environment intensity', () => {
    const radiance = new EnvironmentRadiance({
      resolution: 16,
      intensity: 0.5,
      formers: [
        { form: 'rect', color: '#ff0000', intensity: 4, position: [0, 8, -12], scale: [24, 8] },
      ],
    });
    // Toward the center of the rectangle.
    expect(sample(radiance, 0, 8, -12)).toEqual([2, 0, 0]);
    // Away from it.
    expect(sample(radiance, 0, 0, 1)).toEqual([0, 0, 0]);
    // Past its edge: 12 m to the side is its border, 20 m is outside.
    expect(sample(radiance, 20, 8, -12)).toEqual([0, 0, 0]);
  });

  it('lets the nearest former win and keeps circles round', () => {
    const [r] = linearColor('#808080');
    const radiance = new EnvironmentRadiance({
      resolution: 16,
      formers: [
        { form: 'rect', color: '#ffffff', intensity: 1, position: [0, 0, -20], scale: 40 },
        { form: 'circle', color: '#808080', intensity: 1, position: [0, 0, -5], scale: 2 },
      ],
    });
    expect(sample(radiance, 0, 0, -1)[0]).toBeCloseTo(r, 9);
    // Inside the square around the circle but outside the circle: the far rectangle shows.
    expect(sample(radiance, 0.9, 0.9, -5)[0]).toBe(1);
  });
});

describe('cubeTexelDirection', () => {
  it('points each face center along its axis, with X mirrored for PlayCanvas', () => {
    expect(cubeTexelDirection(0, 0, 0)).toEqual([-1, -0, -0]);
    expect(cubeTexelDirection(1, 0, 0)).toEqual([1, -0, 0]);
    expect(cubeTexelDirection(2, 0, 0)).toEqual([-0, 1, 0]);
    expect(cubeTexelDirection(3, 0, 0)).toEqual([-0, -1, -0]);
    expect(cubeTexelDirection(4, 0, 0)).toEqual([-0, -0, 1]);
    expect(cubeTexelDirection(5, 0, 0)).toEqual([0, -0, -1]);
  });
});
