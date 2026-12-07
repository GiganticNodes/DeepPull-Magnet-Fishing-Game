import type { ToolClass } from '@deeppull/game-data';

import type { SoundSlotId } from '../../assets/manifest.ts';
import { currentWetness } from '../../scenes/sky/wet-surfaces.ts';
import { SKY } from '../../scenes/sky/sky-state.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  boarding,
  boardingFrame,
  createBoardingFrame,
  doorRelease,
  releasedDoor,
} from '../driving/boarding.ts';
import { gearFor, gearTop } from '../driving/powertrain.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { headlampDemand, headlampsWanted, lightConditionsInto } from '../driving/vehicle-lights.ts';
import { onAction } from '../input/input.ts';
import { VEHICLE_SPECS, wheelPlacements } from '../driving/vehicle-specs.ts';
import { vehicleWater } from '../driving/wading.ts';
import { waterSurfaceAt } from '../locations/water-surface.ts';
import { groundKindAt } from '../terrain/ground-kind.ts';
import { BOARDING_REF_DISTANCE, VEHICLE_MIX, dbToGain } from './audio-mix.ts';
import { BoardingSounds, type BoardingInput, type BoardingShot } from './boarding-sounds.ts';
import {
  ABS_LEVEL,
  BrakeSounds,
  brakePressure,
  createBrakeLoops,
  type BrakeFrame,
  type BrakeShot,
} from './brake-sounds.ts';
import type { AudioEngine, WorldPoint } from './engine.ts';
import { frictionNoise } from './friction-noise.ts';
import { impactSounds, scrapeLevel, scrapeSlot } from './impact-sounds.ts';
import { LoopVoice } from './loop-voice.ts';
import { engineSlot } from './slots.ts';
import { takeVehicleImpacts, vehicleFeed, type ImpactMaterial } from './vehicle-feed.ts';
import { VehicleEvents, type VehicleFrame, type VehicleShot } from './vehicle-events.ts';
import {
  ENGINE_LAYERS,
  TIRE_SURFACES,
  beepsInReverse,
  createLayerMix,
  engineKindOf,
  engineLayerMix,
  engineLayerSlot,
  engineRevs,
  followRevs,
  rattleLevel,
  rattleSlot,
  tireRollLevel,
  tireRollRate,
  tireRollSlot,
  tireSurfaceOf,
  whineLevel,
  whineRate,
  windLevel,
  windRate,
  type EngineKind,
  type TireSurface,
} from './vehicle-sound-model.ts';

/**
 * The player's vehicle, heard as it drives (audio v2, section A 1 to 3 and 5): the engine
 * layers by the real revs and load, the tires rolling on the ground under each wheel, the brakes
 * and the grip (`brake-sounds.ts`: the pads, the scrub and squeal of the tires from the grip
 * they really use, the ABS of an emergency stop, the handbrake, the settle after a stop, the
 * clunk of reverse), the wind and the gearbox, the rattles of
 * rough ground, the reverse beeper of the trucks, the wipers in the rain, crashes by material
 * and impulse, the scrape while the hull slides along something, and getting in and out.
 *
 * Every loop is a `LoopVoice` on one vehicle bus that sits at the vehicle (one panner for all),
 * stepped once a frame without allocation; loops that fall silent stop their sources. The engine
 * layers feed the bus through their own gain and a gentle low shelf (the body of the exhaust),
 * and the scrapes through theirs, so the engine is clearly over the tires and the wind
 * (`VEHICLE_MIX` in `audio-mix.ts`). Missing
 * files stay silent: while the engine layers or the new tire loops are not delivered, the old
 * single engine loop and tire loops of the first audio pass stand in.
 */

/** Old single loops that stand in while the new sets are missing. */
const OLD_TIRES: Readonly<Record<TireSurface, SoundSlotId>> = {
  asphalt: 'tires-asphalt',
  gravel: 'tires-gravel',
  grass: 'tires-mud',
  mud: 'tires-mud',
};

