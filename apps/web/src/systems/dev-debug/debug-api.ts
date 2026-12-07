import type { ToolClass } from '@deeppull/game-data';
import type { AppBase } from 'playcanvas';

import { loadTrackerOf } from '../../assets/load-tracker.ts';
import { locationPath, type LocationSlug } from '../../assets/manifest.ts';
import {
  playerState,
  requestSpawn,
  requestStandAgain,
} from '../../entities/player/player-state.ts';
import { isDebugVisible, setDebugVisible } from '../../screens/debug/debug-visibility.ts';
import { compactCount, resolutionText } from '../../screens/debug/overlay-rows.ts';
import { worldCounters } from '../../screens/debug/world-counters.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldLoadStore } from '../../state/world-load-store.ts';
import { useWorldStore, type WorldState } from '../../state/world-store.ts';
import { isBoarding } from '../driving/boarding.ts';
import { triggerAction } from '../input/input.ts';
import { requestVehiclePlacement } from '../driving/placement-request.ts';
import { restingHeight } from '../driving/fall-recovery.ts';
import { onGround } from '../driving/route.ts';
import { vehicleTelemetry } from '../driving/telemetry.ts';
import { useSkyPin, type SkyPin } from '../time-of-day/world-time.ts';
import { QUIET_FRAMES, QUIET_MS } from '../world-readiness.ts';
import { areaAt, forwardOf } from '../world-layout.ts';
import {
  CAMERA_PRESETS,
  isCameraPreset,
  mergePin,
  parseClock,
  presetOf,
  vehicleKindOf,
  weatherPin,
  type CameraPlacement,
  type PinChange,
} from './commands.ts';
import {
  collidersNear,
  devPhysics,
  vehicleContacts,
  type ColliderEntry,
  type LoggedContact,
  type VehicleContact,
} from './collider-probe.ts';
import { useDevCamera } from './dev-camera.ts';
import { drawBreakdown, type DrawBreakdown } from './draw-probe.ts';
import { lightingReport, type LightingReport } from './lighting-probe.ts';
import { resolveSpot, spotList, type CustomSpot, type SpotTarget } from './spots.ts';

/**
 * The development debug API, `window.__deepPullDebug`: the commands a browser check uses
 * instead of walking, driving, and waiting (named spots, the clock, the weather, the vehicle,
 * the render preset, the traffic, camera presets, world readiness, and the debug overlay's
 * numbers). It moves the player and the parked vehicle off chain only, through the same paths
 * the game uses (`requestSpawn` when the player stands up, `requestVehiclePlacement`), and it
 * never sends a transaction, never changes what the chain says, and never reads or exposes a
 * decrypted or confidential value (CLAUDE.md section 9): everything it reads is public
 * presentation state. Installed by `scenes/DevDebug.tsx`, which only development builds load;
 * production builds contain none of it (`production-guard.ts`).
 */

/** The global the API lives on. */
export const DEBUG_GLOBAL = '__deepPullDebug';

/** Logged once when the API is installed. */
const INSTALLED_MESSAGE =
  'deepPullDebugInstalled: window.__deepPullDebug.help() lists the commands.';

/** The older development globals of single systems, still installed by their own modules. */
const ALIASES = {
  sky: 'deepPullSky',
  traffic: 'deepPullTraffic',
  dressing: 'deepPullDressing',
  animals: 'deepPullAnimals',
  ground: 'deepPullGround',
  grass: 'deepPullGrass',
  far: 'deepPullFar',
  worldLoad: '__deepPullWorldLoad',
  exit: '__deepPullExit',
  walk: '__deepPullWalk',
} as const;

/** The development switches of single systems (window flags read by their modules). */
const FLAGS = {
  lampsOff: '__deepPullLampsOff',
  blockDriverDoor: '__deepPullBlockDriverDoor',
  rawWalk: '__deepPullRawWalk',
} as const;

type FlagName = keyof typeof FLAGS;

