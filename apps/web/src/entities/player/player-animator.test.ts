import { AnimCurve, AnimData, AnimTrack, GraphNode, INTERPOLATION_LINEAR } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { modelAnimations, type LoadedModel } from '../../assets/loaders.ts';
import { PlayerAnimator, type PlayerClipSource } from './player-animator.ts';

/** A track that moves the test bone along X from `from` to `to` over `length` seconds. */
function track(name: string, length: number, from: number, to: number): AnimTrack {
  return new AnimTrack(
    name,
    length,
    [new AnimData(1, [0, length])],
    [new AnimData(3, [from, 0, 0, to, 0, 0])],
    [
      new AnimCurve(
        [{ entityPath: ['mixamorig:Hips'], component: 'graph', propertyPath: ['localPosition'] }],
        0,
        0,
        INTERPOLATION_LINEAR,
      ),
    ],
  );
}

/** A clip that holds the test bone at `x` for one second, with the extras of its animation. */
function clip(name: string, x: number, extras: Record<string, unknown> = {}): PlayerClipSource {
  return { track: track(name, 1, x, x), extras };
}

function model(): { readonly root: GraphNode; readonly hips: GraphNode } {
  const root = new GraphNode('Scene');
  const hips = new GraphNode('mixamorig:Hips');
  root.addChild(hips);
  return { root, hips };
}

/** Where the test bone stands along X. */
function x(hips: GraphNode): number {
  return hips.getLocalPosition().x;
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
    expect(x(hips)).toBeCloseTo(0, 6);
    animator.play('walk', 0.5);
    expect(animator.current).toBe('walk');
    animator.update(0.25);
    // Halfway through the fade.
    expect(x(hips)).toBeGreaterThan(0.2);
    expect(x(hips)).toBeLessThan(0.8);
    animator.update(0.5);
    expect(x(hips)).toBeCloseTo(1, 6);
  });

  it('blends three clips as their weighted average', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0), clip('cast', 3), clip('reel', 6)]);
    animator.play('idle', 0);
    animator.update(0.016);
    animator.play('cast', 1);
    animator.update(0.25);
    animator.play('reel', 1);
    animator.update(0.1);
    // Presence: idle 0.65, cast 0.15, reel 0.1, normalized over 0.9.
    expect(x(hips)).toBeCloseTo((0 * 0.65 + 3 * 0.15 + 6 * 0.1) / 0.9, 5);
  });

  it('holds a clip at the time the caller seeks, until it starts again', () => {
    const { root, hips } = model();
    const enter: PlayerClipSource = { track: track('enter_vehicle', 1, 0, 2), extras: {} };
    const animator = new PlayerAnimator(root, [clip('idle', 0), enter]);
    animator.play('enter_vehicle', 0);
    animator.seek('enter_vehicle', 0.25);
    animator.update(0.5);
    expect(x(hips)).toBeCloseTo(0.5, 6);
    animator.seek('enter_vehicle', 0.75);
    animator.update(0.5);
    expect(x(hips)).toBeCloseTo(1.5, 6);
    animator.seek('enter_vehicle', 5);
    animator.update(0.016);
    expect(x(hips)).toBeCloseTo(2, 6);
    animator.play('idle', 0);
    animator.play('enter_vehicle', 0);
    animator.update(0.5);
    expect(x(hips)).toBeCloseTo(1, 6);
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
    expect(x(hips)).toBeCloseTo(1, 6);
    animator.setGait(2.4);
    animator.update(0.016);
    // Halfway between the walk and the jog, never pulled toward the rest pose.
    expect(x(hips)).toBeCloseTo(2, 6);
    animator.setGait(3.4);
    animator.update(0.016);
    expect(x(hips)).toBeCloseTo(3, 6);
  });

  it('keeps the walk and the jog at one gait phase', () => {
    const { root, hips } = model();
    const ramp = (name: string, length: number): PlayerClipSource => ({
      track: track(name, length, 0, 1),
    });
    const animator = new PlayerAnimator(root, [ramp('walk', 32 / 30), ramp('jog', 22 / 30)]);
    animator.play('walk', 0);
    animator.setGait(3.4);
    animator.update(0.2);
    // Both clips sit at the same share of their cycle, so the blend is that share.
    const phase = x(hips);
    expect(phase).toBeGreaterThan(0);
    animator.setGait(2.4);
    animator.update(0);
    expect(x(hips)).toBeCloseTo(phase, 6);
  });

  it('poses the gait by the phase, never by the clock', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [
      { track: track('walk', 1, 0, 1), extras: { speed: 1.4 } },
    ]);
    animator.play('walk', 0);
    // Standing still in the walk: the phase does not move, whatever time passes.
    animator.setGait(0);
    animator.update(0.3);
    expect(x(hips)).toBeCloseTo(0, 6);
    // At the clip's own speed one stride (1.4 m) takes one cycle of the clip.
    animator.setGait(1.4);
    animator.update(0.25);
    expect(x(hips)).toBeCloseTo(0.25, 6);
  });

  it('holds the stride while the gait is held (a running jump in the air), then runs on', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [
      { track: track('walk', 1, 0, 1), extras: { speed: 1.4 } },
    ]);
    animator.play('walk', 0);
    animator.setGait(1.4);
    animator.update(0.25);
    animator.holdGait(true);
    animator.update(0.4);
    expect(x(hips)).toBeCloseTo(0.25, 6);
    animator.holdGait(false);
    animator.update(0.25);
    expect(x(hips)).toBeCloseTo(0.5, 6);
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
    expect(x(hips)).toBeCloseTo(1, 6);
  });

  it('holds the cast, which plays once, on its last frame', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [{ track: track('cast', 1, 0, 1) }]);
    animator.play('cast', 0);
    animator.update(0.5);
    expect(x(hips)).toBeCloseTo(0.5, 6);
    animator.update(2);
    expect(x(hips)).toBeCloseTo(1, 6);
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
    expect(x(hips)).toBeCloseTo(1, 6);
  });

  it('plays idle for a clip the model lacks', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [clip('idle', 0.3)]);
    animator.play('crane', 0.25);
    expect(animator.current).toBe('idle');
    animator.update(0.1);
    expect(x(hips)).toBeCloseTo(0.3, 6);
  });

  it('holds the idle pose when its time scale is zero', () => {
    const { root, hips } = model();
    const animator = new PlayerAnimator(root, [{ track: track('idle', 1, 0, 1) }]);
    animator.play('idle', 0);
    animator.update(0.25);
    animator.setTimeScale('idle', 0);
    animator.update(0.5);
    expect(x(hips)).toBeCloseTo(0.25, 6);
  });

  it('reads the tracks of a loaded model with the extras of their glTF animations', () => {
    const walk = track('walk', 1, 0, 1);
    const idle = track('idle', 1, 0, 0);
    const container = {
      animations: [{ resource: idle }, { resource: walk }, { resource: undefined }],
      data: { gltf: { animations: [{ name: 'idle' }, { name: 'walk', extras: { speed: 1.6 } }] } },
    } as unknown as LoadedModel;
    const sources = modelAnimations(container);
    expect(sources.map((source) => source.track)).toEqual([idle, walk]);
    expect(new PlayerAnimator(new GraphNode(), sources).walkClipSpeed).toBe(1.6);
    // Without the raw glTF the gait keeps its documented speed.
    const bare = { animations: [{ resource: walk }] } as unknown as LoadedModel;
    expect(new PlayerAnimator(new GraphNode(), modelAnimations(bare)).walkClipSpeed).toBe(1.4);
  });
});
