import { AnimationClip, Bone, Group, NumberKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';

import { PlayerAnimator } from './player-animator.ts';

/** A clip that moves the test bone along X to `x` over one second. */
function clip(name: string, x: number, userData: Record<string, unknown> = {}): AnimationClip {
  const made = new AnimationClip(name, 1, [
    new NumberKeyframeTrack('mixamorigHips.position[x]', [0, 1], [x, x]),
  ]);
  made.userData = userData;
  return made;
}

function model(): { readonly root: Group; readonly hips: Bone } {
  const root = new Group();
  const hips = new Bone();
  hips.name = 'mixamorigHips';
  root.add(hips);
  return { root, hips };
}

describe('player animator', () => {
  it('reads the walk speed from the extras of the walk clip', () => {
    const { root } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0), clip('walk', 1, { speed: 1.4 })]);
    expect(animator.walkClipSpeed).toBe(1.4);
    const fallback = new PlayerAnimator(root, [clip('walk', 1)]);
    expect(fallback.walkClipSpeed).toBe(1.4);
  });

  it('ignores clips that are not player clips', () => {
    const { root } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0), clip('Armature|Take 001', 5)]);
    expect(animator.has('idle')).toBe(true);
    expect(animator.has('walk')).toBe(false);
  });

  it('cross-fades from one clip to the next', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0), clip('walk', 1)]);
    animator.play('idle', 0.25);
    animator.update(0.1);
    expect(hips.position.x).toBeCloseTo(0, 6);
    animator.play('walk', 0.5);
    expect(animator.current).toBe('walk');
    animator.update(0.25);
    // Halfway through the fade.
    expect(hips.position.x).toBeGreaterThan(0.2);
    expect(hips.position.x).toBeLessThan(0.8);
    animator.update(0.5);
    expect(hips.position.x).toBeCloseTo(1, 6);
  });

  it('blends the walk into the jog by the ground speed', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [
      clip('idle', 0),
      clip('walk', 1, { speed: 1.4 }),
      clip('jog', 3, { speed: 3.4 }),
    ]);
    expect(animator.jogClipSpeed).toBe(3.4);
    animator.play('walk', 0);
    animator.setGait(1);
    animator.update(0.016);
    expect(hips.position.x).toBeCloseTo(1, 6);
    animator.setGait(2.4);
    animator.update(0.016);
    // Halfway between the walk and the jog, never pulled toward the rest pose.
    expect(hips.position.x).toBeCloseTo(2, 6);
    animator.setGait(3.4);
    animator.update(0.016);
    expect(hips.position.x).toBeCloseTo(3, 6);
  });

  it('keeps the walk and the jog at one gait phase', () => {
    const { root, hips } = model();
    const ramp = (name: string, length: number) =>
      new AnimationClip(name, length, [
        new NumberKeyframeTrack('mixamorigHips.position[x]', [0, length], [0, 1]),
      ]);
    const animator = new PlayerAnimator(root, [ramp('walk', 32 / 30), ramp('jog', 22 / 30)]);
    animator.play('walk', 0);
    animator.setGait(3.4);
    animator.update(0.2);
    // Both clips sit at the same share of their cycle, so the blend is that share.
    const phase = hips.position.x;
    expect(phase).toBeGreaterThan(0);
    animator.setGait(2.4);
    animator.update(0);
    expect(hips.position.x).toBeCloseTo(phase, 6);
  });

  it('plays the walk alone for a model without a jog', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0), clip('walk', 1)]);
    expect(animator.jogClipSpeed).toBeUndefined();
    animator.play('jog', 0);
    expect(animator.current).toBe('walk');
    animator.setGait(3.4);
    animator.update(0.016);
    expect(animator.jogShare).toBe(0);
    expect(hips.position.x).toBeCloseTo(1, 6);
  });

  it('plays again after a dispose, as a remount in development reuses the animator', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0.3), clip('walk', 1)]);
    animator.play('idle', 0.25);
    animator.update(0.016);
    animator.dispose();
    animator.play('walk', 0.25);
    animator.update(0.016);
    expect(animator.current).toBe('walk');
    expect(hips.position.x).toBeCloseTo(1, 6);
  });

  it('plays idle for a clip the model lacks', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0.3)]);
    animator.play('crane', 0.25);
    expect(animator.current).toBe('idle');
    animator.update(0.1);
    expect(hips.position.x).toBeCloseTo(0.3, 6);
  });
});
