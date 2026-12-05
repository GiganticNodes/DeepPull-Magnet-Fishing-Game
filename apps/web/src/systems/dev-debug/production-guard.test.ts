import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { DEV_ONLY_MARKERS, devOnlyMarkersIn } from './production-guard.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every source file of the web app, tests left out. */
function sources(directory: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(directory)) {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) files.push(...sources(full));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(full);
  }
  return files;
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join('/');

describe('the development debug API stays out of production builds', () => {
  it('finds the development markers in code', () => {
    expect(devOnlyMarkersIn('window.__deepPullDebug = api')).toEqual(['__deepPullDebug']);
    expect(devOnlyMarkersIn('const shipped = 1;')).toEqual([]);
  });

  it('is reached only through the lazy import WorldCanvas makes in development builds', () => {
    const importers = sources(SRC).filter((file) =>
      /from '[./]*(?:scenes\/)?DevDebug\.tsx'|import\('\.\/DevDebug\.tsx'\)/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(importers.map(relative)).toEqual(['scenes/WorldCanvas.tsx']);
    const canvas = readFileSync(path.join(SRC, 'scenes', 'WorldCanvas.tsx'), 'utf8');
    expect(canvas).toMatch(
      /const DevDebug = import\.meta\.env\.DEV\s*\?\s*lazy\(\(\) => import\('\.\/DevDebug\.tsx'\)/,
    );
  });

  it('keeps its modules out of every other import path', () => {
    const allowed = new Set(['scenes/DevDebug.tsx']);
    const leaks = sources(SRC)
      .filter((file) => !relative(file).startsWith('systems/dev-debug/'))
      .filter((file) => !allowed.has(relative(file)))
      .filter((file) => {
        const code = readFileSync(file, 'utf8');
        return /from '[^']*dev-debug\/(?!production-guard)[^']*'/.test(code);
      })
      .map(relative);
    expect(leaks).toEqual([]);
  });

  it('names its markers only inside the development modules', () => {
    const outside = sources(SRC)
      .filter((file) => !relative(file).startsWith('systems/dev-debug/'))
      .filter((file) => relative(file) !== 'scenes/DevDebug.tsx')
      .filter((file) => devOnlyMarkersIn(readFileSync(file, 'utf8')).length > 0)
      .map(relative);
    expect(outside).toEqual([]);
    expect(DEV_ONLY_MARKERS.length).toBeGreaterThan(0);
  });
});
