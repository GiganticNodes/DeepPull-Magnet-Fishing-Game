import { soundSlotOf, type SoundSlotId } from '../../assets/manifest.ts';
import type { AudioEngine } from './engine.ts';
import { LoopVoice } from './loop-voice.ts';
import { OCCLUDED_HZ, OCCLUDED_LEVEL, OPEN_HZ, type BuildingOcclusion } from './occlusion.ts';
import { heardCars, type HeardCar } from './traffic-feed.ts';
import {
  ANGRY_HONK_SECONDS,
  createPassState,
  dopplerRate,
  nearestCars,
  passStep,
  trafficDistanceLevel,
  trafficDriveLevel,
  trafficEngineRate,
  trafficIdleShare,
  type Moving,
  type PassState,
} from './traffic-sound-model.ts';

/**
 * The ambient traffic, heard where it drives (audio v2, section A 4): the nearest
 * `TRAFFIC_VOICES` cars each get a positional engine (a driving loop and an idle loop that
 * crossfade by the car's speed), pitched by its speed and the Doppler shift of its velocity
 * against the listener's, fading with distance, and muffled when a building stands between.
 * Horns, hard brakes, and fast pass-bys sound from the car that makes them; the cars too far for
 * an engine of their own make the distant traffic bed. Public, purely visual state only.
 *
 * Measured choice of `TRAFFIC_VOICES`: Town holds 5 to 9 cars within 60 m on medium, and a car
 * past the sixth nearest is under -20 dB against the nearest, so 6 voices (12 loops at most,
 * each paused when silent) cover what is heard.
 */

export const TRAFFIC_VOICES = 6;
/** Seconds between two occlusion checks of one voice (staggered over the voices). */
const OCCLUSION_SECONDS = 0.25;
/** A car braking hard from above this speed (m/s) squeals. */
const BRAKE_FROM_SPEED = 7;
/** Horns, brakes, and pass-bys play only from cars this close (m). */
const EVENT_METERS = 60;
/** The distant bed counts cars between these distances (m). */
const DISTANT_FROM = 45;
const DISTANT_TO = 320;

/** The traffic's slots this module may play, for the wiring test. */
export const TRAFFIC_SLOTS: readonly SoundSlotId[] = [
  'traffic-engine-loop',
  'traffic-idle',
  'traffic-horn-short',
  'traffic-horn-angry',
  'traffic-brake',
  'traffic-pass-fast',
  'distant-traffic',
];

/** The model of the van: it takes the last take of the engine loop. */
const VAN_SLOT = 'ambient-car-2';

interface Voice {
  readonly mix: GainNode;
  readonly filter: BiquadFilterNode | undefined;
  readonly panner: PannerNode | undefined;
  drive: LoopVoice | undefined;
  readonly idle: LoopVoice;
  car: number;
  take: number;
  occluded: boolean;
  checkIn: number;
}

/** The listener: where the ears are and how they move. */
export interface Ears {
  x: number;
  y: number;
  z: number;
}

export class TrafficAudio {
  private readonly engine: AudioEngine;
  private readonly context: BaseAudioContext;
  private readonly output: AudioNode;
  private readonly occlusion: () => BuildingOcclusion | undefined;
  private readonly random: () => number;
  private readonly voices: Voice[] = [];
  private readonly nearest = new Int32Array(TRAFFIC_VOICES);
  private readonly scratch = new Float64Array(TRAFFIC_VOICES);
  private readonly distant: LoopVoice;
  private passes: PassState[] = [];
  private honks = new Float64Array(0);
  private braking = new Uint8Array(0);
  private readonly listener: Mutable<Moving> = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  private readonly source: Mutable<Moving> = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  private haveEars = false;
  private readonly distanceOf: (index: number) => number;
  private cars: readonly HeardCar[] = [];

