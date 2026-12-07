import { describe, expect, it, vi } from 'vitest';

import { soundSlotOf, type SoundSlot, type SoundSlotId } from '../../assets/manifest.ts';
import { COLLISION_GROUP } from '../collision/collision-groups.ts';
import {
  CATEGORY_RULES,
  DUCK_GAIN,
  admit,
  categoryOf,
  deliveredSlot,
  type SoundCategory,
  type SoundingShot,
} from './audio-mix.ts';
import { BoardingSounds, type BoardingInput, type BoardingShot } from './boarding-sounds.ts';
import { createAudioEngine } from './engine.ts';
import { FakeContext, settle, type FakeBuffer } from './fake-audio.ts';
import {
  FishingSounds,
  createFishingLoops,
  swingDelay,
  type FishingShot,
  type HeardCast,
} from './fishing-sounds.ts';
import { releaseSeconds } from '../fishing/throw-motion.ts';
import {
  FootstepSounds,
  contactsBetween,
  footstepSlot,
  type FootInput,
  type FootShot,
} from './footstep-sounds.ts';
import { materialOfKey, materialOfTraits } from './impact-material.ts';
import { LoopVoice, liveLoopCount, resetLiveLoops } from './loop-voice.ts';
import { NATURE_BEDS, natureLevels, type NatureInput } from './nature-sounds.ts';
import { BuildingOcclusion } from './occlusion.ts';
import {
  dopplerRate,
  nearestCars,
  passStep,
  createPassState,
  trafficDistanceLevel,
  trafficIdleShare,
  type Moving,
} from './traffic-sound-model.ts';
import { RoundRobin } from './variation.ts';
import { VehicleEvents, type VehicleFrame, type VehicleShot } from './vehicle-events.ts';
import {
  createLayerMix,
  engineLayerMix,
  engineLoudness,
  followRevs,
  layerRevs,
  skidLevel,
  skidSlot,
  tireRollLevel,
  tireSurfaceOf,
  type EngineLayer,
} from './vehicle-sound-model.ts';

