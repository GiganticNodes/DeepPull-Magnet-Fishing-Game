import { describe, expect, it } from 'vitest';

import { WebglUnavailableError } from '../engine/host/webgl-support.ts';
import { WORLD_FAILURE_TEXT, reloadsPage, worldFailureOf } from './world-failure.ts';

describe('why the 3D world is not shown (bug 149)', () => {
  it('tells a browser without WebGL 2 from a world that did not load or crashed', () => {
    expect(worldFailureOf(new WebglUnavailableError())).toBe('unsupported');
    expect(
      worldFailureOf(
        new SyntaxError(
          "The requested module '/src/systems/input/space-key.ts?t=1' does not provide an export named 'spaceAction'",
        ),
      ),
    ).toBe('module');
    expect(
      worldFailureOf(new TypeError('Failed to fetch dynamically imported module: /src/x.tsx')),
    ).toBe('module');
    expect(worldFailureOf(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(
      'crash',
    );
    expect(worldFailureOf('thrown text')).toBe('crash');
  });

  it('reloads the page only where a new world in place cannot help', () => {
    expect(reloadsPage('module')).toBe(true);
    expect(reloadsPage('unsupported')).toBe(true);
    expect(reloadsPage('crash')).toBe(false);
    expect(reloadsPage('context')).toBe(false);
  });

  it('has one short line per failure, without an em dash', () => {
    for (const text of Object.values(WORLD_FAILURE_TEXT)) {
      expect(text.length).toBeGreaterThan(0);
      expect(text.length).toBeLessThan(80);
      expect(text).not.toContain(String.fromCharCode(0x2014));
    }
  });
});
