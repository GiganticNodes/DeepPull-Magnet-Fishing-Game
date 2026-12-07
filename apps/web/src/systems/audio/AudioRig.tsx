import { Vec3, type Entity } from 'playcanvas';
import { useEffect, useRef, useState } from 'react';

import { HAS_VOICE_LINES, SOUND_SLOTS, type SoundSlotId } from '../../assets/manifest.ts';
import { playerGait } from '../../entities/player/gait-feed.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { SKY } from '../../scenes/sky/sky-state.ts';
import { worldCounters } from '../../screens/debug/world-counters.ts';
import { buildingFootprints } from '../../screens/map/map-geometry.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { fishingLive, useFishingStore } from '../fishing/fishing-store.ts';
import { waterSurfaceAt } from '../locations/water-surface.ts';
import { crusherPlace, waterfallPlace as dressedWaterfall } from '../placement/lake-dressing.ts';
import { playerJump } from '../player/jump.ts';
import { playerWater } from '../player/water-state.ts';
import { groundKindAt } from '../terrain/ground-kind.ts';
import { bridgeOf, forwardOf, lakeSite, pointAlong, terrainHeight } from '../world-layout.ts';
import { tripPose } from '../world-sync.ts';
import { Acoustics, reverbZoneOf, type ReverbZone } from './acoustics.ts';
import { vehicleAudioAnchor } from './anchors.ts';
import { BodySounds } from './body-sounds.ts';
import { startDirector } from './director.ts';
import { createAudioEngine, type AudioEngine } from './engine.ts';
import { FishingAudio, type FishingPlaces } from './fishing-sounds.ts';
import { FootstepSounds, type FootInput, type FootShot } from './footstep-sounds.ts';
import { heardArea } from './heard-place.ts';
import { hushLiveLoops, liveLoopCount, liveLoops } from './loop-voice.ts';
import { NatureAudio, type NatureInput } from './nature-sounds.ts';
import { BuildingOcclusion } from './occlusion.ts';
import { outdoorConditions } from './sound-bus.ts';
import { SpatialListener, sharedAudioContext, type PositionalVoice } from './spatial.ts';
import { TrafficAudio, type Ears } from './traffic-audio.ts';
import { VehicleAudio } from './vehicle-audio.ts';
import { GESTURES, keepRunning, useUserActivation } from './unlock.ts';
import { VOICE_PRIORITY, WorldSound, type AudioSession } from './WorldSound.tsx';

/**
 * The audio of the world (PRD 16), mounted inside the world canvas so that the listener hangs
 * on the camera and engines, traffic, and the waterfall sound where they are.
 *
 * Nothing runs until there is something to hear: while no slot of the manifest is available
 * the rig renders nothing and never creates an audio context, and with files in place the
 * context starts on the player's first gesture. Music, ambience, and the sounds of actions are
 * store subscriptions (`startDirector`); the world's dynamic sounds (audio v2: the vehicle's
 * engine, tires, and impacts, the traffic, the feet, the fishing rig, nature, the rooms) are one
 * frame step (`DynamicSounds`) that reads public, purely visual state and allocates nothing per
 * frame; its cost shows in the F3 overlay.
 */

/** True once the asset pipeline delivered at least one sound or spoken line. */
const HAS_SOUND = HAS_VOICE_LINES || SOUND_SLOTS.some((slot) => slot.available);

/** The lake with the rock crusher: Quarry Lake. */
const CRUSHER_LAKE = 4;

/** The lake with the waterfall (PRD 15.3 group 2): Forest Lake. */
const WATERFALL_LAKE = 2;
/** The waterfall falls this far beyond the far shore, in meters. */
const WATERFALL_SETBACK = 10;

/** Engine pitch at rest and at full speed. */
const ENGINE_RATE_IDLE = 0.85;
const ENGINE_RATE_FULL = 1.45;
/** The speed in meters per second that plays the engine at full pitch. */
const ENGINE_FULL_SPEED = 25;
/** How fast the engine pitch follows the speed; higher is snappier. */
const ENGINE_RATE_DAMPING = 4;
/** Pitch changes smaller than this are not sent to the audio thread. */
const ENGINE_RATE_STEP = 0.01;

