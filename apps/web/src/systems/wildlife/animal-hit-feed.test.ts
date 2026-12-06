import { describe, expect, it } from 'vitest';

import { SOUND_SLOTS } from '../../assets/manifest.ts';
import {
  BUMP_SOUNDS,
  HARD_LANDING_MASS,
  knockImpactGain,
  landingSound,
} from '../audio/animal-sounds.ts';
import {
  animalHitFeed,
  animalHitShake,
  endAnimalBrace,
  heldVelocity,
  queueAnimalBrace,
  queueAnimalHit,
  takeAnimalHit,
} from './animal-hit-feed.ts';
import { KNOCK_PROFILES } from './animal-knock.ts';

const OUT = { x: 0, z: 0 };

describe('the vehicle side of an animal hit', () => {
  it('sums the hits of a frame and hands them over once', () => {
    expect(takeAnimalHit()).toBeUndefined();
    queueAnimalHit(-0.2, -1);
    queueAnimalHit(0, -0.5);
    const hit = takeAnimalHit();
    expect(hit?.dvX).toBeCloseTo(-0.2, 9);
    expect(hit?.dvZ).toBeCloseTo(-1.5, 9);
    expect(hit?.brace).toBe(false);
    expect(takeAnimalHit()).toBeUndefined();
    expect(animalHitFeed.pending).toBe(false);
  });

  it('ignores a change that is not a number', () => {
    queueAnimalHit(Number.NaN, 1);
    expect(takeAnimalHit()).toBeUndefined();
  });

  it('stops a vehicle leaning on a braced animal, never throws it back', () => {
    // Driving north (+z) at 10 m/s into a buffalo straight ahead.
    queueAnimalBrace(0, 2);
    const hit = takeAnimalHit();
    expect(hit?.brace).toBe(true);
    expect(hit?.dvX).toBe(0);
    expect(hit?.dvZ).toBe(0);
    if (hit === undefined) throw new Error('the brace was not handed over');
    heldVelocity(hit, 0, 10, OUT);
    expect(OUT.z).toBeCloseTo(0, 9);
    // However often it is applied, a step after a step: the vehicle stands, never reverses.
    for (let step = 0; step < 120; step += 1) heldVelocity(hit, OUT.x, OUT.z, OUT);
    expect(OUT.z).toBeCloseTo(0, 9);
    // Sliding past it sideways keeps the sideways speed; backing away is free.
    heldVelocity(hit, 3, 6, OUT);
    expect(OUT.x).toBeCloseTo(3, 9);
    expect(OUT.z).toBeCloseTo(0, 9);
    heldVelocity(hit, 0, -4, OUT);
    expect(OUT.z).toBeCloseTo(-4, 9);
    endAnimalBrace();
    expect(takeAnimalHit()).toBeUndefined();
  });

  it('applies a hit before the brace of the same step', () => {
    queueAnimalHit(0, -12);
    queueAnimalBrace(0, 1);
    const hit = takeAnimalHit();
    if (hit === undefined) throw new Error('the hit was not handed over');
    // The push back of the hit already turned the vehicle away; the brace leaves that alone.
    heldVelocity(hit, 0, 10, OUT);
    expect(OUT.z).toBeCloseTo(-2, 9);
    endAnimalBrace();
  });

  it('shakes the camera harder the more the vehicle lost, never for a chicken', () => {
    expect(animalHitShake(0.02)).toBe(0);
    expect(animalHitShake(0.24)).toBeGreaterThan(0.2);
    expect(animalHitShake(8)).toBeGreaterThan(animalHitShake(0.7));
    expect(animalHitShake(100)).toBe(1);
  });
});

describe('the sounds of a knock', () => {
  it('thuds louder for a harder impulse, within 0.3 and 1', () => {
    expect(knockImpactGain(0)).toBe(0);
    expect(knockImpactGain(1)).toBeCloseTo(0.3, 9);
    expect(knockImpactGain(260)).toBeGreaterThan(knockImpactGain(25));
    expect(knockImpactGain(25)).toBeGreaterThan(knockImpactGain(9));
    expect(knockImpactGain(9000)).toBe(1);
  });

  it('lands soft for a light animal, hard for a heavy one or a hard fall', () => {
    expect(landingSound(2, 2).id).toBe('land-soft');
    expect(landingSound(HARD_LANDING_MASS, 2).id).toBe('land-hard');
    expect(landingSound(2, 6).id).toBe('land-hard');
    expect(landingSound(4, 6).gain).toBeGreaterThan(landingSound(4, 1).gain);
  });

  it('uses only sound slots that exist', () => {
    const slots = new Set<string>(SOUND_SLOTS.map((slot) => slot.id));
    for (const species of Object.keys(KNOCK_PROFILES) as (keyof typeof KNOCK_PROFILES)[]) {
      const cry = BUMP_SOUNDS[species];
      if (cry !== undefined) expect(slots.has(cry), species).toBe(true);
    }
    for (const id of ['vehicle-hit-animal', 'vehicle-impact', 'land-soft', 'land-hard'] as const) {
      expect(slots.has(id), id).toBe(true);
    }
    expect(BUMP_SOUNDS.dog).toBe('animal-dog-yelp');
    expect(BUMP_SOUNDS.chicken).toBe('animal-chicken-squawk');
    expect(BUMP_SOUNDS.cat).toBe('animal-cat-hiss');
  });
});
