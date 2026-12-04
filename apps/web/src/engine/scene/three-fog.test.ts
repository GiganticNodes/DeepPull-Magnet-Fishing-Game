import { NullGraphicsDevice, SHADERLANGUAGE_GLSL, ShaderChunks } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { THREE_END_PS, THREE_FOG_PS, installThreeFog } from './three-fog.ts';

describe('installThreeFog', () => {
  it('puts the smoothstep fade and the fog after tone mapping into the device chunks', () => {
    const device = new NullGraphicsDevice({ width: 1, height: 1 });
    installThreeFog(device);
    const chunks = ShaderChunks.get(device, SHADERLANGUAGE_GLSL);
    expect(chunks.get('fogPS')).toBe(THREE_FOG_PS);
    expect(chunks.get('endPS')).toBe(THREE_END_PS);
  });

  it('fades with smoothstep and mixes the fog color after gamma, in sRGB', () => {
    expect(THREE_FOG_PS).toContain('1.0 - smoothstep(fog_start, fog_end, depth)');
    const toneMap = THREE_END_PS.indexOf('toneMap(');
    const gamma = THREE_END_PS.indexOf('gammaCorrectOutput(gl_FragColor.rgb)');
    const fog = THREE_END_PS.indexOf('gammaCorrectOutput(fog_color)');
    expect(toneMap).toBeGreaterThan(-1);
    expect(gamma).toBeGreaterThan(toneMap);
    expect(fog).toBeGreaterThan(gamma);
  });
});