/**
 * Where the waterfall of Forest Lake sounds: at the waterfall of the lake's dressing
 * (`systems/placement/lake-dressing.ts`), else beyond the middle of its far shore.
 */
function waterfallPlace(): readonly [number, number, number] {
  const dressed = dressedWaterfall();
  if (dressed !== undefined) return [dressed.x, terrainHeight(dressed.x, dressed.z) + 2, dressed.z];
  const site = lakeSite(WATERFALL_LAKE);
  const forward = forwardOf(site.heading);
  const reach = site.size / 2 + WATERFALL_SETBACK;
  const x = site.center.x + forward.x * reach;
  const z = site.center.z + forward.z * reach;
  return [x, terrainHeight(x, z) + 2, z];
}

/** The listener takes the camera's pose after every other frame callback, before the voices. */
const LISTENER_PRIORITY = VOICE_PRIORITY - 1;

// Scratch vectors of the listener: one listener exists.
const EARS_AT = new Vec3();
const EARS_FORWARD = new Vec3();
const EARS_UP = new Vec3();

/**
 * Keeps the listener on the camera that renders now, while a positional sound plays: the ears
 * sit at the camera and face where it looks, gliding over the real time since the last frame.
 */
function ListenerOnCamera({ session }: { readonly session: AudioSession }) {
  const lastPlaced = useRef<number | undefined>(undefined);
  useFrame((state, delta) => {
    const { camera, elapsed } = state;
    const timeDelta = lastPlaced.current === undefined ? delta : elapsed - lastPlaced.current;
    lastPlaced.current = elapsed;
    EARS_AT.copy(camera.getPosition());
    EARS_FORWARD.copy(camera.forward);
    EARS_UP.copy(camera.up);
    session.listener.place(EARS_AT, EARS_FORWARD, EARS_UP, timeDelta);
  }, LISTENER_PRIORITY);
  return null;
}

// Scratch vectors of the engine: one engine plays at a time, and nothing allocates per frame.
const ENGINE_AT = new Vec3();
const ENGINE_BEFORE = new Vec3();

/**
 * The tow truck on a tow (the player's own vehicle is `VehicleAudio`'s). It sits on the vehicle
 * the driving system registered, else on the trip pose, else at the camera, and its pitch
 * follows the speed it moves at.
 */
function TowTruckSound({ session }: { readonly session: AudioSession }) {
  const group = useRef<Entity>(null);
  const sound = useRef<PositionalVoice>(null);
  const rate = useRef(ENGINE_RATE_IDLE);
  const placed = useRef(false);

  useFrame((state, delta) => {
    const holder = group.current;
    if (holder === null) return;
    const anchor = vehicleAudioAnchor();
    const { trip } = useWorldStore.getState();
    if (anchor !== undefined) {
      ENGINE_AT.copy(anchor.getPosition());
    } else if (trip !== undefined) {
      const pose = tripPose(trip, worldChainTime());
      ENGINE_AT.set(pose.x, terrainHeight(pose.x, pose.z) + 1, pose.z);
    } else {
      ENGINE_AT.copy(state.camera.getPosition());
    }
    const speed = placed.current && delta > 0 ? ENGINE_AT.distance(ENGINE_BEFORE) / delta : 0;
    ENGINE_BEFORE.copy(ENGINE_AT);
    placed.current = true;
    holder.setLocalPosition(ENGINE_AT);

    const share = Math.min(1, speed / ENGINE_FULL_SPEED);
    const target = ENGINE_RATE_IDLE + (ENGINE_RATE_FULL - ENGINE_RATE_IDLE) * share;
    const next = rate.current + (target - rate.current) * Math.min(1, delta * ENGINE_RATE_DAMPING);
    const current = sound.current;
    if (current !== null && Math.abs(next - current.getPlaybackRate()) >= ENGINE_RATE_STEP) {
      current.setPlaybackRate(next);
    }
    rate.current = next;
  });

  return (
    <Group ref={group} name="engine-sound">
      <WorldSound ref={sound} session={session} slot="tow-truck" refDistance={6} />
    </Group>
  );
}

