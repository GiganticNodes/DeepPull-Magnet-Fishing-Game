import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { glbClip, type ClipPoser } from '../../assets/glb-pose.ts';
import { modelSlotOf } from '../../assets/manifest.ts';
import { BOB_HERTZ, SWIM_WATERLINE_METERS, floatHeight } from './water-state.ts';

/**
 * A swimmer floats as a real one does, read on the shipped player model: the root rides
 * `floatHeight` under the surface, and every frame of the swim clips puts the head out of the
 * water, the water line at the shoulders and the upper chest, and the hips and the legs under it.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');
const player = modelSlotOf('player');

/** The bands, in meters from the water line (positive above it). */
const HEAD_ABOVE = 0.03;
const SHOULDER_BAND: readonly [number, number] = [-0.15, 0.05];
const HIPS_UNDER = -0.2;
// The ankles: the crawl's flutter kick churns just under the surface, the shoes kept under it.
const FEET_UNDER = -0.08;
const FRAME_SECONDS = 1 / 30;

const joint = (name: string) => `mixamorig:${name}`;

describe.skipIf(!player.available)('a swimmer in the water', () => {
  const clips = new Map<string, ClipPoser>();

  beforeAll(async () => {
    const file = readFileSync(path.join(PUBLIC, player.path));
    for (const name of ['swim_idle', 'swim', 'swim_fast'])
      clips.set(name, await glbClip(file, name));
  });

  it.each(['swim_idle', 'swim', 'swim_fast'])(
    'keeps the water line between the chin and the upper chest in %s',
    (name) => {
      const clip = clips.get(name);
      expect(clip).toBeDefined();
      if (clip === undefined) return;
      const level = -0.5;
      const misses: string[] = [];
      for (let seconds = 0; seconds <= clip.duration + 1e-6; seconds += FRAME_SECONDS) {
        // Across the bob's whole cycle: the clip's time and the float's are not in step.
        const bob = seconds * (1 / BOB_HERTZ / clip.duration);
        const root = floatHeight(level, bob);
        const pose = clip.pose(seconds);
        const above = (bone: string) => root + (pose.get(joint(bone))?.y ?? Number.NaN) - level;
        const frame = `${name} at ${seconds.toFixed(2)} s`;
        if (!(above('Head') >= HEAD_ABOVE)) misses.push(`${frame}: head ${above('Head')}`);
        for (const side of ['LeftArm', 'RightArm']) {
          const shoulder = above(side);
          if (!(shoulder >= SHOULDER_BAND[0] && shoulder <= SHOULDER_BAND[1])) {
            misses.push(`${frame}: ${side} ${shoulder}`);
          }
        }
        if (!(above('Spine2') < 0)) misses.push(`${frame}: chest ${above('Spine2')}`);
        if (!(above('Hips') <= HIPS_UNDER)) misses.push(`${frame}: hips ${above('Hips')}`);
        for (const foot of ['LeftFoot', 'RightFoot']) {
          if (!(above(foot) <= FEET_UNDER)) misses.push(`${frame}: ${foot} ${above(foot)}`);
        }
      }
      expect(misses.slice(0, 6)).toEqual([]);
    },
  );

  it('floats the root by the water line the clips are made for', () => {
    expect(floatHeight(0, 0)).toBeCloseTo(-SWIM_WATERLINE_METERS, 6);
  });
});