/** A puddle-wet road from this wetness on (`scenes/sky/wet-surfaces.ts`). */
const WET_ROAD = 0.5;
/** A scrape is still going while it was seen within this many physics steps. */
const SCRAPE_STEPS = 3;
/**
 * The physics feed counts as live while a step arrived within this many seconds. Frames come
 * two or three times faster than physics steps; between steps the feed keeps the last step's
 * pedals, contacts, and grip, which still hold. A longer gap means the physics stopped (the
 * world paused, the player left the wheel), and the feed no longer says anything.
 */
export const FEED_STALE_SECONDS = 0.25;

/** The loops that take turns by the ground or the vehicle, set every frame. */
const SLIDE_IDS = ['tire-squeal-loop', 'tire-slide-gravel', 'tire-slide-grass'] as const;
/** The loops of the brakes and the grip, on their own bus (`VEHICLE_MIX.brakeGainDb`). */
const BRAKE_LOOP_IDS: readonly SoundSlotId[] = [...SLIDE_IDS, 'brake-pad-loop'];
/**
 * The ABS of an emergency stop: the tires' squeal pulses as the valves let the wheels turn and
 * grab again, about this many times a second, by up to this share of its level.
 */
export const ABS_HZ = 11;
export const ABS_DEPTH = 0.55;
/** The band of the pads' friction stand-in follows the disc: hertz at a crawl and at speed. */
const PAD_BAND_LOW_HZ = 900;
const PAD_BAND_HIGH_HZ = 2_600;
const RATTLE_IDS = ['cargo-rattle', 'roof-rack-rattle'] as const;
const SCRAPE_IDS = ['scrape-loop-metal', 'scrape-loop-wood'] as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The continuous sounds of the vehicle, one steered voice each. */
const VEHICLE_LOOPS: readonly SoundSlotId[] = [
  'transmission-whine',
  'wind-speed',
  'reverse-beep',
  'cargo-rattle',
  'roof-rack-rattle',
  'scrape-loop-metal',
  'scrape-loop-wood',
  ...BRAKE_LOOP_IDS,
];

/** Slots that play a sound synthesized in the browser while their recording is missing. */
export const STAND_IN_SLOTS: readonly SoundSlotId[] = ['brake-pad-loop'];

/** The one-shots of the brakes and the grip (`brake-sounds.ts`). */
const BRAKE_SHOT_IDS: readonly SoundSlotId[] = [
  'handbrake',
  'handbrake-release',
  'vehicle-settle-creak',
  'reverse-engage-clunk',
  'gravel-spray',
  'mud-squelch',
];

/** The vehicle's slots this module may play, for the wiring test. */
export const VEHICLE_SLOTS: readonly SoundSlotId[] = [
  ...VEHICLE_LOOPS,
  ...BRAKE_SHOT_IDS,
  'wiper',
  'horn',
];

/** Seconds between two wiper sweeps in light rain and in a downpour. */
const WIPER_SECONDS = 1.7;
const WIPER_FAST_SECONDS = 1.05;

