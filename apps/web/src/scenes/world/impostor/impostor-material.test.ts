import { describe, expect, it } from 'vitest';

import { FADE_ALPHA_TEST_PS } from './fade-band.ts';
import {
  IMPOSTOR_CHUNKS,
  IMPOSTOR_EMISSIVE_CHUNKS,
  IMPOSTOR_GLOW,
  IMPOSTOR_TIME,
  IMPOSTOR_TIMED_TRANSFORM_VS,
  setImpostorGlow,
  setImpostorTime,
} from './impostor-material.ts';

/** The screen door's noise, as the GLSL of both sides of the crossfade spells it. */
const NOISE = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))';

describe('impostor material', () => {
  it('swaps only the chunks it needs, and no blend pass', () => {
    expect(Object.keys(IMPOSTOR_CHUNKS).sort()).toEqual([
      'aoPS',
      'diffusePS',
      'normalMapPS',
      'opacityPS',
      'transformCoreVS',
    ]);
  });

  it('crossfades through the same screen door as the near levels, on complementary sides', () => {
    const opacity = IMPOSTOR_CHUNKS.opacityPS ?? '';
    expect(opacity).toContain(NOISE);
    expect(FADE_ALPHA_TEST_PS).toContain(NOISE);
    // The impostor leaves the pixels at or above its fade, the near levels those below theirs;
    // the outgoing side of a timed tree dissolve (a negative door) keeps the others.
    expect(opacity).toContain(
      'if (vImpMisc.x >= 0.0 ? noise >= vImpMisc.x : noise < -1.0 - vImpMisc.x) discard;',
    );
    expect(FADE_ALPHA_TEST_PS).toContain('if (noise < vLodFade) discard;');
  });

  it('gives the near trees a timed dissolve instead of the distance fade', () => {
    const timed = IMPOSTOR_TIMED_TRANSFORM_VS;
    expect(timed).toContain('uniform float uImpostorFade;');
    expect(timed).toContain(
      'clamp((uImpostorTime.x - instance_line1.w) / max(uImpostorFade, 1e-3), 0.0, 1.0)',
    );
    // Incoming keeps the progress, outgoing carries -1 - progress, steady draws whole.
    expect(timed).toContain(
      'instance_line2.w > 0.5 ? doorProgress : (instance_line2.w < -0.5 ? -1.0 - doorProgress : 1.0)',
    );
    expect(timed).not.toContain('distanceOnGround');
    // An outgoing copy stays drawn at the start of its dissolve.
    expect(timed).toContain('step(1e-4, abs(fade))');
    // Everything else is the far trees' chunk.
    expect(timed).toContain('vImpWeights');
    expect(timed).toContain('instance_line3.w');
  });

  it('opens complementary doors on the two sides of a timed dissolve', () => {
    // The opacity test, in TypeScript: draws when it does not discard.
    const draws = (door: number, noise: number) => (door >= 0 ? noise < door : noise >= -1 - door);
    for (let progress = 0; progress <= 1; progress += 0.125) {
      for (let noise = 0; noise < 1; noise += 1 / 64) {
        expect(draws(progress, noise) !== draws(-1 - progress, noise)).toBe(true);
      }
    }
    // A steady copy draws everything; the buildings' fades in [0, 1] are unchanged.
    expect(draws(1, 0.999)).toBe(true);
    expect(draws(0.5, 0.5)).toBe(false);
  });

  it('reads the fade and the breeze phase from the rows `writeImpostorInstance` fills', () => {
    const transform = IMPOSTOR_CHUNKS.transformCoreVS ?? '';
    expect(transform).toContain(
      '(distanceOnGround - instance_line1.w) / max(abs(instance_line2.w), 1e-3)',
    );
    // A negative width grows the copy instead of opening its door (`impostorReveal`).
    expect(transform).toContain('float grows = 1.0 - step(0.0, instance_line2.w);');
    expect(transform).toContain('instance_line3.w');
    // The matrix is rebuilt without the spare row.
    expect(transform).toContain('vec4(instance_line1.xyz, 0.0)');
    expect(transform).toContain('vec4(instance_line4.xyz, 1.0)');
  });

  it('narrows both view blends the way `narrowBlend` does', () => {
    const transform = IMPOSTOR_CHUNKS.transformCoreVS ?? '';
    expect(transform).toContain(
      'clamp((weight - uImpostorEdge) / (1.0 - 2.0 * uImpostorEdge), 0.0, 1.0)',
    );
    expect(transform).toContain('float wa = impostorNarrow(fract(column));');
    expect(transform).toContain('float we = impostorNarrow(clamp(row - e0, 0.0, 1.0));');
  });

  it('moves the breeze of every impostor through one shared uniform', () => {
    setImpostorTime(12.5);
    expect(IMPOSTOR_TIME[0]).toBe(12.5);
  });

  it('blends the baked light of a lit building with its views, scaled by the night glow', () => {
    // Without an emissive atlas nothing samples one.
    expect(IMPOSTOR_CHUNKS.opacityPS).not.toContain('uImpostorEmissive');
    expect(IMPOSTOR_CHUNKS.emissivePS).toBeUndefined();
    const opacity = IMPOSTOR_EMISSIVE_CHUNKS.opacityPS ?? '';
    expect(opacity).toContain('uniform sampler2D uImpostorEmissive;');
    // The light uses the same views and shares as the albedo, so it sits on the same windows.
    expect(opacity).toContain('texture2D(uImpostorEmissive, at).rgb * share');
    expect(opacity).not.toContain('GLOW_');
    expect(IMPOSTOR_EMISSIVE_CHUNKS.emissivePS).toContain('impostorEmission * uImpostorGlow.x');
    setImpostorGlow(1.5);
    expect(IMPOSTOR_GLOW[0]).toBe(1.5);
    setImpostorGlow(0);
  });
});
