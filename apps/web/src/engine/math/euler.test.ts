import { Quat, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { quatFromEuler, type EulerOrder } from './euler.ts';
import { RAD_TO_DEG } from './scalar.ts';

const X = new Vec3(1, 0, 0);
const Y = new Vec3(0, 1, 0);
const Z = new Vec3(0, 0, 1);

/** The intrinsic rotation of an order, composed from rotations about single axes. */
function composed(x: number, y: number, z: number, order: EulerOrder): Quat {
  const about = { X: [X, x], Y: [Y, y], Z: [Z, z] } as const;
  const result = new Quat();
  for (const axis of order) {
    const [direction, angle] = about[axis as 'X' | 'Y' | 'Z'];
    result.mul(new Quat().setFromAxisAngle(direction, angle * RAD_TO_DEG));
  }
  return result;
}

/** True when two quaternions turn the same way (q and -q are one rotation). */
function sameRotation(a: Quat, b: { x: number; y: number; z: number; w: number }): boolean {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  return Math.abs(Math.abs(dot) - 1) < 1e-9;
}

describe('quatFromEuler', () => {
  const angles = [0.3, -1.1, 2.2] as const;

  it('matches three for every order', () => {
    for (const order of ['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY'] as const) {
      const expected = composed(...angles, order);
      const actual = quatFromEuler({ x: 0, y: 0, z: 0, w: 1 }, ...angles, order);
      expect(sameRotation(expected, actual), order).toBe(true);
    }
  });

  it("defaults to three's XYZ, which PlayCanvas's own Euler angles are not", () => {
    const three = quatFromEuler(new Quat(), ...angles);
    const playcanvas = new Quat().setFromEulerAngles(
      angles[0] * RAD_TO_DEG,
      angles[1] * RAD_TO_DEG,
      angles[2] * RAD_TO_DEG,
    );
    expect(sameRotation(three, composed(...angles, 'XYZ'))).toBe(true);
    expect(sameRotation(playcanvas, three)).toBe(false);
    // PlayCanvas's degrees equal three's order ZYX.
    expect(sameRotation(playcanvas, quatFromEuler(new Quat(), ...angles, 'ZYX'))).toBe(true);
  });
});