export class VehicleAudio {
  private readonly engine: AudioEngine;
  private readonly context: BaseAudioContext;
  private readonly random: () => number;
  private readonly bus: GainNode;
  /** The engine layers' gain, then their low shelf, into `bus`. */
  private readonly engineBus: GainNode;
  private readonly engineShelf: BiquadFilterNode | undefined;
  private readonly scrapeBus: GainNode;
  private readonly brakeBus: GainNode;
  /** The slides pass through it: the ABS pulses its gain. */
  private readonly absGain: GainNode;
  private readonly absDepth: GainNode | undefined;
  private readonly absPulse: OscillatorNode | undefined;
  /** The band-pass of the pads' friction stand-in, while their recording is missing. */
  private readonly padBand: BiquadFilterNode | undefined;
  private padBandHz = 0;
  private sentAbs = 0;
  /** A press of the horn key (H) waiting for the next frame, and its unsubscription. */
  private hornAsked = false;
  /** The restarts of an engine stalled in the water already heard (`vehicleWater`). */
  private restarts = vehicleWater.restarts;
  private readonly stopHorn: () => void;
  private readonly panner: PannerNode | undefined;
  private kind: EngineKind | undefined;
  private vehicleClass: ToolClass | undefined;
  private layers: LoopVoice[] = [];
  private oldEngine: LoopVoice | undefined;
  private readonly tires: LoopVoice[];
  private readonly oldTires: LoopVoice[];
  private readonly voices: Readonly<Record<string, LoopVoice>>;
  private readonly mix = createLayerMix();
  private readonly events: VehicleEvents;
  private readonly brakes = new BrakeSounds();
  private readonly brakeLoops = createBrakeLoops();
  private readonly brakeShots: BrakeShot[] = [];
  private readonly brakeFrame: Mutable<BrakeFrame> = {
    dt: 0,
    fresh: false,
    atWheel: false,
    running: false,
    speed: 0,
    pressure: 0,
    handbrake: false,
    grip: 0,
    inContact: 0,
    surface: 'asphalt',
    gear: '',
  };
  private readonly boardingSounds = new BoardingSounds();
  private readonly shots: VehicleShot[] = [];
  private readonly boardingShots: BoardingShot[] = [];
  private readonly frame = createBoardingFrame();
  private readonly share = new Float32Array(TIRE_SURFACES.length);
  private readonly at = { x: 0, y: 0, z: 0 };
  private revs = 0;
  private headlamps = false;
  private lastSteps = -1;
  /** Seconds since the physics feed last moved on. */
  private feedAge = Infinity;
  private wiperIn = 0;
  private placed = { x: Infinity, y: Infinity, z: Infinity };
  // Inputs of the steps, reused every frame.
  private readonly boardingInput: Mutable<BoardingInput> = {
    now: 0,
    driving: false,
    sequence: undefined,
    door: 0,
    passengerDoor: 0,
  };
  private readonly lights = { dark: 0, rain: 0, fog: 0 };
  private readonly eventFrame: Mutable<VehicleFrame>;
  private readonly onImpact: (speed: number, material: ImpactMaterial, metCar: boolean) => void;

