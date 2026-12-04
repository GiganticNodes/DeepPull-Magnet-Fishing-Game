import { MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';

import { createHoledMaterial, insideGroundHoles, openGroundHole } from './ground-holes.ts';

describe('ground holes', () => {
  it('leave the terrain out inside a location disc while it is open', () => {
    expect(insideGroundHoles(100, 0)).toBe(false);
    const close = openGroundHole('test:disc', { kind: 'disc', x: 100, z: 0, radius: 75 });
    expect(insideGroundHoles(100, 0)).toBe(true);
    expect(insideGroundHoles(174, 0)).toBe(true);
    expect(insideGroundHoles(176, 0)).toBe(false);
    close();
    expect(insideGroundHoles(100, 0)).toBe(false);
  });

  it('leave it out along a channel strip in the strip frame', () => {
    // Heading 0 faces +Z: across runs to -X, toward to +Z.
    const close = openGroundHole('test:strip', {
      kind: 'strip',
      x: 0,
      z: 0,
      heading: 0,
      across: [-400, 400],
      toward: [-3, 3],
    });
    expect(insideGroundHoles(-300, 2)).toBe(true);
    expect(insideGroundHoles(300, -2.9)).toBe(true);
    expect(insideGroundHoles(0, 3.5)).toBe(false);
    expect(insideGroundHoles(-401, 0)).toBe(false);
    close();
    expect(insideGroundHoles(-300, 2)).toBe(false);
  });

  it('keep the newest hole of an id, and a stale close does not remove it', () => {
    const first = openGroundHole('test:same', { kind: 'disc', x: 0, z: 500, radius: 10 });
    const second = openGroundHole('test:same', { kind: 'disc', x: 0, z: 600, radius: 10 });
    first();
    expect(insideGroundHoles(0, 600)).toBe(true);
    expect(insideGroundHoles(0, 500)).toBe(false);
    second();
    expect(insideGroundHoles(0, 600)).toBe(false);
  });

  it('give copies of a material one shared program', () => {
    const material = createHoledMaterial(new MeshStandardMaterial({ vertexColors: true }));
    expect(material.vertexColors).toBe(true);
    expect(material.customProgramCacheKey()).toBe('deeppull-ground-holes');
  });
});