  constructor(
    engine: AudioEngine,
    context: BaseAudioContext,
    output: AudioNode,
    ambience: AudioNode,
    occlusion: () => BuildingOcclusion | undefined,
    random: () => number = Math.random,
  ) {
    this.engine = engine;
    this.context = context;
    this.output = output;
    this.occlusion = occlusion;
    this.random = random;
    const factories = context as {
      createPanner?: () => PannerNode;
      createBiquadFilter?: () => BiquadFilterNode;
    };
    for (let index = 0; index < TRAFFIC_VOICES; index += 1) {
      const mix = context.createGain();
      const filter = factories.createBiquadFilter?.call(context);
      const panner = factories.createPanner?.call(context);
      let tail: AudioNode = mix;
      if (filter !== undefined) {
        filter.type = 'lowpass';
        filter.frequency.value = OPEN_HZ;
        tail.connect(filter);
        tail = filter;
      }
      if (panner !== undefined) {
        panner.panningModel = 'equalpower';
        // The distance law is ours (`trafficDistanceLevel`): the panner only places left and right.
        panner.distanceModel = 'linear';
        panner.refDistance = 1;
        panner.maxDistance = 100_000;
        panner.rolloffFactor = 0;
        tail.connect(panner);
        tail = panner;
      }
      tail.connect(output);
      this.voices.push({
        mix,
        filter,
        panner,
        drive: undefined,
        idle: new LoopVoice(engine, context, 'traffic-idle', { output: mix, random }),
        car: -1,
        take: -1,
        occluded: false,
        checkIn: (index / TRAFFIC_VOICES) * OCCLUSION_SECONDS,
      });
    }
    this.distant = new LoopVoice(engine, context, 'distant-traffic', { output: ambience, random });
    this.distanceOf = (index) => {
      const car = this.cars[index];
      if (!car?.active) return Infinity;
      return Math.hypot(car.x - this.listener.x, car.z - this.listener.z);
    };
  }

  /** One frame: `dt` seconds since the last, the ears where the camera is. */
  step(dt: number, ears: Ears): void {
    const cars = heardCars();
    this.cars = cars;
    if (this.passes.length !== cars.length) {
      this.passes = cars.map(() => createPassState());
      this.honks = new Float64Array(cars.length).fill(Number.NaN);
      this.braking = new Uint8Array(cars.length);
    }
    // The ears and how fast they move (for the Doppler shift).
    const listener = this.listener;
    if (this.haveEars && dt > 0) {
      const blend = Math.min(1, dt * 8);
      listener.vx += ((ears.x - listener.x) / dt - listener.vx) * blend;
      listener.vy += ((ears.y - listener.y) / dt - listener.vy) * blend;
      listener.vz += ((ears.z - listener.z) / dt - listener.vz) * blend;
    }
    listener.x = ears.x;
    listener.y = ears.y;
    listener.z = ears.z;
    this.haveEars = true;

    nearestCars(cars.length, this.distanceOf, this.nearest, this.scratch);
    // Voices keep their car while it stays among the nearest; free voices take the new ones.
    for (const voice of this.voices) {
      if (voice.car >= 0 && !this.nearest.includes(voice.car)) voice.car = -1;
    }
    for (const index of this.nearest) {
      if (index < 0 || this.voiceOf(index) !== undefined) continue;
      const free = this.voiceOf(-1);
      if (free !== undefined) this.assign(free, index);
    }
    for (const voice of this.voices) this.stepVoice(voice, dt);

    // Horns, brakes, and pass-bys from the cars near enough.
    let distant = 0;
    for (let index = 0; index < cars.length; index += 1) {
      const car = cars[index];
      if (!car?.active) continue;
      const distance = Math.hypot(car.x - listener.x, car.z - listener.z);
      if (distance >= DISTANT_FROM && distance <= DISTANT_TO) distant += 1;
      const honkBefore = this.honks[index] ?? Number.NaN;
      this.honks[index] = car.honkAt;
      const pass = this.passes[index];
      const braking = car.braking && Math.abs(car.speed) > BRAKE_FROM_SPEED;
      const wasBraking = this.braking[index] === 1;
      this.braking[index] = car.braking ? 1 : 0;
      if (distance > EVENT_METERS) {
        if (pass !== undefined) passStep(pass, distance, 0);
        continue;
      }
      if (!Number.isNaN(honkBefore) && car.honkAt !== honkBefore && Number.isFinite(car.honkAt)) {
        this.playFrom(
          car,
          car.blockedFor >= ANGRY_HONK_SECONDS ? 'traffic-horn-angry' : 'traffic-horn-short',
          0.8,
          distance,
        );
      }
      if (braking && !wasBraking) this.playFrom(car, 'traffic-brake', 0.6, distance);
      if (pass !== undefined) {
        const relative = Math.hypot(
          Math.sin(car.heading) * car.speed - listener.vx,
          Math.cos(car.heading) * car.speed - listener.vz,
        );
        const whoosh = passStep(pass, distance, relative);
        if (whoosh > 0) this.playFrom(car, 'traffic-pass-fast', whoosh, distance);
      }
    }
    this.distant.set(0.35 * Math.min(1, distant / 8), 1, dt);
  }