  constructor(engine: AudioEngine, context: BaseAudioContext, random: () => number = Math.random) {
    this.engine = engine;
    this.context = context;
    this.random = random;
    this.events = new VehicleEvents(random);
    this.bus = context.createGain();
    const panner = (context as { createPanner?: () => PannerNode }).createPanner?.call(context);
    if (panner !== undefined) {
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = VEHICLE_MIX.refDistance;
      panner.maxDistance = 400;
      panner.rolloffFactor = 1;
      this.bus.connect(panner);
      panner.connect(engine.output('sfx'));
    } else {
      this.bus.connect(engine.output('sfx'));
    }
    this.panner = panner;
    this.engineBus = context.createGain();
    this.engineBus.gain.value = dbToGain(VEHICLE_MIX.engineGainDb);
    const shelf = (
      context as { createBiquadFilter?: () => BiquadFilterNode }
    ).createBiquadFilter?.call(context);
    if (shelf !== undefined) {
      shelf.type = 'lowshelf';
      shelf.frequency.value = VEHICLE_MIX.lowShelfHz;
      shelf.gain.value = VEHICLE_MIX.lowShelfDb;
      this.engineBus.connect(shelf);
      shelf.connect(this.bus);
    } else {
      this.engineBus.connect(this.bus);
    }
    this.engineShelf = shelf;
    this.scrapeBus = context.createGain();
    this.scrapeBus.gain.value = dbToGain(VEHICLE_MIX.scrapeGainDb);
    this.scrapeBus.connect(this.bus);
    this.brakeBus = context.createGain();
    this.brakeBus.gain.value = dbToGain(VEHICLE_MIX.brakeGainDb);
    this.brakeBus.connect(this.bus);
    this.absGain = context.createGain();
    this.absGain.connect(this.brakeBus);
    const pulse = (context as { createOscillator?: () => OscillatorNode }).createOscillator?.call(
      context,
    );
    if (pulse !== undefined) {
      pulse.type = 'triangle';
      pulse.frequency.value = ABS_HZ;
      const depth = context.createGain();
      depth.gain.value = 0;
      pulse.connect(depth);
      depth.connect(this.absGain.gain);
      pulse.start();
      this.absDepth = depth;
    }
    this.absPulse = pulse;
    // Until the pads' recording is delivered, a band of friction noise stands in for it.
    const band = engine.delivered('brake-pad-loop')
      ? undefined
      : (context as { createBiquadFilter?: () => BiquadFilterNode }).createBiquadFilter?.call(
          context,
        );
    if (band !== undefined) {
      band.type = 'bandpass';
      band.Q.value = 0.8;
      band.frequency.value = PAD_BAND_LOW_HZ;
      band.connect(this.brakeBus);
    }
    this.padBand = band;
    const busOf = (id: SoundSlotId): AudioNode =>
      (SCRAPE_IDS as readonly SoundSlotId[]).includes(id)
        ? this.scrapeBus
        : (SLIDE_IDS as readonly SoundSlotId[]).includes(id)
          ? this.absGain
          : id === 'brake-pad-loop'
            ? (this.padBand ?? this.brakeBus)
            : this.bus;
    const voice = (id: SoundSlotId): LoopVoice => {
      const output = busOf(id);
      const trim = (SCRAPE_IDS as readonly SoundSlotId[]).includes(id)
        ? this.scrapeBus.gain.value
        : BRAKE_LOOP_IDS.includes(id)
          ? this.brakeBus.gain.value
          : 1;
      return new LoopVoice(engine, context, id, {
        output,
        random,
        trim,
        ...(id === 'brake-pad-loop'
          ? { standIn: (made: BaseAudioContext) => frictionNoise(made) }
          : {}),
      });
    };
    this.tires = TIRE_SURFACES.map((surface) => voice(tireRollSlot(surface)));
    this.oldTires = TIRE_SURFACES.map((surface) => voice(OLD_TIRES[surface]));
    this.voices = Object.fromEntries(VEHICLE_LOOPS.map((id) => [id, voice(id)]));
    this.eventFrame = {
      dt: 0,
      kind: 'car',
      running: false,
      speed: 0,
      revs: 0,
      throttle: 0,
      brake: 0,
      gear: '',
      wheels: 0,
      contact: vehicleFeed.contact,
      spring: vehicleFeed.spring,
      restLength: 0.3,
      travel: 0.2,
      waterDepth: 0,
      wetRoad: false,
      headlamps: false,
    };
    this.stopHorn = onAction('horn', () => {
      this.hornAsked = true;
    });
    this.onImpact = (speed, material, metCar) => {
      for (const sound of impactSounds(speed, material, metCar, this.random)) {
        this.playAt(sound.id, sound.options.gain ?? 1, sound.options.delay ?? 0);
      }
    };
  }

