import { describe, expect, it } from 'vitest';

import { basisTranscoderUrls, transcoderWorkers } from './decoder-urls.ts';

describe('decoder URLs', () => {
  it('put the transcoder below the base of the site', () => {
    expect(basisTranscoderUrls('/')).toEqual({
      glueUrl: '/basis/basis_transcoder.js',
      wasmUrl: '/basis/basis_transcoder.wasm',
    });
    expect(basisTranscoderUrls('/game').glueUrl).toBe('/game/basis/basis_transcoder.js');
    expect(basisTranscoderUrls('/game/').wasmUrl).toBe('/game/basis/basis_transcoder.wasm');
  });

  it('use half the cores for transcoding, between one and four workers', () => {
    expect(transcoderWorkers(undefined)).toBe(1);
    expect(transcoderWorkers(1)).toBe(1);
    expect(transcoderWorkers(6)).toBe(3);
    expect(transcoderWorkers(32)).toBe(4);
    expect(transcoderWorkers(Number.NaN)).toBe(1);
  });
});
