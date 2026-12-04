import { NullGraphicsDevice, StandardMaterial } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { SharedMaterial, resolveMaterial } from './shared-material.ts';

describe('SharedMaterial', () => {
  it('makes one material per graphics device and keeps it', () => {
    const world = new NullGraphicsDevice({ width: 1, height: 1 });
    const lake = new NullGraphicsDevice({ width: 1, height: 1 });
    let made = 0;
    const shared = new SharedMaterial('test', () => {
      made += 1;
      return new StandardMaterial();
    });
    expect(shared.peek(world)).toBeUndefined();
    const first = shared.get(world);
    expect(shared.get(world)).toBe(first);
    const other = shared.get(lake);
    expect(other).not.toBe(first);
    expect(made).toBe(2);
    expect(shared.peek(lake)).toBe(other);
  });

  it('resolves a plain material to itself and a shared one on the device', () => {
    const device = new NullGraphicsDevice({ width: 1, height: 1 });
    const plain = new StandardMaterial();
    expect(resolveMaterial(plain, device)).toBe(plain);
    const shared = new SharedMaterial('test', () => new StandardMaterial());
    expect(resolveMaterial(shared, device)).toBe(shared.get(device));
  });
});