  /** One frame: `dt` seconds since the last, `now` seconds on a steady clock. */
  step(dt: number, now: number): void {
    const world = useWorldStore.getState();
    const telemetry = vehicleTelemetry;
    if (world.vehicleClass !== this.vehicleClass) this.useClass(world.vehicleClass);
    const kind = this.kind ?? 'car';
    const spec = VEHICLE_SPECS[world.vehicleClass];
    const driving = world.mode === 'driving' && telemetry.present && world.trip?.tow !== true;

    // Getting in and out, as the doors move.
    const plan = boarding.plan;
    let door = 0;
    let passengerDoor = 0;
    if (plan !== undefined) {
      const elapsed = performance.now() / 1_000 - boarding.startedAt;
      boardingFrame(plan, elapsed, this.frame);
      door = this.frame.door;
      passengerDoor = this.frame.passengerDoor;
    }
    const clock = performance.now() / 1_000;
    door = Math.max(door, releasedDoor(doorRelease.driver, clock));
    passengerDoor = Math.max(passengerDoor, releasedDoor(doorRelease.passenger, clock));
    this.at.x = telemetry.x;
    this.at.y = telemetry.y + 0.6;
    this.at.z = telemetry.z;
    const input = this.boardingInput;
    input.now = now;
    input.driving = world.mode === 'driving';
    input.sequence = plan?.kind === 'enter' ? 'enter' : plan?.kind === 'exit' ? 'exit' : undefined;
    input.door = door;
    input.passengerDoor = passengerDoor;
    this.boardingSounds.step(input, this.boardingShots);
    for (const shot of this.boardingShots) {
      this.playAt(shot.id, 1, shot.delay, BOARDING_REF_DISTANCE);
    }
    // An engine stalled or drowned in the water is silent; its restart is heard (`wading.ts`).
    const running = driving && this.boardingSounds.engineOn && !vehicleWater.stalled;
    if (vehicleWater.restarts !== this.restarts) {
      this.restarts = vehicleWater.restarts;
      if (driving) this.playAt('engine-start', 0.9, 0, BOARDING_REF_DISTANCE);
    }

    // Place the bus at the vehicle.
    if (telemetry.present) this.place(telemetry.x, telemetry.y + 0.6, telemetry.z);

    const speed = telemetry.present ? telemetry.speed : 0;
    const moving = Math.abs(speed);
    const fresh = vehicleFeed.steps !== this.lastSteps;
    this.lastSteps = vehicleFeed.steps;
    this.feedAge = fresh ? 0 : this.feedAge + dt;
    // The feed holds between physics steps; it is live while steps keep coming.
    const atWheel = driving && this.feedAge < FEED_STALE_SECONDS;
    const throttle = atWheel ? vehicleFeed.throttle : running && moving > 1 ? 0.35 : 0;
    const brake = atWheel ? brakePressure(vehicleFeed.brake, vehicleFeed.handbrake) : 0;
    const driveRevs =
      telemetry.revs > 0
        ? telemetry.revs
        : moving > 0.1
          ? moving / Math.max(0.1, gearTop(spec, gearFor(spec, moving)))
          : 0;
    const target = engineRevs(kind, { revs: driveRevs, throttle, speed, running });
    this.revs = running ? followRevs(this.revs, target, dt) : 0;

    // The engine.
    engineLayerMix(kind, this.revs, throttle, this.mix);
    if (this.layers.length > 0) {
      for (let index = 0; index < ENGINE_LAYERS.length; index += 1) {
        const layer = ENGINE_LAYERS[index] ?? 'idle';
        this.layers[index]?.set(running ? this.mix.level[layer] : 0, this.mix.rate[layer], dt);
      }
      this.oldEngine?.set(0, 1, dt);
    } else {
      this.oldEngine?.set(running ? 0.8 : 0, 0.8 + 0.6 * this.revs, dt);
    }

    // The tires, per surface under each wheel in contact.
    this.share.fill(0);
    const wheels = wheelPlacements(spec);
    const wetness = currentWetness();
    const heading = telemetry.heading;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    let inContact = 0;
    for (let index = 0; index < wheels.length; index += 1) {
      const wheel = wheels[index];
      if (wheel === undefined) continue;
      if (atWheel && vehicleFeed.contact[index] !== 1) continue;
      inContact += 1;
      const x = telemetry.x + cos * wheel.x + sin * wheel.z;
      const z = telemetry.z - sin * wheel.x + cos * wheel.z;
      const surface = tireSurfaceOf(groundKindAt(x, z), wetness);
      const slot = TIRE_SURFACES.indexOf(surface);
      this.share[slot] = (this.share[slot] ?? 0) + 1;
    }
    let dominant: TireSurface = 'asphalt';
    let most = 0;
    const newTires = this.engine.delivered('tire-roll-asphalt');
    for (let index = 0; index < TIRE_SURFACES.length; index += 1) {
      const surface = TIRE_SURFACES[index] ?? 'asphalt';
      const count = this.share[index] ?? 0;
      if (count > most) {
        most = count;
        dominant = surface;
      }
      const level =
        telemetry.present && wheels.length > 0
          ? tireRollLevel(speed, surface, count / wheels.length)
          : 0;
      const rate = tireRollRate(speed);
      this.tires[index]?.set(newTires ? level : 0, rate, dt);
      this.oldTires[index]?.set(newTires ? 0 : level, rate, dt);
    }

    // The brakes and the grip, on the ground most wheels stand on.
    let grip = 0;
    if (atWheel) {
      for (let index = 0; index < vehicleFeed.wheels; index += 1) {
        grip = Math.max(grip, vehicleFeed.grip[index] ?? 0);
      }
    }
    const brakeFrame = this.brakeFrame;
    brakeFrame.dt = dt;
    brakeFrame.fresh = fresh;
    brakeFrame.atWheel = atWheel;
    brakeFrame.running = running;
    brakeFrame.speed = speed;
    brakeFrame.pressure = atWheel ? vehicleFeed.brake : 0;
    brakeFrame.handbrake = atWheel && vehicleFeed.handbrake;
    brakeFrame.grip = grip;
    brakeFrame.inContact = inContact;
    brakeFrame.surface = dominant;
    brakeFrame.gear = telemetry.gear;
    const loops = this.brakeLoops;
    this.brakes.step(brakeFrame, loops, this.brakeShots);
    for (const id of SLIDE_IDS) {
      this.voices[id]?.set(id === loops.slideId ? loops.slide : 0, loops.slideRate, dt);
    }
    this.voices['brake-pad-loop']?.set(loops.pad, loops.padRate, dt);
    this.steerBrakeColour(moving, loops.abs);
    for (const shot of this.brakeShots) this.playAt(shot.id, shot.gain, shot.delay);

    // Wind, the gearbox, the beeper, the wipers, the rattle.
    this.voices['wind-speed']?.set(telemetry.present ? windLevel(speed) : 0, windRate(speed), dt);
    this.voices['transmission-whine']?.set(
      running ? whineLevel(telemetry.gear, speed, throttle) : 0,
      whineRate(driveRevs),
      dt,
    );
    this.voices['reverse-beep']?.set(
      running && telemetry.gear === 'R' && beepsInReverse(kind) ? 0.5 : 0,
      1,
      dt,
    );
    // The wipers sweep while the engine runs in the rain, faster in a downpour.
    if (running && SKY.rainStrength > 0.05) {
      this.wiperIn -= dt;
      if (this.wiperIn <= 0) {
        this.wiperIn = SKY.rainStrength > 0.7 ? WIPER_FAST_SECONDS : WIPER_SECONDS;
        this.playAt('wiper', 0.35, 0);
      }
    } else {
      this.wiperIn = 0.4;
    }
    const rattle = rattleSlot(kind);
    for (const id of RATTLE_IDS) {
      this.voices[id]?.set(
        id === rattle && telemetry.present ? rattleLevel(this.events.springSpeed, speed) : 0,
        1,
        dt,
      );
    }

    // The horn, pressed at the wheel.
    if (this.hornAsked) {
      this.hornAsked = false;
      if (driving) this.playAt('horn', 0.85, 0);
    }

    // Crashes, and the scrape while the hull slides.
    takeVehicleImpacts(this.onImpact);
    const scraping = driving && vehicleFeed.steps - vehicleFeed.scrapeStep <= SCRAPE_STEPS;
    const scrapeId = scraping ? scrapeSlot(vehicleFeed.scrapeMaterial) : undefined;
    const scrape = scraping ? scrapeLevel(vehicleFeed.scrapeSpeed) : 0;
    for (const id of SCRAPE_IDS) {
      this.voices[id]?.set(id === scrapeId ? scrape : 0, 1, dt);
    }

    // One-shots of the drive.
    if (!driving) {
      this.events.reset();
      return;
    }
    const water = waterSurfaceAt(useLocationStore.getState().loaded, telemetry.x, telemetry.z);
    lightConditionsInto(SKY, this.lights);
    this.headlamps = headlampsWanted(this.headlamps, headlampDemand(this.lights));
    const frame = this.eventFrame;
    frame.dt = dt;
    frame.fresh = fresh;
    frame.kind = kind;
    frame.running = running;
    frame.speed = speed;
    frame.revs = this.revs;
    frame.throttle = throttle;
    frame.brake = brake;
    frame.gear = telemetry.gear;
    frame.wheels = atWheel ? vehicleFeed.wheels : 0;
    frame.restLength = vehicleFeed.restLength;
    frame.travel = vehicleFeed.travel;
    frame.waterDepth = water === undefined ? 0 : water.level - telemetry.y;
    frame.wetRoad = wetness >= WET_ROAD && dominant === 'asphalt';
    frame.headlamps = this.headlamps;
    this.events.step(frame, this.shots);
    for (const shot of this.shots) this.playAt(shot.id, shot.gain, 0);
  }