/** The idle hum of the Quarry Lake rock crusher, where its dressing stands. */
function CrusherSound({ session }: { readonly session: AudioSession }) {
  const [place] = useState(() => {
    const at = crusherPlace();
    return at === undefined ? undefined : ([at.x, terrainHeight(at.x, at.z) + 2, at.z] as const);
  });
  if (place === undefined) return null;
  return (
    <Group position={place} name="crusher-sound">
      <WorldSound session={session} slot="quarry-crusher" refDistance={8} maxDistance={140} />
    </Group>
  );
}

/** Panels behind a building's door: steps inside sound on a hall floor, the world muffled. */
const INDOOR_PANELS = new Set(['merchant', 'workshop', 'museum']);

/** Meters of water over the base of the driven vehicle (as `vehicle-step.ts` measures it). */
function vehicleDepth(): number {
  const { x, y, z } = vehicleTelemetry;
  const water = waterSurfaceAt(useLocationStore.getState().loaded, x, z);
  return water === undefined ? 0 : water.level - y;
}

/**
 * The player's body in the water and the roof in the rain (`body-sounds.ts`), read once a frame
 * from public, purely visual state.
 */
function BodySoundsRig({ engine }: { readonly engine: AudioEngine }) {
  const body = useRef(new BodySounds());
  const loops = useRef<readonly SoundSlotId[]>([]);
  useFrame((_state, delta) => {
    const world = useWorldStore.getState();
    const driving = world.mode === 'driving' && vehicleTelemetry.present;
    const out = body.current.step({
      dt: delta,
      onFoot: playerState.onFoot,
      footSpeed: playerState.speed,
      water: playerWater.mode,
      splashes: playerWater.splashes,
      splashKind: playerWater.splashKind,
      climbSeconds: playerWater.climbSeconds,
      driving,
      vehicleSpeed: vehicleTelemetry.speed,
      vehicleDepth: driving ? vehicleDepth() : 0,
      raining: outdoorConditions().rain,
    });
    for (const id of out.once) engine.play(id);
    const wanted = out.loops;
    const before = loops.current;
    if (wanted.length !== before.length || wanted.some((id, index) => id !== before[index])) {
      loops.current = wanted;
      engine.setLoops('body', wanted);
    }
  });
  useEffect(
    () => () => {
      engine.setLoops('body', []);
    },
    [engine],
  );
  return null;
}

/** Meters from the Bridge Creek bridge within which the creek under it echoes. */
const UNDER_BRIDGE_METERS = 7;
/** Seconds between two looks at the room the player is in. */
const ROOM_SECONDS = 0.25;
/** How fast the measured audio time follows each frame (an exponential average). */
const COST_SMOOTHING = 0.05;
/**
 * Seconds without a world frame after which the world's loops fall silent: the world stopped
 * drawing (the museum pauses it, a panel or a Suspense boundary hides it), so nothing steers
 * the engine, the traffic, or the beds, which would otherwise hold their last level.
 */
export const STALL_SECONDS = 0.3;
/** Milliseconds between two looks for a stall. */
const STALL_CHECK_MS = 150;

/** The bridge's span as a segment on the ground, once. */
function bridgeSegment(): readonly [number, number, number, number] | undefined {
  for (const lakeId of [1, 2, 3, 4] as const) {
    const span = bridgeOf(lakeId);
    if (span === undefined) continue;
    const from = pointAlong(lakeId, span.start);
    const to = pointAlong(lakeId, span.end);
    return [from.x, from.z, to.x, to.z];
  }
  return undefined;
}

