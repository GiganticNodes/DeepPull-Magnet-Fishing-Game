import { describe, expect, it } from 'vitest';

import { FADE_ALPHA_TEST_PS } from './fade-band.ts';
import { IMPOSTOR_CHUNKS, IMPOSTOR_TIME, setImpostorTime } from './impostor-material.ts';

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
    // The impostor leaves the pixels at or above its fade, the near levels those below theirs.
    expect(opacity).toContain('if (noise >= vImpMisc.x) discard;');
    expect(FADE_ALPHA_TEST_PS).toContain('if (noise < vLodFade) discard;');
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

  it('moves the breeze of every impostor through one shared uniform', () => {
    setImpostorTime(12.5);
    expect(IMPOSTOR_TIME[0]).toBe(12.5);
  });
});