/** How long a jump waits for its location to mount. */
const LOCATION_TIMEOUT_MS = 30_000;
/** How long a jump waits for the player to stand up at the spot. */
const STAND_TIMEOUT_MS = 6_000;
/** The player stands at the spot once within this distance of it. */
const STAND_REACH_METERS = 1.5;
/**
 * How far beside the player `spawnVehicle` parks the vehicle, center to center: its near side
 * (half the widest vehicle, the trucks' 1.22 m) stays clear of the player, and within the
 * Drive prompt's reach of the body (`BOARD_REACH_METERS`, 2.5 m) for every class. At 3.6 m the
 * car's side stood 2.75 m away, so the Drive prompt never offered the car at the spot (final
 * audit 77).
 */
const VEHICLE_BESIDE_METERS = 3;

/**
 * `exitVehicle` presses the vehicle key only below this speed, m/s: under the game's own
 * limit for getting out (`LEAVE_SPEED` in `systems/driving/leave-offer.ts`, 1 m/s).
 */
const EXIT_STILL_SPEED = 0.9;
/** How long `exitVehicle` waits for a rolling vehicle to stand still. */
const EXIT_STILL_WAIT_MS = 8_000;

export interface JumpResult {
  readonly ok: boolean;
  readonly spot: string;
  readonly at?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly heading: number;
  };
  readonly location?: LocationSlug;
  readonly note?: string;
  readonly ms: number;
}

export interface ReadyReport {
  readonly ok: boolean;
  readonly ms: number;
  readonly files: { readonly started: number; readonly settled: number; readonly failed: number };
  readonly waitingFor: readonly string[];
}

export interface F3Reading {
  readonly fps: number;
  readonly calls: number;
  readonly shadowCalls: number;
  readonly tris: number;
  readonly chunks: number;
  readonly res: string;
  readonly quality: string;
  readonly heapMB: number | undefined;
  readonly vramMB: number;
  readonly text: string;
}

export interface DebugApi {
  readonly help: () => string;
  readonly spots: () => readonly { readonly id: string; readonly name: string }[];
  readonly status: () => Record<string, unknown>;
  readonly jump: (spot: string | CustomSpot) => Promise<JumpResult>;
  readonly waitReady: (options?: { readonly timeoutMs?: number }) => Promise<ReadyReport>;
  readonly setTime: (time?: string | number | null) => SkyPin;
  readonly setWeather: (kind?: string, intensity?: string | number) => SkyPin;
  readonly spawnVehicle: (kind?: string | number) => Promise<Record<string, unknown>>;
  readonly enterVehicle: () => Promise<Record<string, unknown>>;
  readonly exitVehicle: () => Promise<Record<string, unknown>>;
  readonly setPreset: (preset: string) => Record<string, unknown>;
  readonly freezeTraffic: (on?: boolean) => string;
  readonly camera: (preset?: string | CameraPlacement) => string;
  readonly f3: (options?: {
    readonly settleMs?: number;
    readonly hide?: boolean;
  }) => Promise<F3Reading>;
  readonly flags: (flags?: Partial<Record<FlagName, boolean>>) => Record<FlagName, boolean>;
  readonly aliases: () => Record<string, string>;
  readonly lighting: () => LightingReport;
  readonly draws: (depth?: number, top?: number) => Promise<DrawBreakdown>;
  readonly colliders: (
    radius?: number,
    at?: { readonly x: number; readonly z: number },
    options?: { readonly ground?: boolean },
  ) => readonly ColliderEntry[] | string;
  readonly contacts: () => readonly VehicleContact[] | string;
  readonly showColliders: (on?: boolean, radius?: number) => string;
  readonly contactLog: (on?: boolean) => readonly LoggedContact[];
}

type Holder = Record<string, unknown>;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Resolves after the next animation frame. */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

/** Waits until `ready()` holds, frame by frame, at most `timeoutMs`. Returns whether it held. */
async function until(ready: () => boolean, timeoutMs: number): Promise<boolean> {
  const end = performance.now() + timeoutMs;
  while (performance.now() < end) {
    if (ready()) return true;
    await nextFrame();
  }
  return ready();
}

