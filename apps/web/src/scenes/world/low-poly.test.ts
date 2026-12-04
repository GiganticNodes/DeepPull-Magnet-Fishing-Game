import { Mat4, Quat, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { linearOf } from '../../systems/terrain/colors.ts';
import { SHAPES, buildParts, mergeParts, standing, transformParts } from './low-poly.ts';

/** Triangle counts of three's primitives with the same parameters. */
const TRIANGLES: Readonly<Record<keyof typeof SHAPES, number>> = {
  box: 12,
  prism: 24,
  post: 20,
  sliver: 12,
  stick: 6,
  disc: 48,
  cone: 12,
  spire: 6,
  pyramid: 6,
  wedge: 8,
  blob: 20,
  stone: 36,
  gem: 8,
};

describe('low poly shapes', () => {
  it('have the faces of three primitives of the same parameters', () => {
    for (const [name, triangles] of Object.entries(TRIANGLES)) {
      expect(SHAPES[name as keyof typeof SHAPES].length, name).toBe(triangles * 9);
    }
  });

  it('are 1 meter across around the origin; polyhedra have every corner on the sphere', () => {
    for (const name of ['blob', 'stone', 'gem'] as const) {
      const positions = SHAPES[name];
      for (let at = 0; at < positions.length; at += 3) {
        const length = Math.hypot(
          positions[at] ?? 0,
          positions[at + 1] ?? 0,
          positions[at + 2] ?? 0,
        );
        expect(length).toBeCloseTo(0.5, 6);
      }
    }
    const box = SHAPES.box;
    expect(Math.max(...box)).toBe(0.5);
    expect(Math.min(...box)).toBe(-0.5);
  });

  it('face outward', () => {
    const part = buildParts([{ shape: 'stone', color: 0x808080 }]);
    for (let at = 0; at < part.positions.length; at += 9) {
      const cx =
        ((part.positions[at] ?? 0) +
          (part.positions[at + 3] ?? 0) +
          (part.positions[at + 6] ?? 0)) /
        3;
      const cy =
        ((part.positions[at + 1] ?? 0) +
          (part.positions[at + 4] ?? 0) +
          (part.positions[at + 7] ?? 0)) /
        3;
      const cz =
        ((part.positions[at + 2] ?? 0) +
          (part.positions[at + 5] ?? 0) +
          (part.positions[at + 8] ?? 0)) /
        3;
      const facing =
        cx * (part.normals[at] ?? 0) +
        cy * (part.normals[at + 1] ?? 0) +
        cz * (part.normals[at + 2] ?? 0);
      expect(facing).toBeGreaterThan(0);
    }
  });
});

describe('parts', () => {
  it('stand on their base, in their color, linear', () => {
    const post = buildParts([standing('box', 0x6b4f35, [1, 0, 2], [0.2, 3, 0.2])]);
    const ys = Array.from(post.positions).filter((_, index) => index % 3 === 1);
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    expect(Math.max(...ys)).toBeCloseTo(3, 6);
    const [r, g, b] = linearOf(0x6b4f35);
    expect(post.colors[0]).toBeCloseTo(r, 6);
    expect(post.colors[1]).toBeCloseTo(g, 6);
    expect(post.colors[2]).toBeCloseTo(b, 6);
  });

  it('jitter the same corner of every face the same way, so shapes stay closed', () => {
    const blob = buildParts([{ shape: 'blob', color: 0x4f7d3a, jitter: 0.2 }], { seed: 11 });
    const corners = new Set<string>();
    for (let at = 0; at < blob.positions.length; at += 3) {
      corners.add(
        [blob.positions[at], blob.positions[at + 1], blob.positions[at + 2]]
          .map((value) => (value ?? 0).toFixed(5))
          .join(','),
      );
    }
    // An icosahedron has 12 corners, shared by its 20 faces.
    expect(corners.size).toBe(12);
  });

  it('carry limb tags only when asked, and merge in order', () => {
    const plain = buildParts([{ shape: 'gem', color: 0xffffff }]);
    expect(plain.limbs).toBeUndefined();
    const legs = buildParts([{ shape: 'gem', color: 0xffffff, limb: 1 }], { withLimbs: true });
    expect(legs.limbs?.[0]).toBe(1);
    const merged = mergeParts([plain, legs]);
    expect(merged.positions.length).toBe(plain.positions.length * 2);
    expect(merged.limbs).toBeUndefined();
  });

  it('move with a matrix and keep their normals upright under a stretch', () => {
    const box = buildParts([{ shape: 'box', color: 0xffffff }]);
    const matrix = new Mat4().setTRS(new Vec3(10, 0, 0), new Quat(), new Vec3(4, 1, 1));
    const moved = transformParts(box, matrix);
    expect(Math.max(...Array.from(moved.positions).filter((_, index) => index % 3 === 0))).toBe(12);
    for (let at = 0; at < moved.normals.length; at += 3) {
      expect(
        Math.hypot(moved.normals[at] ?? 0, moved.normals[at + 1] ?? 0, moved.normals[at + 2] ?? 0),
      ).toBeCloseTo(1, 6);
    }
  });
});