/** A seeded generator of numbers in [0, 1), so a test reads the same every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('engine layers', () => {
  const mix = createLayerMix();
  const loudest = (): EngineLayer => {
    let best: EngineLayer = 'idle';
    for (const layer of ['idle', 'low', 'mid', 'high', 'offload'] as const) {
      if (mix.level[layer] > mix.level[best]) best = layer;
    }
    return best;
  };

  it('crossfade by the revs with equal power, each layer pitched by the revs over its own', () => {
    engineLayerMix('car', layerRevs('car', 'idle'), 1, mix);
    expect(loudest()).toBe('idle');
    expect(mix.rate.idle).toBeCloseTo(1);
    engineLayerMix('car', layerRevs('car', 'mid'), 1, mix);
    expect(loudest()).toBe('mid');
    expect(mix.level.idle).toBeCloseTo(0);
    engineLayerMix('car', layerRevs('car', 'high'), 1, mix);
    expect(loudest()).toBe('high');
    // Halfway between two recordings: both at cos 45 degrees, the power held.
    const between = (layerRevs('car', 'low') + layerRevs('car', 'mid')) / 2;
    engineLayerMix('car', between, 1, mix);
    expect(mix.level.low).toBeCloseTo(mix.level.mid);
    const loudness = engineLoudness('car', between, 1);
    expect((mix.level.low ** 2 + mix.level.mid ** 2) / loudness ** 2).toBeCloseTo(1);
    expect(mix.rate.mid).toBeLessThan(1);
    expect(mix.rate.low).toBeGreaterThan(1);
  });

  it('bring the off-load layer in off the throttle, and stay silent at zero revs', () => {
    const revs = layerRevs('pickup', 'mid');
    engineLayerMix('pickup', revs, 1, mix);
    expect(mix.level.offload).toBe(0);
    const onLoad = mix.level.mid;
    engineLayerMix('pickup', revs, 0, mix);
    expect(mix.level.offload).toBeGreaterThan(mix.level.mid);
    expect(mix.level.mid).toBeLessThan(onLoad);
    engineLayerMix('pickup', 0, 1, mix);
    expect(Object.values(mix.level).every((level) => level === 0)).toBe(true);
  });

  it('rise faster than they fall, like a flywheel', () => {
    const up = followRevs(0.2, 0.8, 0.05);
    const down = followRevs(0.8, 0.2, 0.05);
    expect(up - 0.2).toBeGreaterThan(0.8 - down);
  });
});

describe('tires and skids', () => {
  it('roll louder with speed, by surface and by the share of wheels on it', () => {
    expect(tireRollLevel(0, 'asphalt', 1)).toBe(0);
    expect(tireRollLevel(5, 'asphalt', 1)).toBeLessThan(tireRollLevel(20, 'asphalt', 1));
    // Gravel crunches louder than asphalt hums at the same speed.
    expect(tireRollLevel(15, 'gravel', 1)).toBeGreaterThan(tireRollLevel(15, 'asphalt', 1));
    expect(tireRollLevel(15, 'gravel', 0.5)).toBeCloseTo(tireRollLevel(15, 'gravel', 1) / 2);
    // Soft ground turns to mud in the rain.
    expect(tireSurfaceOf('field', 0)).toBe('grass');
    expect(tireSurfaceOf('field', 0.8)).toBe('mud');
    expect(tireSurfaceOf('track', 0.8)).toBe('gravel');
  });

  it('skid from real slip and scrub from the grip a braking tire uses, by surface', () => {
    expect(skidLevel(0.5, 0, 20)).toBe(0);
    expect(skidLevel(1.4, 0, 20)).toBeCloseTo(1);
    expect(skidLevel(1.1, 0, 20)).toBeGreaterThan(0);
    expect(skidLevel(1.1, 0, 20)).toBeLessThan(skidLevel(1.25, 0, 20));
    // Sliding at a walk makes no squeal.
    expect(skidLevel(1.4, 0, 0.5)).toBe(0);
    // The brake key alone scrubs nothing: the tires must work. A firm stop on the pedal uses
    // about a third of the grip (measured 0.31 to 0.38) and scrubs faintly; an emergency stop
    // uses most of it and squeals.
    expect(skidLevel(0.1, 1, 16)).toBe(0);
    const firm = skidLevel(0.34, 1, 14);
    expect(firm).toBeGreaterThan(0.05);
    expect(firm).toBeLessThan(0.3);
    expect(skidLevel(0.8, 1, 14)).toBeGreaterThan(0.6);
    // Without the brake the same grip is a fast corner: no squeal until the tires slide.
    expect(skidLevel(0.8, 0, 14)).toBe(0);
    // Not in a slow stop.
    expect(skidLevel(0.8, 1, 2)).toBe(0);
    expect(skidSlot('asphalt')).toBe('tire-squeal-loop');
    expect(skidSlot('gravel')).toBe('tire-slide-gravel');
    expect(skidSlot('grass')).toBe('tire-slide-grass');
    expect(skidSlot('mud')).toBe('tire-slide-grass');
  });
});

describe('traffic', () => {
  const still: Moving = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

  it('shift a passing car up as it comes and down as it goes (Doppler)', () => {
    const approaching: Moving = { x: 0, y: 0, z: -40, vx: 0, vy: 0, vz: 20 };
    const receding: Moving = { x: 0, y: 0, z: 40, vx: 0, vy: 0, vz: 20 };
    expect(dopplerRate(approaching, still)).toBeCloseTo(343 / (343 - 20));
    expect(dopplerRate(receding, still)).toBeCloseTo(343 / (343 + 20));
    expect(dopplerRate(approaching, still)).toBeGreaterThan(1);
    expect(dopplerRate(receding, still)).toBeLessThan(1);
    // Driving alongside at the same speed: no shift.
    expect(dopplerRate(receding, { ...still, vz: 20 })).toBeCloseTo(1);
  });

  it('fade with distance, give engines to the nearest cars only, and whoosh once per pass', () => {
    expect(trafficDistanceLevel(3)).toBe(1);
    expect(trafficDistanceLevel(30)).toBeLessThan(trafficDistanceLevel(10));
    expect(trafficDistanceLevel(200)).toBe(0);
    expect(trafficIdleShare(0)).toBe(1);
    expect(trafficIdleShare(10)).toBe(0);
    const distances = [50, 5, 300, 20, 8];
    const out = new Int32Array(3);
    expect(
      nearestCars(
        distances.length,
        (index) => distances[index] ?? Infinity,
        out,
        new Float64Array(3),
      ),
    ).toBe(3);
    expect([...out]).toEqual([1, 4, 3]);
    const pass = createPassState();
    expect(passStep(pass, 20, 15)).toBe(0);
    expect(passStep(pass, 6, 15)).toBe(0);
    expect(passStep(pass, 7, 15)).toBeGreaterThan(0);
    expect(passStep(pass, 8, 15)).toBe(0);
  });
});

describe('impacts by material', () => {
  it('know a struck collider by its key, or by its shape and body', () => {
    expect(materialOfKey('town-lamp-post-3')).toBe('post');
    expect(materialOfKey('town:fuel-pump:1')).toBe('metal');
    expect(materialOfKey('fence-rail-12')).toBe('wood');
    expect(materialOfKey('shop-window')).toBe('glass');
    expect(materialOfKey('travel-post-2')).toBe('wood');
    const traits = { shape: 1, radius: 0, body: 'fixed', members: 0xffff } as const;
    expect(materialOfTraits(traits)).toBe('stone');
    expect(materialOfTraits({ ...traits, body: 'dynamic' })).toBe('car');
    expect(materialOfTraits({ ...traits, shape: 10, radius: 0.3 })).toBe('tree');
    expect(materialOfTraits({ ...traits, shape: 10, radius: 0.05 })).toBe('post');
    expect(materialOfTraits({ ...traits, shape: 2 })).toBe('body');
    expect(materialOfTraits({ ...traits, members: 1 << COLLISION_GROUP.thin })).toBe('wood');
  });
});

describe('the mixer', () => {
  const shot = (category: SoundCategory, startedAt: number): SoundingShot => ({
    category,
    priority: CATEGORY_RULES[category].priority,
    startedAt,
  });

  it('holds each category to its voices, the oldest giving way', () => {
    const footsteps = [shot('player', 0), shot('player', 1), shot('player', 2), shot('player', 3)];
    const decision = admit('player', footsteps);
    expect(decision.kind).toBe('steal');
    if (decision.kind === 'steal') expect(decision.victim.startedAt).toBe(0);
    expect(admit('impact', footsteps).kind).toBe('play');
  });

  it('past the global cap, takes a voice of lower priority, never a higher one', () => {
    const full = [shot('nature', 0), shot('voice', 1), shot('impact', 2)];
    const lower = admit('fishing', full, 3);
    expect(lower.kind === 'steal' && lower.victim.category).toBe('nature');
    expect(admit('nature', [shot('voice', 1), shot('impact', 2), shot('jingle', 3)], 3).kind).toBe(
      'drop',
    );
    expect(categoryOf('footstep-run-gravel')).toBe('player');
    expect(categoryOf('impact-metal-heavy')).toBe('impact');
    expect(categoryOf('bark-kid')).toBe('voice');
  });

  it('ducks the world under a spoken line and lets it back after', async () => {
    const context = new FakeContext();
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: { music: 1, sfx: 1, ambience: 1, voice: 1 },
      load: (path) =>
        Promise.resolve({ path, duration: 3 } satisfies FakeBuffer as unknown as AudioBuffer),
      slotOf: (id) => ({ ...soundSlotOf(id), available: true }),
      random: () => 0,
    });
    // The duck stage of a channel is the first node after its volume gain.
    const duckOf = (index: number) =>
      [...(context.gains[index]?.outputs ?? [])][0] as unknown as {
        gain: { target: number | undefined };
      };
    expect(engine.isDucking()).toBe(false);
    await engine.speak('/assets/audio/voice/vo-kid-claim.mp3', 'vo-kid-claim');
    expect(engine.isDucking()).toBe(true);
    expect(duckOf(1).gain.target).toBeCloseTo(DUCK_GAIN.sfx);
    expect(duckOf(0).gain.target).toBeCloseTo(DUCK_GAIN.music);
    expect(duckOf(3).gain.target ?? 1).toBe(1);
    engine.hush();
    expect(engine.isDucking()).toBe(false);
    expect(duckOf(1).gain.target).toBe(1);
  });

  it('falls back to an older sound while a newer one is missing, else stays silent', () => {
    const has = new Set<SoundSlotId>(['splash']);
    expect(deliveredSlot('splash-large', (id) => has.has(id))).toBe('splash');
    expect(deliveredSlot('owl-night', (id) => has.has(id))).toBe('owl-night');
    has.add('splash-large');
    expect(deliveredSlot('splash-large', (id) => has.has(id))).toBe('splash-large');
  });
});

describe('round robin', () => {
  it('plays every take once a round and never the same take twice in a row', () => {
    for (const seed of [1, 7, 42, 1_234]) {
      const robin = new RoundRobin(seeded(seed));
      const takes = Array.from({ length: 40 }, () => robin.take(3));
      for (let index = 1; index < takes.length; index += 1) {
        expect(takes[index]).not.toBe(takes[index - 1]);
      }
      expect(new Set(takes.slice(0, 3)).size).toBe(3);
    }
    expect(new RoundRobin(Math.random).take(1)).toBe(0);
  });
});

describe('continuous voices', () => {
  function engineWith(slotOf: (id: SoundSlotId) => SoundSlot, load = vi.fn()) {
    const context = new FakeContext();
    const engine = createAudioEngine({
      context: context as unknown as BaseAudioContext,
      destination: context.destination as unknown as AudioNode,
      volumes: { music: 1, sfx: 1, ambience: 1, voice: 1 },
      load,
      slotOf,
      random: () => 0,
    });
    return { context, engine };
  }

  it('stay silent and log nothing for a missing file', async () => {
    resetLiveLoops();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = vi.fn(() => Promise.reject(new Error('404')));
    const { context, engine } = engineWith((id) => ({ ...soundSlotOf(id), available: true }), load);
    const voice = new LoopVoice(engine, context as unknown as BaseAudioContext, 'tire-roll-gravel');
    voice.set(0.8, 1, 0.016);
    await settle();
    voice.set(0.8, 1, 0.016);
    await settle();
    expect(context.sources).toHaveLength(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    // Not delivered at all: nothing is requested.
    const silent = engineWith((id) => ({ ...soundSlotOf(id), available: false }));
    const quiet = new LoopVoice(
      silent.engine,
      silent.context as unknown as BaseAudioContext,
      'owl-night',
    );
    quiet.set(1, 1, 0.016);
    await settle();
    expect(silent.context.sources).toHaveLength(0);
  });

  it('start when heard, send only real changes, and stop after a second of silence', async () => {
    resetLiveLoops();
    const load = vi.fn((path: string) =>
      Promise.resolve({ path, duration: 4 } satisfies FakeBuffer as unknown as AudioBuffer),
    );
    const { context, engine } = engineWith((id) => ({ ...soundSlotOf(id), available: true }), load);
    const voice = new LoopVoice(engine, context as unknown as BaseAudioContext, 'gravel-spray');
    voice.set(0.5, 1, 0.016);
    await settle();
    const [source] = context.sources;
    expect(source?.loop).toBe(true);
    // A one-shot file loops its middle as a sustain loop.
    expect(source?.loopStart).toBeCloseTo(0.8);
    expect(source?.loopEnd).toBeCloseTo(3.4);
    expect(liveLoopCount()).toBe(1);
    for (let frame = 0; frame < 70; frame += 1) voice.set(0, 1, 0.016);
    expect(source?.stoppedAt).toBeDefined();
    expect(liveLoopCount()).toBe(0);
    voice.dispose();
  });
});

describe('footsteps on the foot contacts', () => {
  const walk: FootInput = {
    dt: 1 / 60,
    onFoot: true,
    speed: 1.5,
    phase: 0,
    presence: 1,
    jog: 0,
    ticks: 0,
    ground: 'track',
    indoors: false,
    water: 'dry',
    jump: 'ground',
    jumped: false,
    impact: 0,
  };

  it('count the feet that land between two gait phases', () => {
    expect(contactsBetween(0.4, 0.45)).toBe(0);
    expect(contactsBetween(0.45, 0.55)).toBe(1);
    expect(contactsBetween(0.95, 0.05)).toBe(1);
    expect(footstepSlot('track', true, false, 'dry')).toBe('footstep-run-gravel');
    expect(footstepSlot('deck', false, false, 'dry')).toBe('footstep-wood');
    expect(footstepSlot('field', false, false, 'shallow')).toBe('footstep-shallow-water');
    expect(footstepSlot('asphalt', true, true, 'dry')).toBe('footstep-interior');
  });

  it('step twice a gait cycle, walking or running, and not while standing', () => {
    const feet = new FootstepSounds(() => 0.9);
    const out: FootShot[] = [];
    const steps: string[] = [];
    let phase = 0;
    for (let tick = 0; tick < 120; tick += 1) {
      phase = (phase + 0.02) % 1;
      feet.step({ ...walk, phase, ticks: tick }, out);
      steps.push(...out.map((shot) => shot.id).filter((id) => id.startsWith('footstep')));
    }
    // 120 frames at 0.02 of a cycle: 2.4 cycles, so 4 or 5 contacts.
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.length).toBeLessThanOrEqual(5);
    expect(new Set(steps)).toEqual(new Set(['footstep-gravel']));
    const running = new FootstepSounds(() => 0.9);
    running.step({ ...walk, jog: 1, phase: 0.45, ticks: 1 }, out);
    running.step({ ...walk, jog: 1, phase: 0.55, ticks: 2 }, out);
    expect(out.map((shot) => shot.id)).toContain('footstep-run-gravel');
    // A pose that did not move (no new tick): no step.
    running.step({ ...walk, jog: 1, phase: 0.05, ticks: 2 }, out);
    expect(out).toEqual([]);
  });

  it('grunt on a jump and land soft or hard', () => {
    const feet = new FootstepSounds(() => 0);
    const out: FootShot[] = [];
    feet.step({ ...walk, speed: 0, jump: 'windup' }, out);
    feet.step({ ...walk, speed: 0, jump: 'air', jumped: true }, out);
    expect(out.map((shot) => shot.id)).toEqual(['clothing-rustle', 'jump-grunt']);
    feet.step({ ...walk, speed: 0, jump: 'land', impact: 0.2 }, out);
    expect(out.map((shot) => shot.id)).toEqual(['land-soft']);
    feet.step({ ...walk, speed: 0, jump: 'air' }, out);
    feet.step({ ...walk, speed: 0, jump: 'land', impact: 0.9 }, out);
    expect(out.map((shot) => shot.id)).toEqual(['land-hard']);
  });

  it('splashes a jump in water at the push-off and the landing, no thud (bug 137)', () => {
    const feet = new FootstepSounds(() => 0);
    const out: FootShot[] = [];
    const wading = { ...walk, speed: 0, water: 'wade' as const, launchWet: true };
    feet.step({ ...wading, jump: 'windup' }, out);
    feet.step({ ...wading, jump: 'air', jumped: true }, out);
    expect(out.map((shot) => shot.id)).toEqual(['clothing-rustle', 'splash-small', 'jump-grunt']);
    feet.step({ ...wading, jump: 'land', impact: 0, landWet: true }, out);
    expect(out.map((shot) => shot.id)).toEqual(['splash-small']);
    feet.step({ ...wading, jump: 'air' }, out);
    feet.step({ ...wading, jump: 'land', impact: 0.9, landWet: true }, out);
    expect(out.map((shot) => shot.id)).toEqual(['splash-medium']);
    // Ankle deep the feet slap out of the water; chest deep the hop has no grunt.
    feet.step({ ...wading, water: 'shallow', jump: 'windup' }, out);
    feet.step({ ...wading, water: 'shallow', jump: 'air', jumped: true }, out);
    expect(out.map((shot) => shot.id)).toContain('footstep-shallow-water');
    feet.step({ ...wading, water: 'deep', jump: 'land', landWet: true }, out);
    feet.step({ ...wading, water: 'deep', jump: 'windup', hop: true }, out);
    feet.step({ ...wading, water: 'deep', jump: 'air', jumped: true, hop: true }, out);
    expect(out.map((shot) => shot.id)).toEqual(['clothing-rustle', 'splash-small']);
  });
});

describe('the fishing rig', () => {
  const cast = (overrides: Partial<HeardCast> = {}): HeardCast => ({
    startedAt: 0,
    distance: 12,
    tool: 4,
    phase: 'pending',
    reached: { preparing: 0, pending: 100 },
    view: undefined,
    ...overrides,
  });

  it('sound each stage as the rig shows it, the result only once it is decrypted', () => {
    const sounds = new FishingSounds();
    const loops = createFishingLoops();
    const out: FishingShot[] = [];
    const heard: string[] = [];
    const at = (progress: HeardCast, ms: number): void => {
      sounds.step(progress, ms, loops, out);
      heard.push(...out.map((shot) => shot.id));
    };
    at(cast(), 0);
    expect(heard).toEqual(['crane-creak']);
    // The crane's boom swings out on its hydraulics; a hand magnet has none.
    at(cast(), 400);
    expect(loops.pump).toBeGreaterThan(0);
    sounds.step(cast({ tool: 1, startedAt: 1 }), 401, loops, out);
    expect(loops.pump).toBe(0);
    sounds.step(cast(), 402, loops, out);
    at(cast(), 1_200);
    expect(heard.at(-1)).toBe('line-whizz');
    at(cast(), 2_500);
    expect(heard.at(-1)).toBe('splash-large');
    expect(loops.bubbles).toBeGreaterThan(0);
    // Decrypting: the winch pulls under strain, and nothing tells the result yet.
    const pulling = cast({
      phase: 'decrypting',
      reached: { pending: 100, confirmed: 3_000, decrypting: 4_000 },
    });
    at(pulling, 4_500);
    at(pulling, 6_000);
    expect(loops.winch).toBeGreaterThan(0);
    expect(loops.creak).toBeGreaterThan(0);
    expect(heard).not.toContain('magnet-empty');
    const done = cast({
      phase: 'done',
      reached: { pending: 100, confirmed: 3_000, decrypting: 4_000, done: 7_000 },
      view: { kind: 'empty' },
    });
    at(done, 8_000);
    expect(heard).toContain('magnet-empty');
  });

  it('play nothing of a cast that was under way before audio began', () => {
    const sounds = new FishingSounds();
    const out: FishingShot[] = [];
    sounds.step(cast(), 2_500, createFishingLoops(), out);
    expect(out).toEqual([]);
  });

  it('whoosh the rope on the swing forward of a hand throw, ending as the magnet leaves', () => {
    const sounds = new FishingSounds();
    const out: FishingShot[] = [];
    for (const distance of [3, 30]) {
      sounds.step(
        cast({ tool: 1, distance, startedAt: distance }),
        distance,
        createFishingLoops(),
        out,
      );
      const whoosh = out.find((shot) => shot.id === 'rope-swing');
      expect(whoosh?.delay).toBeCloseTo(swingDelay(distance), 9);
      expect(swingDelay(distance)).toBeGreaterThan(0.2);
      expect(swingDelay(distance)).toBeLessThan(releaseSeconds(distance));
    }
  });
});

describe('boarding and the drive', () => {
  const input: BoardingInput = {
    now: 0,
    driving: false,
    sequence: undefined,
    door: 0,
    passengerDoor: 0,
  };

  it('open and shut the door as it swings, then the key and the engine', () => {
    const boarding = new BoardingSounds();
    const out: BoardingShot[] = [];
    boarding.step(input, out);
    const ids = (next: BoardingInput): string[] => boarding.step(next, out).map((shot) => shot.id);
    expect(ids({ ...input, now: 0.1, sequence: 'enter', door: 0.3 })).toEqual([
      'vehicle-door-open',
    ]);
    expect(ids({ ...input, now: 0.8, sequence: 'enter', door: 0.01 })).toEqual([
      'vehicle-door-close',
    ]);
    expect(ids({ ...input, now: 1, driving: true })).toEqual(['seatbelt-and-key']);
    expect(ids({ ...input, now: 1.8, driving: true })).toEqual(['engine-start']);
    expect(boarding.engineOn).toBe(true);
    expect(ids({ ...input, now: 40, driving: true, sequence: 'exit' })).toEqual([
      'engine-stop',
      'engine-cooling-tick',
    ]);
  });

  it('bump, bottom out, and land by the springs; squeal and switch the lamps as they happen', () => {
    const events = new VehicleEvents(() => 0.5);
    const out: VehicleShot[] = [];
    const contact = new Float32Array([1, 1, 1, 1]);
    const spring = new Float32Array([0.3, 0.3, 0.3, 0.3]);
    const frame: VehicleFrame = {
      dt: 1 / 60,
      kind: 'car',
      running: true,
      speed: 10,
      revs: 0.4,
      throttle: 0.3,
      brake: 0,
      gear: '2',
      wheels: 4,
      contact,
      spring,
      restLength: 0.3,
      travel: 0.2,
      waterDepth: 0,
      wetRoad: false,
      headlamps: false,
    };
    events.step(frame, out);
    // A pothole: the springs snap shut in one frame.
    spring.fill(0.2);
    expect(events.step(frame, out).map((shot) => shot.id)).toContain('suspension-bump');
    // Airborne, then down hard.
    contact.fill(0);
    for (let index = 0; index < 30; index += 1) events.step(frame, out);
    contact.fill(1);
    expect(events.step(frame, out).map((shot) => shot.id)).toContain('suspension-land');
    expect(events.step({ ...frame, headlamps: true }, out).map((shot) => shot.id)).toContain(
      'headlight-switch',
    );
  });
});

describe('the world around', () => {
  const night: NatureInput = { x: 0, z: 0, hour: 22, dark: 1, rain: 0, indoors: false };
  const level = (input: NatureInput, bed: (typeof NATURE_BEDS)[number]): number =>
    natureLevels(input, new Float32Array(NATURE_BEDS.length))[NATURE_BEDS.indexOf(bed)] ?? 0;

  it('rise and fall with the place, the hour, and the weather', () => {
    // Town at night: lamps buzz, no crickets; out in the country the crickets sing.
    expect(level(night, 'lamp-buzz')).toBeGreaterThan(0);
    expect(level(night, 'crickets-night')).toBe(0);
    expect(level({ ...night, x: 2_000, z: 2_000 }, 'crickets-night')).toBeGreaterThan(0);
    expect(level({ ...night, hour: 12, dark: 0 }, 'crowd-murmur')).toBeGreaterThan(0);
    expect(level(night, 'crowd-murmur')).toBe(0);
    // Indoors only the rain on the roof.
    expect(level({ ...night, indoors: true, rain: 1 }, 'rain-on-roof')).toBeGreaterThan(0);
    expect(level({ ...night, indoors: true, rain: 1 }, 'lamp-buzz')).toBe(0);
  });

  it('know when a building stands between a sound and the ears', () => {
    const box = [
      { x: 10, z: -5 },
      { x: 20, z: -5 },
      { x: 20, z: 5 },
      { x: 10, z: 5 },
    ];
    const occlusion = new BuildingOcclusion([box]);
    expect(occlusion.blocked(0, 0, 30, 0)).toBe(true);
    expect(occlusion.blocked(0, 0, 0, 30)).toBe(false);
    expect(occlusion.blocked(0, 10, 30, 10)).toBe(false);
  });
});