/** Meters from a point to the segment a-b. */
function segmentDistance(
  x: number,
  z: number,
  [ax, az, bx, bz]: readonly [number, number, number, number],
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const length = dx * dx + dz * dz;
  const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length)) : 0;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** What the dynamic sounds report for development checks (`window.__deepPullAudio`). */
export const dynamicAudioState = {
  zone: 'open' as ReverbZone,
  trafficVoices: 0,
  ms: 0,
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The reusable inputs of the frame step: nothing is allocated per frame. */
interface Scratch {
  readonly ears: Ears;
  readonly presence: { present: boolean; x: number; z: number };
  readonly vehiclePresence: { present: boolean; x: number; z: number };
  readonly zone: { panel: string | undefined; area: number | 'road'; underBridge: boolean };
  readonly nature: Mutable<NatureInput>;
  readonly feet: Mutable<FootInput>;
  readonly footShots: FootShot[];
  readonly angler: { x: number; y: number; z: number };
  readonly magnet: { x: number; y: number; z: number };
  readonly places: Mutable<FishingPlaces>;
  roomIn: number;
  readonly bridge: readonly [number, number, number, number] | undefined;
}

function createScratch(): Scratch {
  return {
    ears: { x: 0, y: 0, z: 0 },
    presence: { present: false, x: 0, z: 0 },
    vehiclePresence: { present: false, x: 0, z: 0 },
    zone: { panel: undefined, area: 'road', underBridge: false },
    nature: { x: 0, z: 0, hour: 12, dark: 0, rain: 0, indoors: false },
    feet: {
      dt: 0,
      onFoot: false,
      speed: 0,
      phase: 0,
      presence: 0,
      jog: 0,
      ticks: 0,
      ground: 'field',
      indoors: false,
      water: 'dry',
      jump: 'ground',
      jumped: false,
      impact: 0,
    },
    footShots: [],
    angler: { x: 0, y: 0, z: 0 },
    magnet: { x: 0, y: 0, z: 0 },
    places: { angler: { x: 0, y: 0, z: 0 }, magnet: undefined },
    roomIn: 0,
    bridge: bridgeSegment(),
  };
}

interface DynamicRig {
  readonly acoustics: Acoustics;
  readonly vehicle: VehicleAudio;
  readonly traffic: TrafficAudio;
  readonly nature: NatureAudio;
  readonly fishing: FishingAudio;
  readonly feet: FootstepSounds;
}

/**
 * The world's dynamic sounds (audio v2), one frame step for all: the player's vehicle
 * (`vehicle-audio.ts`), the traffic (`traffic-audio.ts`), the feet on the walk's foot contacts
 * (`footstep-sounds.ts`), the fishing rig (`fishing-sounds.ts`), nature and Town life
 * (`nature-sounds.ts`), and the room the player is in (`acoustics.ts`). Reusable inputs; the
 * time it takes is measured into the F3 overlay.
 */
function DynamicSounds({ session }: { readonly session: AudioSession }) {
  const rig = useRef<DynamicRig | undefined>(undefined);
  const lastFrameAt = useRef(performance.now());
  const [s] = useState(createScratch);

  // The loops go quiet while the world draws no frames, and come back with the next frame.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const stalled = (performance.now() - lastFrameAt.current) / 1_000;
      if (stalled >= STALL_SECONDS) hushLiveLoops(STALL_CHECK_MS / 1_000);
    }, STALL_CHECK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const { engine, listener } = session;
    const context = listener.context;
    const acoustics = new Acoustics(engine, context);
    let occlusion: BuildingOcclusion | undefined;
    const occlusionOf = (): BuildingOcclusion => {
      occlusion ??= new BuildingOcclusion(buildingFootprints());
      return occlusion;
    };
    const built: DynamicRig = {
      acoustics,
      vehicle: new VehicleAudio(engine, context),
      traffic: new TrafficAudio(
        engine,
        context,
        acoustics.outdoorSfx.input,
        acoustics.outdoorAmbience.input,
        occlusionOf,
      ),
      nature: new NatureAudio(engine, context, acoustics.outdoorAmbience.input),
      fishing: new FishingAudio(engine, context),
      feet: new FootstepSounds(),
    };
    rig.current = built;
    return () => {
      rig.current = undefined;
      built.vehicle.dispose();
      built.traffic.dispose();
      built.nature.dispose();
      built.fishing.dispose();
      built.acoustics.dispose();
    };
  }, [session]);

  useFrame((state, delta) => {
    const sounds = rig.current;
    if (sounds === undefined) return;
    const started = performance.now();
    lastFrameAt.current = started;
    const dt = Math.max(0, Math.min(0.1, delta));
    const now = started / 1_000;
    const world = useWorldStore.getState();
    const panel = usePlayerStore.getState().panel;
    const indoors = INDOOR_PANELS.has(panel ?? '');
    const camera = state.camera.getPosition();
    s.ears.x = camera.x;
    s.ears.y = camera.y;
    s.ears.z = camera.z;

    // The room: a look a few times a second.
    s.roomIn -= dt;
    if (s.roomIn <= 0) {
      s.roomIn = ROOM_SECONDS;
      s.presence.present = playerState.onFoot;
      s.presence.x = playerState.x;
      s.presence.z = playerState.z;
      s.vehiclePresence.present = vehicleTelemetry.present;
      s.vehiclePresence.x = vehicleTelemetry.x;
      s.vehiclePresence.z = vehicleTelemetry.z;
      s.zone.panel = panel;
      s.zone.area = heardArea(world.area, world.mode, s.presence, s.vehiclePresence);
      s.zone.underBridge =
        playerState.onFoot &&
        playerWater.mode !== 'dry' &&
        s.bridge !== undefined &&
        segmentDistance(playerState.x, playerState.z, s.bridge) < UNDER_BRIDGE_METERS;
      const zone = reverbZoneOf(s.zone);
      sounds.acoustics.update(zone);
      dynamicAudioState.zone = zone;
    } else {
      sounds.acoustics.update(sounds.acoustics.zone);
    }

    sounds.vehicle.step(dt, now);
    sounds.traffic.step(dt, s.ears);

    // The feet.
    const feet = s.feet;
    feet.dt = dt;
    feet.onFoot = playerState.onFoot;
    feet.speed = playerState.speed;
    feet.phase = playerGait.phase;
    feet.presence = playerGait.presence;
    feet.jog = playerGait.jog;
    feet.ticks = playerGait.ticks;
    feet.ground = playerState.onFoot ? groundKindAt(playerState.x, playerState.z) : 'field';
    feet.indoors = indoors;
    feet.water = playerWater.mode;
    feet.jump = playerJump.phase;
    feet.jumped = playerJump.jumped;
    feet.impact = playerJump.impact;
    feet.launchWet = playerJump.launchWet;
    feet.landWet = playerJump.landWet;
    feet.hop = playerJump.kind === 'hop';
    sounds.feet.step(feet, s.footShots);
    for (const shot of s.footShots) {
      session.engine.play(shot.id, {
        gain: shot.gain,
        at: { x: playerState.x, y: playerState.y + 0.1, z: playerState.z },
        refDistance: 4,
      });
    }

    // The fishing rig.
    const cast = useFishingStore.getState().cast;
    s.angler.x = playerState.x;
    s.angler.y = playerState.y + 1.2;
    s.angler.z = playerState.z;
    s.places.angler = s.angler;
    if (cast !== undefined) {
      s.magnet.x = cast.landing.x;
      s.magnet.y = lakeSite(cast.lakeId).waterLevel;
      s.magnet.z = cast.landing.z;
      s.places.magnet = s.magnet;
    } else {
      s.places.magnet = undefined;
    }
    sounds.fishing.step(
      cast,
      performance.now(),
      fishingLive.charging,
      fishingLive.power,
      s.places,
      dt,
    );

    // Nature and Town life.
    const nature = s.nature;
    nature.x = s.ears.x;
    nature.z = s.ears.z;
    nature.hour = SKY.hour;
    nature.dark = SKY.lampGlow;
    nature.rain = SKY.rainStrength;
    nature.indoors = indoors;
    sounds.nature.step(nature, dt, now);

    // What it cost.
    const spent = performance.now() - started;
    dynamicAudioState.ms += (spent - dynamicAudioState.ms) * COST_SMOOTHING;
    dynamicAudioState.trafficVoices = sounds.traffic.voiceCount();
    worldCounters.audioMs = dynamicAudioState.ms;
    worldCounters.audioVoices = liveLoopCount() + session.engine.shotCount();
  });
  return null;
}