  /** Stops every voice of the vehicle. */
  dispose(): void {
    this.stopHorn();
    for (const voice of this.layers) voice.dispose();
    this.oldEngine?.dispose();
    for (const voice of [...this.tires, ...this.oldTires, ...Object.values(this.voices)]) {
      voice.dispose();
    }
    this.engineBus.disconnect();
    this.engineShelf?.disconnect();
    this.scrapeBus.disconnect();
    this.brakeBus.disconnect();
    this.absGain.disconnect();
    this.absDepth?.disconnect();
    this.padBand?.disconnect();
    try {
      this.absPulse?.stop();
    } catch {
      // Already stopped.
    }
    this.absPulse?.disconnect();
    this.bus.disconnect();
    this.panner?.disconnect();
  }

  private useClass(vehicleClass: ToolClass): void {
    this.vehicleClass = vehicleClass;
    this.kind = engineKindOf(vehicleClass);
    for (const voice of this.layers) voice.dispose();
    this.oldEngine?.dispose();
    const kind = this.kind;
    const layered = this.engine.delivered(engineLayerSlot(kind, 'idle'));
    this.layers = layered
      ? ENGINE_LAYERS.map(
          (layer) =>
            new LoopVoice(this.engine, this.context, engineLayerSlot(kind, layer), {
              output: this.engineBus,
              random: this.random,
              trim: this.engineBus.gain.value,
            }),
        )
      : [];
    this.oldEngine = new LoopVoice(this.engine, this.context, engineSlot(vehicleClass), {
      output: this.engineBus,
      random: this.random,
      trim: this.engineBus.gain.value,
    });
  }

