import { NullGraphicsDevice, Texture, type GraphicsDevice } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { EnvironmentBaker, nextFillCursor, type Prefilter } from './environment-baker.ts';
import type { EnvironmentSpec } from './environment-radiance.ts';

const SPEC: EnvironmentSpec = {
  resolution: 8,
  intensity: 0.5,
  formers: [{ form: 'rect', intensity: 1, color: '#ffffff', position: [0, 8, 0], scale: 4 }],
  hemisphere: { sky: '#bcd6e2', ground: '#6f7a55', intensity: 1 },
};

describe('the fill cursor', () => {
  it('moves by the budget and stops at the end', () => {
    expect(nextFillCursor(0, 100, 30)).toBe(30);
    expect(nextFillCursor(90, 100, 30)).toBe(100);
    expect(nextFillCursor(100, 100, 30)).toBe(100);
  });

  it('always moves at least one texel, so a bake always ends', () => {
    expect(nextFillCursor(5, 100, 0)).toBe(6);
    expect(nextFillCursor(5, 100, 0.4)).toBe(6);
  });
});

/** The prefilter on a device that cannot draw: it makes the textures and counts the calls. */
function fakePrefilter(device: GraphicsDevice): Prefilter & { readonly calls: Texture[] } {
  const calls: Texture[] = [];
  const make = (_: Texture, options: { readonly target?: Texture; readonly size?: number }) => {
    const texture =
      options.target ??
      new Texture(device, { width: options.size ?? 4, height: options.size ?? 4 });
    calls.push(texture);
    return texture;
  };
  return { generateLightingSource: make, generateAtlas: make, calls };
}

describe('the environment baker', () => {
  it('bakes at once when made, and a later bake over several steps into the same atlas', () => {
    const device = new NullGraphicsDevice(document.createElement('canvas'));
    const prefilter = fakePrefilter(device);
    const baker = new EnvironmentBaker(device, 8, SPEC, prefilter);
    expect(prefilter.calls).toHaveLength(2);
    const atlas = baker.atlas;
    expect(baker.busy).toBe(false);

    baker.start({ ...SPEC, intensity: 0.2 });
    expect(baker.busy).toBe(true);
    const total = 6 * 8 * 8;
    let steps = 0;
    while (!baker.step(total / 4)) steps += 1;
    expect(steps).toBe(3);
    expect(baker.busy).toBe(false);
    expect(baker.atlas).toBe(atlas);
    // The second bake prefiltered into the textures of the first.
    expect(prefilter.calls).toHaveLength(4);
    expect(prefilter.calls[3]).toBe(atlas);
    expect(baker.step()).toBe(false);

    baker.start(SPEC);
    baker.finish();
    expect(baker.busy).toBe(false);
    baker.destroy();
    device.destroy();
  });
});
