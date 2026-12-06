import { describe, expect, it, vi } from 'vitest';

import { BufferCache, DECODED_AUDIO_CAP_BYTES, decodedBytes } from './buffer-cache.ts';

/** A decoded stand-in of `seconds` at 48 kHz in stereo. */
function decoded(seconds: number): AudioBuffer {
  return { length: seconds * 48_000, numberOfChannels: 2 } as unknown as AudioBuffer;
}

const MB = 1024 * 1024;

describe('decoded sound cache', () => {
  it('counts 32-bit samples per channel and frame', () => {
    expect(decodedBytes(decoded(1))).toBe(384_000);
    // Test fakes without sample data hold nothing.
    expect(decodedBytes({ duration: 3 } as unknown as AudioBuffer)).toBe(0);
    // Every shipped file decoded at once (about 1,360 s) would not fit: the cap bounds memory.
    expect(decodedBytes(decoded(1_360))).toBeGreaterThan(3 * DECODED_AUDIO_CAP_BYTES);
  });

  it('loads each file once on first use, and keeps a failed file failed', async () => {
    const load = vi.fn((path: string) =>
      path.endsWith('missing.mp3') ? Promise.reject(new Error('404')) : Promise.resolve(decoded(1)),
    );
    const cache = new BufferCache(load);
    expect(load).not.toHaveBeenCalled();
    const first = await cache.get('/a.mp3');
    expect(await cache.get('/a.mp3')).toBe(first);
    expect(await cache.get('/missing.mp3')).toBeUndefined();
    expect(await cache.get('/missing.mp3')).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(2);
    expect(cache.bytes).toBe(384_000);
  });

  it('lets the least recently used files go past the cap, never the newest', async () => {
    const load = vi.fn(() => Promise.resolve(decoded(10)));
    const tenSeconds = decodedBytes(decoded(10));
    const cache = new BufferCache(load, 2.5 * tenSeconds);
    await cache.get('/a.mp3');
    await cache.get('/b.mp3');
    // Using `a` again makes `b` the least recently used.
    await cache.get('/a.mp3');
    await cache.get('/c.mp3');
    expect(cache.paths()).toEqual(['/a.mp3', '/c.mp3']);
    expect(cache.bytes).toBe(2 * tenSeconds);
    // `b` is fetched and decoded again on its next use.
    await cache.get('/b.mp3');
    expect(load).toHaveBeenCalledTimes(4);
    expect(cache.paths()).toEqual(['/c.mp3', '/b.mp3']);
    // A single file over the cap still plays: the newest file never goes.
    const tiny = new BufferCache(load, MB);
    expect(await tiny.get('/big.mp3')).toBeDefined();
    expect(tiny.paths()).toEqual(['/big.mp3']);
  });
});