function WaterfallSound({ session }: { readonly session: AudioSession }) {
  const [place] = useState(waterfallPlace);
  return (
    <Group position={place} name="waterfall-sound">
      <WorldSound session={session} slot="waterfall" refDistance={12} maxDistance={250} />
    </Group>
  );
}

/** The positional sounds of where the player is. The listener follows the camera always. */
function WorldSounds({ session }: { readonly session: AudioSession }) {
  const towing = useWorldStore((state) => state.trip?.tow === true);
  const atWaterfall = useWorldStore((state) => state.area === WATERFALL_LAKE);
  const atCrusher = useWorldStore((state) => state.area === CRUSHER_LAKE);
  return (
    <>
      <ListenerOnCamera session={session} />
      <BodySoundsRig engine={session.engine} />
      <DynamicSounds session={session} />
      {towing ? <TowTruckSound session={session} /> : null}
      {atWaterfall ? <WaterfallSound session={session} /> : null}
      {atCrusher ? <CrusherSound session={session} /> : null}
    </>
  );
}

/** The running audio: the listener, the engine, and the director, from mount to unmount. */
function AudioSessionRig() {
  const [session, setSession] = useState<AudioSession>();

  useEffect(() => {
    const context = sharedAudioContext();
    const listener = new SpatialListener(context);
    const engine = createAudioEngine({
      context,
      destination: listener.input,
      volumes: useSettingsStore.getState().volume,
    });
    const stopDirector = startDirector(engine);
    if (import.meta.env.DEV) {
      (window as { __deepPullAudio?: unknown }).__deepPullAudio = {
        state: () => ({
          ...engine.debugState(),
          context: context.state,
          loops: liveLoops(),
          zone: dynamicAudioState.zone,
          trafficVoices: dynamicAudioState.trafficVoices,
          frameMs: dynamicAudioState.ms,
        }),
      };
    }
    const stopRunning = keepRunning(context);
    setSession({ listener, engine });
    return () => {
      setSession(undefined);
      stopDirector();
      stopRunning();
      engine.dispose();
      listener.dispose();
      // Nothing plays any more: let the audio thread rest until the next session.
      context.suspend().catch(() => undefined);
    };
  }, []);

  return session === undefined ? null : <WorldSounds session={session} />;
}

/**
 * Creates the page's shared audio context inside the first gesture, which Safari requires for a
 * context to start, then runs the session.
 */
function UnlockedAudio() {
  const activated = useUserActivation();
  useEffect(() => {
    if (activated) return;
    const start = (): void => {
      sharedAudioContext()
        .resume()
        .catch(() => undefined);
    };
    for (const gesture of GESTURES) {
      window.addEventListener(gesture, start, { capture: true, passive: true, once: true });
    }
    return () => {
      for (const gesture of GESTURES) {
        window.removeEventListener(gesture, start, { capture: true });
      }
    };
  }, [activated]);
  return activated ? <AudioSessionRig /> : null;
}

/**
 * Slot of Task 6 in the world canvas. Renders nothing at all until the asset pipeline has
 * delivered a sound (see `AVAILABLE_SOUNDS` in the manifest).
 */
export function AudioRig() {
  return HAS_SOUND ? <UnlockedAudio /> : null;
}
