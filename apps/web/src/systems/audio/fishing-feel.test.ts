import {
  CONTAINERS,
  DIRECT_ITEMS,
  HAZARDS,
  type TierIndex,
  type ToolClass,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { soundSlotOf } from '../../assets/manifest.ts';
import type { CastView } from '../fishing-flow.ts';
import {
  PULL_SECONDS,
  SINK_SECONDS,
  SURFACE_SECONDS,
  TIGHTEN_SECONDS,
} from '../fishing/rig-stage.ts';
import { LIFT_AT_SECONDS } from '../fishing/rope-hold.ts';
import { flightSeconds, releaseSeconds } from '../fishing/throw-motion.ts';
import { createAudioEngine } from './engine.ts';
import { FakeContext, settle, type FakeBuffer } from './fake-audio.ts';
import {
  FishingAudio,
  FishingSounds,
  createFishingLoops,
  createFishingMoments,
  type FishingLayer,
  type FishingShot,
  type HeardCast,
} from './fishing-sounds.ts';
import {
  CAST_DUCK,
  MISS_DUCK,
  PULL_DUCK,
  SPLASH_HERO,
  SURFACE_DUCK,
  catchReaction,
  coinTicks,
} from './reward-mix.ts';
import { jingleSlot } from './slots.ts';

/**
 * The feel of a cast (bug 157): what the rig plays from the throw to the result, frame by frame,
 * on the stepper and through the real engine on a fake audio context.
 */

const DISTANCE = 12;
/** When the stages of a cast begin, ms, with the chain far ahead of the rig. */
const SINK_AT = (releaseSeconds(DISTANCE) + flightSeconds(DISTANCE)) * 1_000;
const TIGHTEN_AT = SINK_AT + SINK_SECONDS * 1_000;
const PULL_AT = TIGHTEN_AT + TIGHTEN_SECONDS * 1_000;

function itemOf(tier: TierIndex) {
  const item = DIRECT_ITEMS.find((entry) => entry.tier === tier);
  if (item === undefined) throw new Error(`No item of tier ${tier}.`);
  return item;
}

function caught(tier: TierIndex, value = 40): CastView {
  return { kind: 'caught', entry: itemOf(tier), grams: 500, value };
}

/** A cast whose result is decrypted at `doneAt` ms (or not yet). */
function cast(tool: ToolClass, view: CastView | undefined, doneAt?: number): HeardCast {
  return {
    startedAt: 0,
    distance: DISTANCE,
    tool,
    phase: doneAt === undefined ? 'decrypting' : 'done',
    reached: {
      preparing: 0,
      pending: 50,
      confirmed: 100,
      decrypting: 150,
      ...(doneAt === undefined ? {} : { done: doneAt }),
    },
    view: doneAt === undefined ? undefined : view,
  };
}

interface Heard {
  readonly at: number;
  readonly shots: FishingShot[];
  readonly layers: FishingLayer[];
  readonly ducks: number[];
  readonly reel: number;
  readonly creak: number;
}

/** Steps the rig every 20 ms from `from` to `to` and keeps what each frame asked for. */
function run(
  progress: (ms: number) => HeardCast,
  to: number,
  from = 0,
  sounds = new FishingSounds(),
): Heard[] {
  const loops = createFishingLoops();
  const moments = createFishingMoments();
  const out: FishingShot[] = [];
  const heard: Heard[] = [];
  for (let ms = from; ms <= to; ms += 20) {
    sounds.step(progress(ms), ms, loops, out, moments);
    heard.push({
      at: ms,
      shots: out.map((shot) => ({ ...shot })),
      layers: moments.layers.map((part) => ({ ...part })),
      ducks: moments.ducks.map((duck) => duck.duck.depth),
      reel: loops.reel,
      creak: loops.creak,
    });
  }
  return heard;
}

const shotsOf = (heard: readonly Heard[]) => heard.flatMap((frame) => frame.shots);
const layersOf = (heard: readonly Heard[]) => heard.flatMap((frame) => frame.layers);

describe('the cast, before any result', () => {
  it('steps the bed back from the throw through the splash', () => {
    const [first] = run(() => cast(1, undefined), 0);
    expect(first?.ducks).toEqual([CAST_DUCK.depth]);
    const sounds = new FishingSounds();
    const moments = createFishingMoments();
    sounds.step(cast(1, undefined), 0, createFishingLoops(), [], moments);
    const duck = moments.ducks[0]?.duck;
    // It holds until a second after the splash.
    expect((duck?.attack ?? 0) + (duck?.hold ?? 0)).toBeCloseTo(SINK_AT / 1_000 + 1);
  });

  it('splashes as a hero sound by the class, with a plunge under it', () => {
    for (const tool of [1, 2, 3, 4] as const) {
      const heard = run(() => cast(tool, undefined), SINK_AT + 40, SINK_AT - 40);
      const splash = shotsOf(heard).find((shot) => shot.id.startsWith('splash'));
      expect(splash?.hero).toEqual(SPLASH_HERO);
      expect(splash?.from).toBe('magnet');
      expect(splash?.gain).toBe(1);
      const plunge = layersOf(heard).find((part) => part.sound === 'plunge');
      expect(plunge?.from).toBe('magnet');
    }
  });

  it('rasps the rope on every pull of the hands and pulses the reel', () => {
    const heard = run(() => cast(1, undefined), PULL_AT + 3_000, TIGHTEN_AT);
    const rasps = layersOf(heard).filter((part) => part.sound === 'rasp');
    // Tightening and three seconds of pulling: two pulls a second.
    const seconds = (PULL_AT + 3_000 - TIGHTEN_AT) / 1_000;
    expect(rasps.length).toBeGreaterThanOrEqual(Math.floor(seconds * 2) - 1);
    expect(rasps.length).toBeLessThanOrEqual(Math.ceil(seconds * 2) + 1);
    const pulling = heard.filter((frame) => frame.at >= PULL_AT);
    const levels = pulling.map((frame) => frame.reel);
    expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(0.3);
    // A winch has no hands on the rope.
    const winch = run(() => cast(2, undefined), PULL_AT + 2_000, TIGHTEN_AT);
    expect(layersOf(winch).some((part) => part.sound === 'rasp')).toBe(false);
  });

  it('tightens the strain as the wait goes on, and starts a heartbeat when it drags', () => {
    const heard = run(() => cast(1, undefined), PULL_AT + 9_000, PULL_AT);
    const creakAt = (ms: number) => heard.find((frame) => frame.at >= ms)?.creak ?? 0;
    expect(creakAt(PULL_AT + 4_000)).toBeGreaterThan(creakAt(PULL_AT + 200));
    const beats = heard.filter((frame) => frame.layers.some((part) => part.sound === 'heartbeat'));
    expect(beats[0]?.at ?? 0).toBeGreaterThanOrEqual(PULL_AT + 2_500);
    const gaps = beats.slice(1).map((frame, index) => frame.at - (beats[index]?.at ?? 0));
    expect(gaps.at(-1) ?? 0).toBeLessThan(gaps[0] ?? 0);
    // The bed stays ducked while the line works, asked again twice a second.
    const ducks = heard.filter((frame) => frame.ducks.includes(PULL_DUCK.depth));
    expect(ducks.length).toBeGreaterThan(15);
  });

  it('sounds the same for every outcome until the result is decrypted', () => {
    const until = PULL_AT + 4_000;
    const outcomes: CastView[] = [
      caught(5),
      caught(0),
      { kind: 'empty' },
      { kind: 'stuck', strain: 'heavy', bound: { aboveGrams: 1_000, atMostGrams: 2_000 } },
    ];
    // Each decrypts after `until`: up to then the rig cannot tell them apart.
    const heard = outcomes.map((view) => run(() => cast(1, view, until + 1_000), until));
    for (const other of heard.slice(1)) expect(other).toEqual(heard[0]);
  });
});

describe('the result', () => {
  /** Steps a decrypted cast from just before its result through its show. */
  function result(tool: ToolClass, view: CastView): Heard[] {
    const done = PULL_AT + PULL_SECONDS * 1_000;
    const end = done + (SURFACE_SECONDS + 2.6) * 1_000;
    return run(() => cast(tool, view, done), end, done - 40);
  }

  it('rings the tier jingle with its layers, a reaction by tier, and the bed out of the way', () => {
    const legendary = result(1, caught(5));
    const shots = shotsOf(legendary);
    expect(shots.find((shot) => shot.id === jingleSlot(5))?.from).toBe('self');
    const cheer = shots.find((shot) => shot.id === 'player-cheer');
    expect(cheer?.gain).toBe(catchReaction(5)?.gain);
    expect(cheer?.rate).toBe(catchReaction(5)?.rate);
    const sounds = layersOf(legendary).map((part) => part.sound);
    expect(sounds).toContain('boom');
    expect(sounds).toContain('shimmer');
    expect(legendary.flatMap((frame) => frame.ducks)).toContain(SURFACE_DUCK.depth);

    const junk = result(1, caught(0));
    expect(shotsOf(junk).some((shot) => shot.id === 'player-cheer')).toBe(false);
    expect(layersOf(junk).some((part) => part.sound === 'boom' || part.sound === 'shimmer')).toBe(
      false,
    );
  });

  it('ticks the coins of the value as the card shows it, none for a closed container', () => {
    const find = result(1, caught(3, 250));
    const coins = layersOf(find).filter((part) => part.sound === 'coin');
    expect(coins).toHaveLength(coinTicks(250).length);
    const container = CONTAINERS[0];
    if (container === undefined) throw new Error('No container in the catalog.');
    const box = result(2, { kind: 'caught', entry: container, grams: 9_000, value: 0 });
    expect(layersOf(box).some((part) => part.sound === 'coin')).toBe(false);
    expect(shotsOf(box).find((shot) => shot.id === 'player-cheer')?.gain).toBe(
      catchReaction('container')?.gain,
    );
  });

  it('keeps an empty magnet clear but light: a small duck, no coins, no fanfare', () => {
    const empty = result(1, { kind: 'empty' });
    const ids = shotsOf(empty).map((shot) => shot.id);
    expect(ids).toContain('magnet-empty');
    expect(ids).toContain('player-sigh');
    expect(empty.flatMap((frame) => frame.ducks)).toContain(MISS_DUCK.depth);
    // Only the rope's rasps while it is pulled up the bank: no coins, no sparkle, no hit.
    expect(layersOf(empty).filter((part) => part.sound !== 'rasp')).toEqual([]);
  });
});

describe('the result sounds as it shows (New A)', () => {
  const DONE = PULL_AT + PULL_SECONDS * 1_000;
  const LIFT = DONE + LIFT_AT_SECONDS * 1_000;
  const SHOW = DONE + SURFACE_SECONDS * 1_000;

  /** Every shot of a decrypted cast, with the moment it is heard, ms on the cast's clock. */
  function heardAt(tool: ToolClass, view: CastView): { id: string; at: number }[] {
    const heard = run(() => cast(tool, view, DONE), SHOW + 4_000, DONE - 40);
    return heard.flatMap((frame) =>
      frame.shots.map((shot) => ({ id: shot.id, at: frame.at + shot.delay * 1_000 })),
    );
  }
  const first = (heard: { id: string; at: number }[], id: string): number => {
    const found = heard.find((shot) => shot.id === id);
    if (found === undefined) throw new Error(`No ${id}.`);
    return found.at;
  };
  const hazard = HAZARDS[0];
  if (hazard === undefined) throw new Error('No hazard in the catalog.');
  // One frame of the 20 ms stepper.
  const FRAME = 20;

  it('rings the "got it" of a find with its result card, never while it is under water', () => {
    const heard = heardAt(1, caught(5));
    for (const id of [jingleSlot(5), 'player-cheer']) {
      expect(first(heard, id)).toBeGreaterThanOrEqual(SHOW);
      expect(first(heard, id)).toBeLessThan(SHOW + 500 + FRAME);
    }
    // The magnet's own sounds come with the lift, as the find comes out of the water.
    expect(first(heard, 'magnet-latch')).toBeGreaterThanOrEqual(LIFT);
    expect(first(heard, 'magnet-latch')).toBeLessThan(LIFT + FRAME);
    expect(first(heard, 'item-surface')).toBeGreaterThanOrEqual(LIFT);
  });

  it('keeps every other result quiet until the magnet comes out, and its line for the card', () => {
    const container = CONTAINERS[0];
    if (container === undefined) throw new Error('No container in the catalog.');
    const box = heardAt(2, { kind: 'caught', entry: container, grams: 9_000, value: 0 });
    expect(first(box, 'player-cheer')).toBeGreaterThanOrEqual(SHOW);
    const empty = heardAt(1, { kind: 'empty' });
    expect(first(empty, 'magnet-empty')).toBeGreaterThanOrEqual(LIFT);
    expect(first(empty, 'player-sigh')).toBeGreaterThanOrEqual(SHOW);
    const full = heardAt(1, { kind: 'cargoFull' });
    expect(first(full, 'item-surface')).toBeGreaterThanOrEqual(LIFT);
    expect(first(full, 'cargo-full')).toBeGreaterThanOrEqual(SHOW);
    const defused = heardAt(1, { kind: 'hazard', entry: hazard, coins: 50, defused: true });
    expect(first(defused, 'hazard-alarm')).toBeGreaterThanOrEqual(LIFT);
    expect(first(defused, 'hazard-defuse')).toBeGreaterThanOrEqual(SHOW);
    for (const heard of [box, empty, full, defused]) {
      expect(heard.filter((shot) => shot.at < LIFT).map((shot) => shot.id)).toEqual(
        heardAt(1, caught(0))
          .filter((shot) => shot.at < LIFT)
          .map((shot) => shot.id),
      );
    }
  });

  it('booms a blast and strains a stuck magnet as their result shows', () => {
    const blast = heardAt(1, { kind: 'hazard', entry: hazard, coins: 50, defused: false });
    expect(first(blast, 'hazard-explosion')).toBeGreaterThanOrEqual(DONE);
    expect(first(blast, 'hazard-explosion')).toBeLessThan(DONE + FRAME);
    expect(blast.some((shot) => shot.id === 'hazard-alarm')).toBe(false);
    const stuck = heardAt(1, {
      kind: 'stuck',
      strain: 'heavy',
      bound: { aboveGrams: 1_000, atMostGrams: 2_000 },
    });
    expect(first(stuck, 'strain-heavy')).toBeGreaterThanOrEqual(DONE);
    expect(stuck.filter((shot) => shot.id === 'cable-snap')).toHaveLength(1);
    expect(first(stuck, 'cable-snap')).toBeGreaterThan(first(stuck, 'strain-heavy'));
  });
});

describe('through the engine', () => {
  it('places the splash on a floored rolloff at the landing and ducks the bed', async () => {
    const context = new FakeContext();
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: { music: 1, sfx: 1, ambience: 1, voice: 1 },
      load: (path) =>
        Promise.resolve({ path, duration: 2 } satisfies FakeBuffer as unknown as AudioBuffer),
      slotOf: (id) => ({ ...soundSlotOf(id), available: true }),
      random: () => 0,
    });
    const audio = new FishingAudio(engine, context as unknown as BaseAudioContext, () => 0);
    const places = { angler: { x: 0, y: 1, z: 0 }, magnet: { x: 0, y: 0, z: -40 } };
    audio.step(cast(4, undefined), 0, places, 0.02);
    audio.step(cast(4, undefined), SINK_AT + 10, places, 0.02);
    await settle();
    const hero = context.panners.find((panner) => panner.distanceModel === 'linear');
    expect(hero?.positionZ.value).toBe(-40);
    expect(hero?.rolloffFactor).toBeCloseTo(1 - SPLASH_HERO.floor);
    expect(engine.debugState().played.map((sound) => sound.id)).toContain('splash-large');
    audio.dispose();
    engine.dispose();
  });
});
