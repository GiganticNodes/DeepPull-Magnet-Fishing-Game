import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CLEAR_HTTP_CACHE_PATH, devCacheControl, isDependencyCachePath } from './dev-http-cache.ts';

const ROOT = 'E:\\Game\\apps\\web';

describe('the dependency files of the development server', () => {
  it('are the files of the cache inside the root', () => {
    const cache = 'E:\\Game\\apps\\web\\node_modules\\.vite';
    expect(isDependencyCachePath('/node_modules/.vite/deps/react.js', ROOT, cache)).toBe(true);
    expect(
      isDependencyCachePath('/node_modules/.vite/deps/react-DEXkrc7i.js', ROOT, `${cache}\\`),
    ).toBe(true);
    expect(isDependencyCachePath('/src/main.tsx', ROOT, cache)).toBe(false);
    expect(isDependencyCachePath('/node_modules/.vitest/x.js', ROOT, cache)).toBe(false);
  });

  it('are the /@fs/ files of a cache outside the root', () => {
    const cache = 'C:\\Temp\\vite-cache';
    expect(isDependencyCachePath('/@fs/C:/Temp/vite-cache/deps/react.js', ROOT, cache)).toBe(true);
    expect(isDependencyCachePath('/@fs/c:/temp/vite-cache/deps/react.js', ROOT, cache)).toBe(true);
    expect(isDependencyCachePath('/@fs/C:/Temp/other/deps/react.js', ROOT, cache)).toBe(false);
  });

  it('are revalidated on every load instead of being kept for a year', () => {
    expect(devCacheControl('max-age=31536000,immutable', true)).toBe('no-cache');
    expect(devCacheControl('no-cache', false)).toBe('no-cache');
  });

  it('are cleared at the address the boot guard of index.html calls', () => {
    const html = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'index.html'),
      'utf8',
    );
    expect(html).toContain(`var CLEAR_CACHE_PATH = '${CLEAR_HTTP_CACHE_PATH}';`);
  });
});