const round = (value: number, digits = 2) => Number(value.toFixed(digits));

/**
 * Keeps the vehicle class `spawnVehicle(kind)` asked for through the chain syncs of the world
 * store: a development presentation override only, cleared by `spawnVehicle('own')`. The chain
 * still holds the player's own vehicle; nothing is sent.
 */
function overrideVehicleClass(): {
  set: (vehicleClass: ToolClass | undefined) => void;
  get: () => ToolClass | undefined;
  restore: () => void;
} {
  let override: ToolClass | undefined;
  let chainClass: ToolClass = useWorldStore.getState().vehicleClass;
  const original = useWorldStore.getState().sync;
  const sync: WorldState['sync'] = (facts, start, offset) => {
    chainClass = facts.vehicleClass;
    original(override === undefined ? facts : { ...facts, vehicleClass: override }, start, offset);
  };
  useWorldStore.setState({ sync });
  return {
    set(vehicleClass) {
      override = vehicleClass;
      useWorldStore.setState({ vehicleClass: vehicleClass ?? chainClass });
    },
    get: () => override,
    restore() {
      if (useWorldStore.getState().sync === sync) useWorldStore.setState({ sync: original });
      if (override !== undefined) useWorldStore.setState({ vehicleClass: chainClass });
    },
  };
}