  /** The pads' band by the disc's speed and the depth of the ABS pulse, sent when they change. */
  private steerBrakeColour(speed: number, abs: number): void {
    const time = this.context.currentTime;
    const band = this.padBand;
    if (band !== undefined) {
      const hz = PAD_BAND_LOW_HZ + (PAD_BAND_HIGH_HZ - PAD_BAND_LOW_HZ) * Math.min(1, speed / 15);
      if (Math.abs(hz - this.padBandHz) > 40) {
        this.padBandHz = hz;
        band.frequency.setTargetAtTime(hz, time, 0.05);
      }
    }
    const depth = ABS_DEPTH * Math.min(1, abs / ABS_LEVEL);
    if (this.absDepth !== undefined && Math.abs(depth - this.sentAbs) > 0.02) {
      this.sentAbs = depth;
      this.absDepth.gain.setTargetAtTime(depth, time, 0.04);
    }
  }

  private place(x: number, y: number, z: number): void {
    const panner = this.panner;
    if (panner === undefined) return;
    const last = this.placed;
    if (Math.abs(x - last.x) + Math.abs(y - last.y) + Math.abs(z - last.z) < 0.02) return;
    last.x = x;
    last.y = y;
    last.z = z;
    const time = this.context.currentTime;
    panner.positionX.setTargetAtTime(x, time, 0.015);
    panner.positionY.setTargetAtTime(y, time, 0.015);
    panner.positionZ.setTargetAtTime(z, time, 0.015);
  }

  private playAt(
    id: SoundSlotId,
    gain: number,
    delay: number,
    refDistance: number = VEHICLE_MIX.refDistance,
  ): void {
    const at: WorldPoint = { x: this.at.x, y: this.at.y, z: this.at.z };
    this.engine.play(id, { gain, delay, at, refDistance });
  }
}
