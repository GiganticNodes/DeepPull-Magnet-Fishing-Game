import { GraphNode, Vec3 } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { CHARACTER_POSES } from '../../entities/characters/roster.ts';
import { rightOf } from '../../entities/player/on-foot.ts';
import { useMerchantStore } from '../../state/merchant-store.ts';
import { forwardOf } from '../world-layout.ts';
import {
  SCALE_IN_MERCHANT_FRAME,
  WEIGH_FPS,
  WEIGH_FRAMES,
  WEIGH_SECONDS,
  counterScalePose,
  scaleClipAt,
  scaleOffsetInModel,
} from './counter-scale.ts';

describe('counter scale placement', () => {
  it('stands on the 0.900 m counter, 0.401 m in front of the merchant and 0.332 m to his right', () => {
    expect(SCALE_IN_MERCHANT_FRAME).toEqual({ x: -0.332, y: -0.401, z: 0.9 });
    // Blender (x right, -Y forward, Z up) to glTF (x, Y up, +Z forward).
    expect(scaleOffsetInModel()).toEqual({ x: -0.332, y: 0.9, z: 0.401 });
  });

  it('turns with the merchant like a child of his model', () => {
    for (const heading of [0, 0.7, Math.PI / 2, -2.4, Math.PI]) {
      const merchant = { x: 12.5, z: -40, heading };
      const pose = counterScalePose(merchant, 0.2);
      const model = new GraphNode();
      model.setLocalPosition(merchant.x, 0.2, merchant.z);
      model.setLocalEulerAngles(0, (heading * 180) / Math.PI, 0);
      const offset = scaleOffsetInModel();
      const expected = model
        .getWorldTransform()
        .transformPoint(new Vec3(offset.x, offset.y, offset.z), new Vec3());
      // PlayCanvas matrices hold 32 bit floats: the reference is good to about 1e-6.
      expect(pose.x, `heading ${heading}`).toBeCloseTo(expected.x, 5);
      expect(pose.y).toBeCloseTo(expected.y, 5);
      expect(pose.z).toBeCloseTo(expected.z, 5);
      // No turn of its own in the merchant's frame.
      expect(pose.heading).toBe(heading);
    }
  });

  it('puts the scale in front of the merchant and to his right at his counter in Town', () => {
    const merchant = CHARACTER_POSES.merchant;
    const pose = counterScalePose(merchant);
    const dx = pose.x - merchant.x;
    const dz = pose.z - merchant.z;
    const forward = forwardOf(merchant.heading);
    const right = rightOf(merchant.heading);
    expect(dx * forward.x + dz * forward.z).toBeCloseTo(0.401, 10);
    expect(dx * right.x + dz * right.z).toBeCloseTo(0.332, 10);
    expect(pose.y).toBeCloseTo(0.9, 10);
  });
});

describe('needle clip', () => {
  it('lasts the 151 frames at 30 fps of the merchant weigh', () => {
    expect(WEIGH_FRAMES).toBe(151);
    expect(WEIGH_FPS).toBe(30);
    expect(WEIGH_SECONDS).toBeCloseTo(5, 10);
  });

  it('rests without a weigh', () => {
    expect(scaleClipAt(undefined, 100)).toEqual({ clip: 'idle' });
  });

  it('weighs at the merchant time while his weigh lasts, then rests', () => {
    expect(scaleClipAt(10, 9.9)).toEqual({ clip: 'idle' });
    expect(scaleClipAt(10, 10)).toEqual({ clip: 'weigh', time: 0 });
    const middle = scaleClipAt(10, 12.5);
    expect(middle.clip).toBe('weigh');
    expect(middle.clip === 'weigh' ? middle.time : Number.NaN).toBeCloseTo(2.5, 10);
    expect(scaleClipAt(10, 10 + WEIGH_SECONDS)).toEqual({ clip: 'idle' });
  });

  it('starts a weigh through the merchant store', () => {
    useMerchantStore.getState().startWeigh(42);
    expect(useMerchantStore.getState().weighStartedAt).toBe(42);
    expect(scaleClipAt(useMerchantStore.getState().weighStartedAt, 43)).toEqual({
      clip: 'weigh',
      time: 1,
    });
  });
});