/** Builds the API over one engine application (for its load tracker and render statistics). */
export function createDebugApi(
  app: AppBase,
  vehicleClass = overrideVehicleClass(),
): DebugApi & {
  readonly dispose: () => void;
} {
  let jumping = false;

  const stanceOf = (slug: LocationSlug) => useLocationStore.getState().loaded[slug];

  const locationMounted = (slug: LocationSlug) => stanceOf(slug) !== undefined;

  const locationFailed = (slug: LocationSlug) =>
    loadTrackerOf(app)
      .counts()
      .failed.some((url) => url.includes(locationPath(slug)));

  /** Stands the player up at `target`, on foot, through the stand up of the on foot rig. */
  const standAt = async (target: SpotTarget): Promise<boolean> => {
    const { pose, y } = target;
    requestSpawn(y === undefined ? pose : { ...pose, y });
    const world = useWorldStore.getState();
    // On foot the rig stands up again in place; never through driving, which would take a
    // parked vehicle for a frame.
    if (world.mode === 'onFoot') requestStandAgain();
    else world.setMode('onFoot');
    return until(
      () =>
        playerState.onFoot &&
        Math.hypot(playerState.x - pose.x, playerState.z - pose.z) < STAND_REACH_METERS,
      STAND_TIMEOUT_MS,
    );
  };

  const jump = async (spot: string | CustomSpot): Promise<JumpResult> => {
    const started = performance.now();
    const label = typeof spot === 'string' ? spot : JSON.stringify(spot);
    const done = (result: Omit<JumpResult, 'ms' | 'spot'>): JumpResult => ({
      ...result,
      spot: label,
      ms: Math.round(performance.now() - started),
    });
    const world = useWorldStore.getState();
    if (world.area === 'road' || world.trip !== undefined) {
      return done({
        ok: false,
        note: 'A trip is under way: the chain decides where the player is until it ends.',
      });
    }
    if (isBoarding()) return done({ ok: false, note: 'The player is getting in or out.' });
    if (jumping) return done({ ok: false, note: 'Another jump is under way.' });
    jumping = true;
    try {
      let target = resolveSpot(spot, stanceOf);
      const slug = target.location;
      if (slug !== undefined && !locationMounted(slug)) {
        useLocationStore.getState().request(slug);
        await until(() => locationMounted(slug) || locationFailed(slug), LOCATION_TIMEOUT_MS);
        target = resolveSpot(spot, stanceOf);
      }
      const stood = await standAt(target);
      const chainArea = useWorldStore.getState().area;
      const spotArea = areaAt(target.pose.x, target.pose.z);
      const notes: string[] = [];
      if (target.provisional)
        notes.push(`${slug ?? 'the location'} did not mount: layout pose used.`);
      if (spotArea !== undefined && spotArea !== chainArea) {
        notes.push(
          `Placed off chain: the chain puts the player at area ${String(chainArea)}, so this place's panels and fishing need the trip (map travel).`,
        );
      }
      if (!stood) notes.push('The player did not reach the spot in time.');
      return done({
        ok: stood,
        at: {
          x: round(playerState.x),
          y: round(playerState.y),
          z: round(playerState.z),
          heading: round(playerState.heading, 3),
        },
        ...(slug === undefined ? {} : { location: slug }),
        ...(notes.length === 0 ? {} : { note: notes.join(' ') }),
      });
    } finally {
      jumping = false;
    }
  };

  const waitReady = async (options?: { readonly timeoutMs?: number }): Promise<ReadyReport> => {
    const started = performance.now();
    const end = started + (options?.timeoutMs ?? 60_000);
    let quietFrames = 0;
    let quietSince: number | undefined;
    let lastStarted = -1;
    let waitingFor: string[] = [];
    let ok = false;
    while (performance.now() < end) {
      await nextFrame();
      const now = performance.now();
      const counts = loadTrackerOf(app).counts();
      const { requested, loaded } = useLocationStore.getState();
      const locations = (Object.keys(requested) as LocationSlug[]).filter(
        (slug) => loaded[slug] === undefined && !locationFailed(slug),
      );
      waitingFor = [
        ...(useWorldLoadStore.getState().ready ? [] : ['loading screen']),
        ...(jumping ? ['jump'] : []),
        ...counts.pending.slice(0, 5),
        ...locations.map((slug) => `location ${slug}`),
      ];
      const quiet = waitingFor.length === 0 && counts.started === lastStarted;
      lastStarted = counts.started;
      if (!quiet) {
        quietFrames = 0;
        quietSince = undefined;
        continue;
      }
      quietSince ??= now;
      quietFrames += 1;
      if (quietFrames >= QUIET_FRAMES && now - quietSince >= QUIET_MS) {
        ok = true;
        break;
      }
    }
    const counts = loadTrackerOf(app).counts();
    return {
      ok,
      ms: Math.round(performance.now() - started),
      files: { started: counts.started, settled: counts.settled, failed: counts.failed.length },
      waitingFor,
    };
  };

  const setPin = (change: PinChange): SkyPin => {
    const sky = useSkyPin.getState();
    const next = mergePin(sky.pin, change);
    sky.setPin(next);
    return next;
  };

  const spawnVehicle = async (kind?: string | number) => {
    const wanted = vehicleKindOf(kind);
    const world = useWorldStore.getState();
    if (world.trip !== undefined || world.area === 'road') {
      return { ok: false, note: 'A trip is under way: the vehicle is on the route.' };
    }
    if (world.mode !== 'onFoot') return { ok: false, note: 'Get out first (exitVehicle).' };
    vehicleClass.set(wanted === 'own' ? undefined : wanted);
    // Beside the player on the right, facing the same way (a remounted class keeps the pose).
    const forward = forwardOf(playerState.heading);
    const beside = onGround({
      x: playerState.x - forward.z * VEHICLE_BESIDE_METERS,
      z: playerState.z + forward.x * VEHICLE_BESIDE_METERS,
      heading: playerState.heading,
    });
    // Off the terrain (a channel's bank, a quay) at the player's own height, not inside it.
    const pose = { ...beside, y: restingHeight(playerState.y, beside.y) };
    requestVehiclePlacement(pose);
    const placed = await until(
      () =>
        vehicleTelemetry.present &&
        Math.hypot(vehicleTelemetry.x - pose.x, vehicleTelemetry.z - pose.z) < 0.5,
      4_000,
    );
    return {
      ok: placed,
      vehicleClass: useWorldStore.getState().vehicleClass,
      override: vehicleClass.get() ?? 'none (the chain vehicle)',
      at: {
        x: round(vehicleTelemetry.x),
        y: round(vehicleTelemetry.y),
        z: round(vehicleTelemetry.z),
      },
    };
  };

  const enterVehicle = async () => {
    const world = useWorldStore.getState();
    if (world.trip !== undefined || world.area === 'road')
      return { ok: false, note: 'A trip is under way.' };
    if (world.mode === 'driving') return { ok: true, note: 'Already at the wheel.' };
    if (!vehicleTelemetry.present) return { ok: false, note: 'No vehicle in the world.' };
    // At the wheel at once, as when a trip sets off; `E` beside the door plays the walk and clip.
    world.setMode('driving');
    const seated = await until(() => !playerState.onFoot, 2_000);
    return { ok: seated, mode: useWorldStore.getState().mode };
  };

  const exitVehicle = async () => {
    if (useWorldStore.getState().mode !== 'driving') return { ok: true, note: 'Already on foot.' };
    // The game's own way out: the vehicle key once the vehicle stands still. The game ignores
    // the key while the vehicle still rolls (a coast after braking or reversing), so wait for it.
    const stopped = await until(
      () => Math.abs(vehicleTelemetry.speed) <= EXIT_STILL_SPEED,
      EXIT_STILL_WAIT_MS,
    );
    if (!stopped) {
      return {
        ok: false,
        mode: useWorldStore.getState().mode,
        speed: round(vehicleTelemetry.speed),
        note: 'The vehicle still rolls: brake to a stop, then get out.',
      };
    }
    // The key bound to the vehicle action (F by default), or the action itself when the player
    // left it without a key.
    const code = useSettingsStore.getState().bindings.vehicle[0];
    if (code === undefined) {
      triggerAction('vehicle');
    } else {
      const key = (type: 'keydown' | 'keyup') => {
        window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
      };
      key('keydown');
      await nextFrame();
      key('keyup');
    }
    const out = await until(() => playerState.onFoot, 4_000);
    return { ok: out, mode: useWorldStore.getState().mode };
  };

  const setPreset = (preset: string) => {
    const quality = presetOf(preset);
    if (quality === undefined) throw new RangeError('A preset is low, medium, or high.');
    useSettingsStore.getState().setQuality(quality);
    return { quality, note: 'Saved in the settings of this browser profile.' };
  };

  const freezeTraffic = (on = true) => {
    const traffic = (window as unknown as Holder)[ALIASES.traffic] as
      { readonly hold?: (on: boolean) => void } | undefined;
    if (traffic?.hold === undefined) return 'no traffic in the world';
    traffic.hold(on);
    return on ? 'traffic held away (no cars)' : 'traffic released';
  };

  const camera = (preset?: string | CameraPlacement) => {
    const { setView } = useDevCamera.getState();
    if (preset === undefined || typeof preset === 'string') {
      const name = preset ?? 'game';
      if (!isCameraPreset(name)) {
        throw new RangeError(`No camera preset "${name}". Use ${CAMERA_PRESETS.join(', ')}.`);
      }
      setView({ kind: 'preset', preset: name });
      return `camera ${name}`;
    }
    setView({ kind: 'fixed', placement: preset });
    return 'camera fixed';
  };

  const f3 = async (options?: { readonly settleMs?: number; readonly hide?: boolean }) => {
    const wasVisible = isDebugVisible();
    setDebugVisible(true);
    // The probe measures the frame rate over half second windows: a second gives a full one.
    if (!wasVisible) await sleep(options?.settleMs ?? 1_200);
    const counters = worldCounters;
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const reading: Omit<F3Reading, 'text'> = {
      fps: Math.round(counters.fps),
      calls: counters.drawCalls,
      shadowCalls: app.stats.drawCalls.shadow,
      tris: counters.triangles,
      chunks: counters.loadedChunks,
      res: resolutionText(counters),
      quality: useWorldStore.getState().quality,
      heapMB: memory === undefined ? undefined : Math.round(memory.usedJSHeapSize / 1_048_576),
      vramMB: Math.round(app.stats.vramTotalBytes / 1_048_576),
    };
    if (options?.hide === true) setDebugVisible(false);
    return {
      ...reading,
      text: `fps ${String(reading.fps)} calls ${compactCount(reading.calls)} (shadow ${String(reading.shadowCalls)}) tris ${compactCount(reading.tris)} chunks ${String(reading.chunks)} res ${reading.res} ${reading.quality} heap ${String(reading.heapMB ?? '-')} MB vram ${String(reading.vramMB)} MB`,
    };
  };

  const flags = (set?: Partial<Record<FlagName, boolean>>) => {
    const holder = window as unknown as Holder;
    for (const [name, value] of Object.entries(set ?? {}) as [FlagName, boolean | undefined][]) {
      if (value === undefined || !(name in FLAGS)) continue;
      if (value) holder[FLAGS[name]] = true;
      else Reflect.deleteProperty(holder, FLAGS[name]);
    }
    return Object.fromEntries(
      (Object.keys(FLAGS) as FlagName[]).map((name) => [name, holder[FLAGS[name]] === true]),
    ) as Record<FlagName, boolean>;
  };

  const status = () => {
    const world = useWorldStore.getState();
    return {
      ready: useWorldLoadStore.getState().ready,
      mode: world.mode,
      area: world.area,
      trip: world.trip === undefined ? null : { to: world.trip.to },
      focus: world.focus,
      quality: world.quality,
      setting: useSettingsStore.getState().quality,
      vehicleClass: world.vehicleClass,
      vehicleOverride: vehicleClass.get() ?? null,
      player: {
        x: round(playerState.x),
        y: round(playerState.y),
        z: round(playerState.z),
        heading: round(playerState.heading, 3),
        onFoot: playerState.onFoot,
      },
      vehicle: vehicleTelemetry.present
        ? {
            x: round(vehicleTelemetry.x),
            y: round(vehicleTelemetry.y),
            z: round(vehicleTelemetry.z),
          }
        : null,
      sky: useSkyPin.getState().pin,
      camera: useDevCamera.getState().view,
      locations: Object.keys(useLocationStore.getState().loaded),
    };
  };

  const help = () =>
    [
      'window.__deepPullDebug (development builds only):',
      '  jump(spot | {x, z, heading}) await; spots(): ' +
        spotList()
          .map((s) => s.name)
          .join(', '),
      '  waitReady({timeoutMs}) await: loading screen gone, no file in flight, locations mounted',
      "  setTime('21:00' | hours | null), setWeather('clear'|'overcast'|'rain'|'drizzle'|'heavy'|'auto', level | 0..1)",
      "  spawnVehicle('own'|'car'|'pickup'|'truck'|'crane') await, enterVehicle() await, exitVehicle() await",
      "  setPreset('low'|'medium'|'high'), freezeTraffic(on = true), camera(" +
        CAMERA_PRESETS.join('|') +
        ' | {position, look})',
      '  f3({settleMs, hide}) await: the debug overlay numbers; status(); flags({lampsOff, blockDriverDoor, rawWalk})',
      '  lighting(): the preset, the enabled lights, the clustered lighting settings, the sky light levels',
      '  draws(depth = 2, top = 40) await: the draw calls and triangles of the next frame by node path, shadows apart',
      '  colliders(radius = 15, {x, z}?, {ground}?): the Rapier colliders around the player or the vehicle, nearest first',
      '  contacts(): what the vehicle touches now; contactLog(on?): the non-ground contacts while driving (returns the log, on/off clears it)',
      '  showColliders(on = true, radius = 15): the collider debug draw (magenta lines) around the player or the vehicle',
      '  aliases: ' +
        Object.entries(ALIASES)
          .map(([key, name]) => `${key} = window.${name}`)
          .join(', '),
    ].join('\n');

  const aliases = () => ({ ...ALIASES });

  /** Where the physics commands look: the vehicle while the player drives, else the player. */
  const probeCenter = () =>
    useWorldStore.getState().mode === 'driving' && vehicleTelemetry.present
      ? { x: vehicleTelemetry.x, y: vehicleTelemetry.y, z: vehicleTelemetry.z }
      : { x: playerState.x, y: playerState.y, z: playerState.z };

  const vehicleAt = () =>
    vehicleTelemetry.present
      ? { x: vehicleTelemetry.x, y: vehicleTelemetry.y, z: vehicleTelemetry.z }
      : undefined;

  const colliders = (
    radius = 15,
    at?: { readonly x: number; readonly z: number },
    options?: { readonly ground?: boolean },
  ) => {
    const physics = devPhysics.current;
    if (physics === undefined) return 'no physics world';
    const center = at === undefined ? probeCenter() : { x: at.x, y: probeCenter().y, z: at.z };
    const vehicle = vehicleAt();
    return collidersNear(physics.world, center, radius, {
      skipGround: options?.ground !== true,
      ...(vehicle === undefined ? {} : { vehicle }),
    });
  };

  const contacts = () => {
    const physics = devPhysics.current;
    const vehicle = vehicleAt();
    if (physics === undefined) return 'no physics world';
    if (vehicle === undefined) return 'no vehicle in the world';
    return vehicleContacts(physics.world, vehicle);
  };

  const showColliders = (on = true, radius = 15) => {
    devPhysics.drawRadius = on ? Math.max(1, radius) : 0;
    return on ? `colliders drawn within ${String(radius)} m` : 'collider draw off';
  };

  const contactLog = (on?: boolean) => {
    const log = [...devPhysics.log];
    if (on !== undefined) {
      devPhysics.logging = on;
      devPhysics.log.length = 0;
    }
    return log;
  };

  return {
    help,
    spots: spotList,
    status,
    jump,
    waitReady,
    setTime: (time) => {
      if (time === undefined || time === null) return setPin({ hour: undefined });
      const hour = parseClock(time);
      if (hour === undefined) throw new RangeError("A time is 'hh:mm' from 00:00 to 24:00.");
      return setPin({ hour });
    },
    setWeather: (kind, intensity) => {
      const pin = weatherPin(kind, intensity);
      return setPin('weather' in pin ? pin : { weather: undefined, rain: undefined });
    },
    spawnVehicle,
    enterVehicle,
    exitVehicle,
    setPreset,
    freezeTraffic,
    camera,
    f3,
    flags,
    aliases,
    lighting: () => lightingReport(app),
    draws: (depth, top) => drawBreakdown(app, depth, top),
    colliders,
    contacts,
    showColliders,
    contactLog,
    dispose: () => {
      devPhysics.drawRadius = 0;
      devPhysics.logging = false;
      vehicleClass.restore();
      useDevCamera.getState().setView({ kind: 'preset', preset: 'game' });
    },
  };
}

/**
 * Puts the API on `window.__deepPullDebug`, with the older single-system globals reachable from
 * it (`__deepPullDebug.sky` is `window.deepPullSky`, and so on); the older globals stay where
 * they are. Development builds only. Returns the function that takes it away.
 */
export function installDebugApi(app: AppBase): () => void {
  if (!import.meta.env.DEV) return () => undefined;
  const api = createDebugApi(app);
  const holder = window as unknown as Holder;
  const exposed: Record<string, unknown> = { ...api };
  delete exposed.dispose;
  for (const [key, name] of Object.entries(ALIASES)) {
    Object.defineProperty(exposed, key, { enumerable: false, get: () => holder[name] });
  }
  holder[DEBUG_GLOBAL] = exposed;
  console.info(INSTALLED_MESSAGE);
  return () => {
    if (holder[DEBUG_GLOBAL] === exposed) Reflect.deleteProperty(holder, DEBUG_GLOBAL);
    api.dispose();
  };
}