  /** How many cars have an engine voice now. */
  voiceCount(): number {
    let count = 0;
    for (const voice of this.voices) if (voice.car >= 0) count += 1;
    return count;
  }

  dispose(): void {
    for (const voice of this.voices) {
      voice.drive?.dispose();
      voice.idle.dispose();
      voice.mix.disconnect();
      voice.filter?.disconnect();
      voice.panner?.disconnect();
    }
    this.distant.dispose();
  }

  /** The voice playing car `index` (-1: a free voice), without a closure. */
  private voiceOf(index: number): Voice | undefined {
    for (const voice of this.voices) if (voice.car === index) return voice;
    return undefined;
  }

  private assign(voice: Voice, index: number): void {
    voice.car = index;
    const car = this.cars[index];
    const takes = soundSlotOf('traffic-engine-loop').files.length;
    const take =
      takes <= 1 ? 0 : car?.spec.slot === VAN_SLOT ? takes - 1 : index % Math.max(1, takes - 1);
    if (voice.take !== take || voice.drive === undefined) {
      voice.drive?.dispose();
      voice.drive = new LoopVoice(this.engine, this.context, 'traffic-engine-loop', {
        output: voice.mix,
        take,
        random: this.random,
      });
      voice.take = take;
    }
    voice.checkIn = 0;
  }

  private stepVoice(voice: Voice, dt: number): void {
    const car = voice.car >= 0 ? this.cars[voice.car] : undefined;
    if (!car?.active) {
      voice.drive?.set(0, 1, dt);
      voice.idle.set(0, 1, dt);
      return;
    }
    const listener = this.listener;
    const distance = Math.hypot(car.x - listener.x, car.z - listener.z);
    voice.checkIn -= dt;
    if (voice.checkIn <= 0) {
      voice.checkIn += OCCLUSION_SECONDS;
      const occluded = this.occlusion()?.blocked(listener.x, listener.z, car.x, car.z) === true;
      if (occluded !== voice.occluded) {
        voice.occluded = occluded;
        voice.filter?.frequency.setTargetAtTime(
          occluded ? OCCLUDED_HZ : OPEN_HZ,
          this.context.currentTime,
          0.08,
        );
      }
    }
    const source = this.source;
    source.x = car.x;
    source.y = listener.y - 1;
    source.z = car.z;
    source.vx = Math.sin(car.heading) * car.speed;
    source.vy = 0;
    source.vz = Math.cos(car.heading) * car.speed;
    const doppler = dopplerRate(source, listener);
    const level =
      trafficDistanceLevel(distance) *
      (voice.occluded ? OCCLUDED_LEVEL : 1) *
      (car.mode === 'crash' ? 0.4 : 1);
    const idle = trafficIdleShare(car.speed);
    voice.drive?.set(
      level * (1 - idle) * trafficDriveLevel(car.speed),
      trafficEngineRate(car.speed) * doppler,
      dt,
    );
    voice.idle.set(level * idle * 0.8, doppler, dt);
    const panner = voice.panner;
    if (panner !== undefined) {
      const time = this.context.currentTime;
      panner.positionX.setTargetAtTime(car.x, time, 0.02);
      panner.positionY.setTargetAtTime(listener.y - 1, time, 0.02);
      panner.positionZ.setTargetAtTime(car.z, time, 0.02);
    }
  }

  private playFrom(car: HeardCar, id: SoundSlotId, gain: number, distance: number): void {
    const occluded =
      this.occlusion()?.blocked(this.listener.x, this.listener.z, car.x, car.z) === true;
    this.engine.play(id, {
      gain:
        gain * Math.min(1, trafficDistanceLevel(distance) * 2) * (occluded ? OCCLUDED_LEVEL : 1),
      at: { x: car.x, y: this.listener.y - 1, z: car.z },
      refDistance: 1e6,
      ...(occluded ? { lowpass: OCCLUDED_HZ } : {}),
    });
  }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
