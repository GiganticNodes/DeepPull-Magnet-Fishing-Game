import { AnimCurve, AnimData, AnimTrack, GraphNode, INTERPOLATION_LINEAR } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { SlotClips, evaluatorWeights, fadePresences } from './slot-clips.ts';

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

function model(): { readonly root: GraphNode; readonly hips: GraphNode } {
  const root = new GraphNode('Scene');
  const hips = new GraphNode('mixamorig:Hips');
  root.addChild(hips);
  return { root, hips };
}

function x(hips: GraphNode): number {
  return hips.getLocalPosition().x;
}

describe('evaluator weights', () => {
  it('gives each clip its share of the running total', () => {
    // 0.25 and 0.75: the first sets the pose, the second is mixed in by 0.75 / 1.
    expect(evaluatorWeights([0.25, 0.75])).toEqual([1, 0.75]);
    expect(evaluatorWeights([0, 1, 0])).toEqual([0, 1, 0]);
    const thirds = evaluatorWeights([1, 1, 1]);
    expect(thirds[0]).toBeCloseTo(1);
    expect(thirds[1]).toBeCloseTo(0.5);
    expect(thirds[2]).toBeCloseTo(1 / 3);
  });

  it('normalizes and leaves nothing to blend without weight', () => {
    expect(evaluatorWeights([2, 2])).toEqual([1, 0.5]);
    expect(evaluatorWeights([0, 0])).toEqual([0, 0]);
    expect(evaluatorWeights([-1, 1])).toEqual([0, 1]);
  });
});

describe('fade presences', () => {
  it('moves the playing clip in and the others out over the fade', () => {
    const presences = new Map([
      ['idle', 1],
      ['talk', 0],
    ]);
    fadePresences(presences, 'talk', 0.1, 0.4);
    expect(presences.get('idle')).toBeCloseTo(0.75);
    expect(presences.get('talk')).toBeCloseTo(0.25);
    fadePresences(presences, 'talk', 1, 0.4);
    expect(presences.has('idle')).toBe(false);
    expect(presences.get('talk')).toBe(1);
  });

  it('switches at once without a fade', () => {
    const presences = new Map([
      ['idle', 1],
      ['talk', 0],
    ]);
    fadePresences(presences, 'talk', 0, 0);
    expect([...presences]).toEqual([['talk', 1]]);
  });
});

describe('slot clips', () => {
  it('idles from the first frame', () => {
    const { root, hips } = model();
    const clips = new SlotClips(root, [track('idle', 1, 0, 1), track('talk', 1, 5, 5)]);
    expect(clips.current).toBe('idle');
    clips.update(0.5);
    expect(x(hips)).toBeCloseTo(0.5, 5);
  });

  it('starts the loops at the given phase, so copies are not in step', () => {
    const first = model();
    const second = model();
    const a = new SlotClips(first.root, [track('idle', 2, 0, 2)], { phase: 0.1 });
    const b = new SlotClips(second.root, [track('idle', 2, 0, 2)], { phase: 0.6 });
    a.update(0);
    b.update(0);
    expect(x(first.hips)).toBeCloseTo(0.2, 5);
    expect(x(second.hips)).toBeCloseTo(1.2, 5);
  });

  it('leaves a model without an idle alone until a clip is asked for', () => {
    const { root, hips } = model();
    hips.setLocalPosition(7, 0, 0);
    const clips = new SlotClips(root, [track('deploy', 1, 0, 1)]);
    expect(clips.current).toBeUndefined();
    clips.update(0.5);
    expect(x(hips)).toBe(7);
  });

  it('cross-fades into a clip from its start and back', () => {
    const { root, hips } = model();
    const clips = new SlotClips(root, [track('idle', 1, 0, 0), track('talk', 1, 4, 4)]);
    clips.update(0.1);
    expect(clips.play('talk', 0.4)).toBe(true);
    clips.update(0.2);
    // Halfway through the fade: the average of 0 and 4.
    expect(x(hips)).toBeCloseTo(2, 5);
    clips.update(0.3);
    expect(x(hips)).toBeCloseTo(4, 5);
    clips.play('idle', 0.4);
    clips.update(0.4);
    expect(x(hips)).toBeCloseTo(0, 5);
  });

  it('refuses a clip the model lacks', () => {
    const { root } = model();
    const clips = new SlotClips(root, [track('idle', 1, 0, 0)]);
    expect(clips.play('weigh')).toBe(false);
    expect(clips.playAt('weigh', 1)).toBe(false);
    expect(clips.current).toBe('idle');
  });

  it('poses a held clip at the time of an outside clock', () => {
    const { root, hips } = model();
    const clips = new SlotClips(root, [track('idle', 1, 0, 0), track('weigh', 5, 0, 5)]);
    clips.playAt('weigh', 2.5, 0);
    clips.update(1);
    // The update does not run a held clip on: it stays where the clock put it.
    expect(x(hips)).toBeCloseTo(2.5, 5);
    clips.playAt('weigh', 4, 0);
    clips.update(0.016);
    expect(x(hips)).toBeCloseTo(4, 5);
  });

  it('holds the pose while paused', () => {
    const { root, hips } = model();
    const clips = new SlotClips(root, [track('idle', 1, 0, 1)]);
    clips.update(0.25);
    clips.paused = true;
    clips.update(0.5);
    expect(x(hips)).toBeCloseTo(0.25, 5);
  });
});
