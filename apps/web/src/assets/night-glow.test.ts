import { readFileSync } from 'node:fs';
import path from 'node:path';

import { StandardMaterial, type Asset, type GraphicsDevice, type Texture } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  NIGHT_GLOW_UNIFORM,
  isNightLight,
  markNightLights,
  nightGlowChunk,
  setNightGlow,
} from './night-glow.ts';

/** PlayCanvas's own emission chunk, read from the installed engine. */
function engineChunk(): string {
  const file = path.resolve(
    import.meta.dirname,
    '../../node_modules/playcanvas/build/playcanvas/src/scene/shader-lib/glsl/chunks/standard/frag/emissive.js',
  );
  const text = readFileSync(file, 'utf8');
  const match = /=\s*`([\s\S]*)`;/.exec(text);
  if (match?.[1] === undefined) throw new Error('No chunk text in the engine file.');
  return match[1];
}

/** A device that only keeps its scope values. */
function fakeDevice(): { device: GraphicsDevice; values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  const device = {
    scope: {
      resolve: (name: string) => ({
        setValue: (value: unknown) => values.set(name, value),
      }),
    },
  } as unknown as GraphicsDevice;
  return { device, values };
}

describe('the night light chunk', () => {
  it("multiplies the engine's emission by the night uniform at the end of getEmission", () => {
    const base = engineChunk();
    const chunk = nightGlowChunk(base);
    expect(chunk.startsWith(`uniform float ${NIGHT_GLOW_UNIFORM};`)).toBe(true);
    const body = chunk.slice(chunk.indexOf('void getEmission()'));
    // The multiply comes after every term of the light (texture and vertex color included).
    expect(body.indexOf(`dEmission *= ${NIGHT_GLOW_UNIFORM};`)).toBeGreaterThan(
      body.lastIndexOf('#endif'),
    );
    expect(chunk.trimEnd().endsWith('}')).toBe(true);
  });

  it('refuses a chunk without one getEmission function', () => {
    expect(() => nightGlowChunk('void main() {}')).toThrow();
    expect(() => nightGlowChunk('')).toThrow();
  });
});

describe('the night lights of a model', () => {
  it('are the standard materials with an emissive texture', () => {
    const lit = new StandardMaterial();
    // A stand-in texture: the setter only keeps it.
    lit.emissiveMap = { name: 'night' } as unknown as Texture;
    expect(isNightLight(lit)).toBe(true);
    expect(isNightLight(new StandardMaterial())).toBe(false);
    expect(isNightLight({ emissiveMap: {} })).toBe(false);
  });

  it('leaves a model without them alone and sets the night uniform', () => {
    const { device, values } = fakeDevice();
    const plain = { resource: new StandardMaterial() } as unknown as Asset<'material'>;
    expect(markNightLights(device, { materials: [plain] })).toBe(0);
    setNightGlow(device, 1.6);
    expect(values.get(NIGHT_GLOW_UNIFORM)).toBe(1.6);
    setNightGlow(device, Number.NaN);
    expect(values.get(NIGHT_GLOW_UNIFORM)).toBe(0);
    setNightGlow(device, -1);
    expect(values.get(NIGHT_GLOW_UNIFORM)).toBe(0);
  });
});
