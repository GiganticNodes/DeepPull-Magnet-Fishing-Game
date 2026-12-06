import { LAKE_SIZE_METERS } from '@deeppull/game-data';
import { Vec3, type Entity } from 'playcanvas';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import type { SlotClips } from '../../assets/slot-clips.ts';
import { useFrame } from '../../engine/host/engine-context.ts';
import { interactionGroups } from '../../engine/physics/colliders.tsx';
import { usePhysics } from '../../engine/physics/physics-context.ts';
import type { RapierCollider } from '../../engine/physics/rapier.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { sightingMeters, type SpeciesId } from '../../knowledge/wildlife.ts';
import { FIREFLY_LAKES } from '../../scenes/sky/weather-effects.ts';
import { SKY } from '../../scenes/sky/sky-state.ts';
import {
  mountedLocationOf,
  useLocationStore,
  type MountedLocation,
} from '../../state/location-store.ts';
import { useWildlifeStore } from '../../state/wildlife-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import {
  BUMP_SOUNDS,
  FLEE_EXTRAS,
  FLEE_SOUNDS,
  IDLE_METERS,
  IDLE_SOUNDS,
  IdleCalls,
  knockGain,
} from '../../systems/audio/animal-sounds.ts';
import { emitSound } from '../../systems/audio/sound-bus.ts';
import { COLLISION_GROUP } from '../../systems/collision/collision-groups.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import {
  insideOutline,
  isDryFooting,
  worldToFrame,
} from '../../systems/locations/location-data.ts';
import { QUALITY_PRESETS, type Quality } from '../../systems/quality.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { RAINING_THRESHOLD } from '../../systems/weather/weather.ts';
import { lakeSite, terrainHeight } from '../../systems/world-layout.ts';
import { CAPSULE_RADIUS } from '../player/on-foot.ts';
import { playerState } from '../player/player-state.ts';
import {
  animalBody,
  carReaction,
  circleContact,
  insideCar,
  partBodies,
  syncBody,
  type CarBox,
  type Contact,
  type Point,
} from './animal-bodies.ts';
import {
  createAnimal,
  dodgeAnimal,
  hopHeight,
  shoveAnimal,
  startleAnimal,
  stepAnimal,
  type AnimalState,
  type BrainInput,
  type GroundProbe,
  type Threat,
} from './animal-brain.ts';
import { nearestFooting, townFooting } from './animal-footing.ts';
import { animalSlots, homeOf, seededRandom, type AnimalSlot, type Herd } from './habitats.ts';
import {
  SPECIES_TRAITS,
  clipOf,
  clipRate,
  isOut,
  type AnimalSpecies,
  type SpeciesTraits,
} from './species.ts';

/**
 * Slot of Task 5 (the living world): the animals of every area (PRD 5.3, 8.16, 15.3 group 11).
 * Each one idles, walks within its home, and flees from a moving vehicle or a player who walks
 * up to it (`animal-brain.ts`); day animals go out of sight at night and the shy ones in the
 * rain. They have no rigid bodies (ADR 0003): a ray down finds the ground they stand on, and a
 * capsule seen from above (`animal-bodies.ts`) keeps the player, the vehicle, and the other
 * animals out of them. Run into, an animal is shoved aside by its share of the push, startles,
 * and flees; one in the lane of a moving vehicle dodges out of it, and one the hull reaches
 * anyway is knocked out to the side. A species comes into the wildlife journal once the player
 * is close to one of them.
 *
 * Cost: the models of an animal are placed only while the camera is near its home, at most a
 * quality's cap of them, nearest first; the rest of the world's animals cost nothing. Placed
 * animals beyond the drawing distance are hidden and hold still. They read only public, local
 * facts (the player's and the vehicle's places, the clock, the weather), never game state.
 */

const SLOTS: readonly AnimalSlot[] = animalSlots();

/** Animals are placed within this distance of their home, in meters. */
const PLACE_METERS = 220;
/** And taken away again only beyond this one, so the edge does not flicker. */
const UNPLACE_METERS = PLACE_METERS + 40;
/** The most animals placed at once, per quality. */
const PLACED_CAP: Readonly<Record<Quality, number>> = { low: 12, medium: 24, high: 40 };
/** Beyond this distance from the camera an animal holds still, in meters. */
const THINK_METERS = 140;
/** An animal goes away or comes back (night, rain) only out of this distance from the camera. */
const UNSEEN_METERS = 40;
/** A vehicle slower than this, in meters per second, frightens nothing. */
const VEHICLE_THREAT_SPEED = 1.5;
/** Seconds between placement and sighting checks. */
const CHECK_SECONDS = 0.5;
/** Tries to find a starting point near home. */
const SPAWN_TRIES = 16;
/** A walking animal never climbs or drops more than this in one step, in meters. */
const STEP_CLIMB_METERS = 0.45;
/** Rays down start this far above the water or the ground. */
const RAY_RISE = 14;
/** Floating ducks sit this far into the water, in meters. */
const DUCK_DRAFT = 0.04;
/**
 * A sound of a fleeing animal plays only this close to the camera, at most this often (calls of
 * animals run into skip the wait; each sound slot keeps its own voices and cooldown). The tables
 * live in `systems/audio/animal-sounds.ts`.
 */
const SOUND_METERS = 30;
const SOUND_SECONDS = 3;
/** A blocked animal stops the walk until nothing has touched it for this long, in seconds. */
const BLOCK_HOLD_SECONDS = 0.25;
/** A vehicle slower than this, in meters per second, moves an animal out without a startle. */
const KNOCK_STARTLE_SPEED = 0.3;
/** A shove that moved less than this share of the way leaves the animal blocked. */
const SHOVE_FREE_SHARE = 0.9;

/** What the frame loop keeps of one animal. */
interface Runtime {
  state: AnimalState | undefined;
  /** Whether the species is out now (night, rain), with the hysteresis of `UNSEEN_METERS`. */
  out: boolean;
  /** Whether it showed in the last frame. */
  shown: boolean;
  /** Seconds a block lasts after the last touch (`BLOCK_HOLD_SECONDS`). */
  blockHold: number;
  readonly random: () => number;
}

const RAD_TO_DEG = 180 / Math.PI;

// Scratch of the frame loop: one callback at a time.
const CAMERA = new Vec3();
const WALKER: Threat = { x: 0, z: 0, reach: 0 };
const DRIVER: Threat = { x: 0, z: 0, reach: 0 };
const THREATS: Threat[] = [WALKER, DRIVER];
const CAR: CarBox = { x: 0, z: 0, heading: 0, halfWidth: 0, halfLength: 0, speed: 0 };
const CONTACT: Contact = { nx: 0, nz: 0, overlap: 0 };
const PART: Point = { x: 0, z: 0 };
/** The slots of the animals that have a body this frame, for the pairs that part. */
const ACTIVE: number[] = [];

/**
 * The location whose ground a herd stands on: its site's (Bridge Creek), its lake's, or none in
 * Town (the region's ground); null while that location is not in the scene.
 */
function groundLocationOf(herd: Herd): MountedLocation | undefined | null {
  if (herd.site !== undefined) return useLocationStore.getState().loaded[herd.site] ?? null;
  if (herd.area === 0) return undefined;
  return mountedLocationOf(herd.area) ?? null;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function placedKey(placed: readonly boolean[]): string {
  return placed.map((value) => (value ? '1' : '0')).join('');
}

/**
 * True for a collider of a group of solids (a rock, a building, a trunk, a bench). The ground
 * keeps the default groups, a member of every group, `world` included.
 */
function isSolid(collider: RapierCollider): boolean {
  const memberships = collider.collisionGroups() >>> 16;
  if ((memberships & (1 << COLLISION_GROUP.world)) !== 0) return false;
  const solid =
    (1 << COLLISION_GROUP.bulk) | (1 << COLLISION_GROUP.thin) | (1 << COLLISION_GROUP.character);
  return (memberships & solid) !== 0;
}

/** True for a collider that rides on a body that moves: a vehicle, never ground to stand on. */
function isMoving(collider: RapierCollider): boolean {
  const parent = collider.parent();
  return parent !== null && !parent.isFixed();
}

export function Animals() {
  const { world, rapier } = usePhysics();
  const reducedMotion = useReducedMotion();
  const roots = useRef<(Entity | null)[]>([]);
  const clips = useRef<(SlotClips | undefined)[]>([]);
  const [placed, setPlaced] = useState<readonly boolean[]>(() => SLOTS.map(() => false));
  const placedRef = useRef(placed);
  placedRef.current = placed;

  const runtimes = useMemo<Runtime[]>(
    () =>
      SLOTS.map((_, index) => ({
        state: undefined,
        out: true,
        shown: false,
        blockHold: 0,
        random: seededRandom(0x5eed + index * 7919),
      })),
    [],
  );

  /** Ground probes: a ray straight down, kept and reused. */
  const probe = useMemo(() => {
    const ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    const flags = (rapier.QueryFilterFlags.EXCLUDE_DYNAMIC |
      rapier.QueryFilterFlags.EXCLUDE_KINEMATIC |
      rapier.QueryFilterFlags.EXCLUDE_SENSORS) as Parameters<typeof world.castRay>[3];
    // The characters of Town and the angler are solids an animal walks around.
    const groups = interactionGroups(COLLISION_GROUP.query, [
      COLLISION_GROUP.world,
      COLLISION_GROUP.bulk,
      COLLISION_GROUP.thin,
      COLLISION_GROUP.character,
    ]);
    const context = {
      location: undefined as MountedLocation | undefined,
      species: 'dog' as AnimalSpecies,
      /** The height the animal stands at now; NaN while it is placed the first time. */
      fromY: Number.NaN,
      /** The vehicle's box: no animal stands in it (its body is kinematic while parked). */
      car: undefined as CarBox | undefined,
    };
    // In a lake area the region's heightfield gives way to the location's own ground.
    const skipHeightfield = (candidate: RapierCollider): boolean =>
      candidate.shapeType() !== rapier.ShapeType.HeightField;

    const castDown = (x: number, top: number, z: number) => {
      ray.origin.x = x;
      ray.origin.y = top;
      ray.origin.z = z;
      return world.castRay(
        ray,
        RAY_RISE * 2,
        true,
        flags,
        groups,
        undefined,
        undefined,
        context.location === undefined ? undefined : skipHeightfield,
      );
    };

    const climbable = (height: number): boolean =>
      Number.isNaN(context.fromY) || Math.abs(height - context.fromY) <= STEP_CLIMB_METERS;

    const ground: GroundProbe = (x, z) => {
      const traits = SPECIES_TRAITS[context.species];
      const { location, car } = context;
      if (car !== undefined && insideCar(car, x, z, traits.bodyRadius)) return undefined;
      if (location === undefined) {
        // Town: the region's ground, never a building, a bench, a vehicle, or a lamp post.
        const floor = terrainHeight(x, z);
        const hit = castDown(x, floor + RAY_RISE, z);
        const height = townFooting(
          floor,
          hit === null
            ? undefined
            : {
                height: floor + RAY_RISE - hit.timeOfImpact,
                solid: isSolid(hit.collider),
                moving: isMoving(hit.collider),
              },
        );
        return height !== undefined && climbable(height) ? height : undefined;
      }
      const level = location.data.water.level;
      const hit = castDown(x, level + RAY_RISE, z);
      const height = hit === null ? undefined : level + RAY_RISE - hit.timeOfImpact;
      if (traits.swims) {
        const point = worldToFrame(location.frame, x, z);
        if (!insideOutline(location.data.water.outline, point.across, point.toward)) {
          return undefined;
        }
        return height === undefined || height < level ? level - DUCK_DRAFT : undefined;
      }
      if (hit === null || height === undefined) return undefined;
      if (isMoving(hit.collider)) return undefined;
      const own = location.colliders.has(hit.collider.handle);
      // The eagle perches on rocks as well as on the ground; the others stand on the ground.
      if (!own && !(traits.perches && isSolid(hit.collider))) return undefined;
      if (!isDryFooting(height, level)) return undefined;
      return climbable(height) ? height : undefined;
    };
    return { context, ground };
  }, [world, rapier]);

  // Development builds only: `window.deepPullAnimals()` lists the animals, for checking a
  // scene by hand or from a browser driver. Nothing of it ships to players.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const holder = window as Window & { deepPullAnimals?: () => unknown };
    const inspect = () =>
      SLOTS.map((slot, index) => {
        const runtime = runtimes[index];
        const state = runtime?.state;
        return {
          species: slot.herd.species,
          area: slot.herd.area,
          placed: placedRef.current[index] === true,
          model: clips.current[index] !== undefined,
          shown: runtime?.shown ?? false,
          at:
            state === undefined
              ? null
              : [state.x, state.y, state.z].map((value) => Math.round(value * 100) / 100),
          mode: state?.mode ?? null,
          startled: (state?.startle ?? 0) > 0,
          blocked: animalBody(index).blocked,
        };
      });
    // Sets an animal down at a point of its ground, for staging a check by hand.
    const put = (index: number, x: number, z: number, heading = 0): boolean => {
      const slot = SLOTS[index];
      const state = runtimes[index]?.state;
      if (slot === undefined || state === undefined) return false;
      probe.context.location = groundLocationOf(slot.herd) ?? undefined;
      probe.context.species = slot.herd.species;
      probe.context.fromY = Number.NaN;
      const y = probe.ground(x, z);
      if (y === undefined) return false;
      Object.assign(state, { x, y, z, heading, targetX: x, targetZ: z, mode: 'idle', timer: 4 });
      return true;
    };
    const player = () => ({ ...playerState });
    const vehicle = () => ({ ...vehicleTelemetry });
    const hook = Object.assign(inspect, { put, player, vehicle });
    holder.deepPullAnimals = hook;
    return () => {
      if (holder.deepPullAnimals === hook) delete holder.deepPullAnimals;
    };
  }, [runtimes, probe]);

  const clock = useRef({ check: 0, sound: -Infinity });
  const idleCalls = useRef(new IdleCalls(Math.random));
  /** The brain's input, reused for every animal. */
  const input = useMemo<Mutable<BrainInput>>(
    () => ({ delta: 0, random: Math.random, threats: THREATS, ground: probe.ground, reach: 0 }),
    [probe],
  );

  /** Sets the probe up for an animal; false while its area is not loaded. */
  const aim = (slot: AnimalSlot, fromY: number): boolean => {
    const location = groundLocationOf(slot.herd);
    if (location === null) return false;
    probe.context.location = location;
    probe.context.species = slot.herd.species;
    probe.context.fromY = fromY;
    return true;
  };

  /** Finds a starting point near home: the highest of several for a perching bird. */
  const spawn = (slot: AnimalSlot, runtime: Runtime): AnimalState | undefined => {
    if (!aim(slot, Number.NaN)) return undefined;
    const home = homeOf(slot.herd);
    const traits = SPECIES_TRAITS[slot.herd.species];
    let best: { x: number; y: number; z: number } | undefined;
    for (let attempt = 0; attempt < SPAWN_TRIES; attempt += 1) {
      const angle = runtime.random() * Math.PI * 2;
      const reach = Math.sqrt(runtime.random()) * slot.herd.radius;
      const x = home.x + Math.sin(angle) * reach;
      const z = home.z + Math.cos(angle) * reach;
      const y = probe.ground(x, z);
      if (y === undefined) continue;
      if (best === undefined || (traits.perches && y > best.y)) best = { x, y, z };
      if (!traits.perches) break;
    }
    if (best === undefined) return undefined;
    return createAnimal(
      home.x,
      home.z,
      slot.herd.radius,
      best.x,
      best.y,
      best.z,
      runtime.random() * Math.PI * 2,
    );
  };

  /** Plays an animal's sound when the camera is close, at most every `SOUND_SECONDS`. */
  const soundOf = (
    sounds: Readonly<Partial<Record<AnimalSpecies, Parameters<typeof emitSound>[0]>>>,
    species: AnimalSpecies,
    distance: number,
    elapsed: number,
    urgent = false,
  ): void => {
    const sound = sounds[species];
    if (sound === undefined || distance >= SOUND_METERS) return;
    if (!urgent && elapsed - clock.current.sound <= SOUND_SECONDS) return;
    clock.current.sound = elapsed;
    emitSound(sound);
    const extra = FLEE_EXTRAS[species];
    if (extra !== undefined && sounds === FLEE_SOUNDS) emitSound(extra, { delay: 0.1 });
  };

  /**
   * What touches the animal this frame, before its brain steps: the walk's shove and bump, and
   * the vehicle. Returns true when it was startled.
   */
  const collide = (index: number, state: AnimalState, traits: SpeciesTraits, delta: number) => {
    const runtime = runtimes[index];
    const body = animalBody(index);
    if (runtime === undefined) return false;
    // The shove the walk queued in the physics steps since the last frame.
    if (body.shoveX !== 0 || body.shoveZ !== 0) {
      const moved = shoveAnimal(state, body.shoveX, body.shoveZ, input);
      if (moved < SHOVE_FREE_SHARE) body.blocked = true;
      body.shoveX = 0;
      body.shoveZ = 0;
    }
    // Once blocked, it stops the walk until the player has let go of it for a moment.
    runtime.blockHold = body.touched ? BLOCK_HOLD_SECONDS : runtime.blockHold - delta;
    if (runtime.blockHold <= 0) body.blocked = false;
    body.touched = false;
    let startled = false;
    if (body.bumped) {
      body.bumped = false;
      if (!reducedMotion) {
        startled = startleAnimal(state, traits, body.bumpX, body.bumpZ, runtime.random);
      }
    }
    const car = probe.context.car;
    if (car === undefined) return startled;
    const reaction = carReaction(car, state.x, state.z, traits.bodyRadius, input.reach ?? 0);
    if (reaction.kind === 'knock') {
      // The hull reached it: out to the nearer side, or the other side when that is walled.
      if (shoveAnimal(state, reaction.x, reaction.z, input) < 1) {
        shoveAnimal(state, reaction.altX, reaction.altZ, input);
      }
      // A vehicle that only stands there moves it out quietly (it was parked on the animal).
      if (!reducedMotion && Math.abs(car.speed) > KNOCK_STARTLE_SPEED) {
        emitSound('vehicle-hit-animal', { gain: knockGain(car.speed) });
        // Startled anew, and off sideways out of the lane, never ahead of the vehicle.
        const length = Math.hypot(reaction.x, reaction.z);
        state.panic = 0;
        state.startle = 0;
        const fled =
          length > 1e-6 &&
          dodgeAnimal(state, traits, reaction.x / length, reaction.z / length, traits.bumpMeters);
        startled = fled || startleAnimal(state, traits, car.x, car.z, runtime.random) || startled;
      }
    } else if (reaction.kind === 'dodge' && !reducedMotion) {
      startled = dodgeAnimal(state, traits, reaction.x, reaction.z, reaction.meters) || startled;
    }
    return startled;
  };

  useFrame(({ camera, elapsed }, delta) => {
    const quality = useWorldStore.getState().quality;
    const drawMeters = Math.min(QUALITY_PRESETS[quality].loadRadius, PLACE_METERS);
    CAMERA.copy(camera.getPosition());
    const raining = SKY.rain >= RAINING_THRESHOLD;

    // The threats: the player on foot, or the vehicle while it moves.
    const vehicle = vehicleTelemetry.present ? vehicleTelemetry : undefined;
    const vehicleSpeed = vehicle === undefined ? 0 : Math.abs(vehicle.speed);
    WALKER.x = playerState.x;
    WALKER.z = playerState.z;
    DRIVER.x = vehicle?.x ?? 0;
    DRIVER.z = vehicle?.z ?? 0;
    const driving = vehicle !== undefined && vehicleSpeed > VEHICLE_THREAT_SPEED;
    if (vehicle === undefined) {
      probe.context.car = undefined;
    } else {
      const spec = VEHICLE_SPECS[useWorldStore.getState().vehicleClass];
      CAR.x = vehicle.x;
      CAR.z = vehicle.z;
      CAR.heading = vehicle.heading;
      CAR.halfWidth = spec.width / 2;
      CAR.halfLength = spec.length / 2;
      CAR.speed = vehicle.speed;
      probe.context.car = CAR;
    }

    // Twice a second: which animals are placed, and what the player has seen.
    clock.current.check -= delta;
    const checking = clock.current.check <= 0;
    if (checking) {
      clock.current.check = CHECK_SECONDS;
      const next = choosePlaced(placedRef.current, PLACED_CAP[quality]);
      if (placedKey(next) !== placedKey(placedRef.current)) setPlaced(next);
    }
    const watching = playerState.onFoot || vehicle === undefined ? playerState : vehicle;
    const observerX = watching.x;
    const observerZ = watching.z;
    input.delta = Math.min(delta, 0.1);
    ACTIVE.length = 0;

    for (const [index, slot] of SLOTS.entries()) {
      const root = roots.current[index];
      const runtime = runtimes[index];
      const body = animalBody(index);
      body.active = false;
      if (root === null || root === undefined || runtime === undefined) continue;
      if (placedRef.current[index] !== true) continue;
      // A start is looked for at the checks only: an area still loading costs no rays.
      if (runtime.state === undefined && checking) runtime.state = spawn(slot, runtime);
      // Twice a second: one that stands where it may not (a vehicle parked on it, a surface
      // that moved) is set down on the ground beside it, or sent home.
      if (runtime.state !== undefined && checking && aim(slot, Number.NaN)) {
        const spot = runtime.state;
        if (probe.ground(spot.x, spot.z) === undefined) {
          const beside = nearestFooting(spot.x, spot.z, probe.ground);
          if (beside === undefined) runtime.state = spawn(slot, runtime);
          else Object.assign(spot, beside, { targetX: beside.x, targetZ: beside.z });
        }
      }
      const state = runtime.state;
      if (state === undefined) {
        root.enabled = false;
        continue;
      }
      const species = slot.herd.species;
      const traits = SPECIES_TRAITS[species];
      const distance = Math.hypot(state.x - CAMERA.x, state.z - CAMERA.z);

      // Night and rain send animals away, but never while the camera is close.
      const out = isOut(species, SKY.night, raining);
      if (out !== runtime.out && (distance > UNSEEN_METERS || !runtime.shown)) runtime.out = out;
      const shown = runtime.out && distance < drawMeters;
      runtime.shown = shown;
      if (root.enabled !== shown) root.enabled = shown;
      if (!shown) continue;

      if (distance < THINK_METERS && aim(slot, state.y)) {
        input.random = runtime.random;
        input.reach = traits.bodyRadius + traits.bodyHalfLength;
        const startled = collide(index, state, traits, delta);
        if (startled) soundOf(BUMP_SOUNDS, species, distance, elapsed, true);
        else if (
          distance < IDLE_METERS &&
          state.mode !== 'flee' &&
          idleCalls.current.due(species, elapsed)
        ) {
          soundOf(IDLE_SOUNDS, species, distance, elapsed);
        }
        if (!reducedMotion) {
          WALKER.reach = playerState.onFoot ? traits.walkerReach : 0;
          DRIVER.reach = driving ? traits.vehicleReach : 0;
          const before = state.mode;
          stepAnimal(state, traits, input);
          if (state.mode === 'flee' && before !== 'flee' && !startled) {
            soundOf(FLEE_SOUNDS, species, distance, elapsed);
          }
        }
        // It walks around a player who stands in its way, never into one.
        syncBody(body, state, traits);
        if (playerState.onFoot) {
          circleContact(body, playerState.x, playerState.z, CAPSULE_RADIUS, CONTACT);
          if (CONTACT.overlap > 0) {
            shoveAnimal(state, -CONTACT.nx * CONTACT.overlap, -CONTACT.nz * CONTACT.overlap, input);
            syncBody(body, state, traits);
          }
        }
        body.active = true;
        ACTIVE.push(index);
      }

      const model = clips.current[index];
      if (model !== undefined) {
        const clip = clipOf(state.mode, species);
        if (model.current !== clip && model.has(clip)) model.play(clip);
        model.setRate(clipRate(state, traits, clip));
      }

      if (checking) {
        const seen = Math.hypot(state.x - observerX, state.z - observerZ);
        if (seen < sightingMeters(species)) useWildlifeStore.getState().see(species);
      }
    }

    // Animals that walked or were shoved into each other part by mass.
    for (let i = 0; i < ACTIVE.length; i += 1) {
      const a = ACTIVE[i] ?? 0;
      const slotA = SLOTS[a];
      const stateA = runtimes[a]?.state;
      if (slotA === undefined || stateA === undefined) continue;
      for (let j = i + 1; j < ACTIVE.length; j += 1) {
        const b = ACTIVE[j] ?? 0;
        const slotB = SLOTS[b];
        const stateB = runtimes[b]?.state;
        if (slotB === undefined || stateB === undefined) continue;
        if (slotA.herd.area !== slotB.herd.area) continue;
        const share = partBodies(animalBody(a), animalBody(b), PART);
        if (share < 0) continue;
        if (aim(slotA, stateA.y)) {
          const traitsA = SPECIES_TRAITS[slotA.herd.species];
          input.reach = traitsA.bodyRadius + traitsA.bodyHalfLength;
          shoveAnimal(stateA, PART.x * (1 - share), PART.z * (1 - share), input);
          syncBody(animalBody(a), stateA, traitsA);
        }
        if (aim(slotB, stateB.y)) {
          const traitsB = SPECIES_TRAITS[slotB.herd.species];
          input.reach = traitsB.bodyRadius + traitsB.bodyHalfLength;
          shoveAnimal(stateB, -PART.x * share, -PART.z * share, input);
          syncBody(animalBody(b), stateB, traitsB);
        }
      }
    }

    // Drawn where they stand now, a startled one in the air of its hop.
    for (const [index, slot] of SLOTS.entries()) {
      const root = roots.current[index];
      const state = runtimes[index]?.state;
      if (root === null || root === undefined || state === undefined || !root.enabled) continue;
      const traits = SPECIES_TRAITS[slot.herd.species];
      root.setPosition(state.x, state.y + hopHeight(state, traits), state.z);
      root.setEulerAngles(0, state.heading * RAD_TO_DEG, 0);
    }

    // Fireflies: seen over the pond and the forest lake on a dry night.
    if (checking && SKY.fireflies >= 0.3) {
      for (const lakeId of FIREFLY_LAKES) {
        const { center } = lakeSite(lakeId);
        const reach = LAKE_SIZE_METERS / 2 + sightingMeters('fireflies' satisfies SpeciesId);
        if (Math.hypot(center.x - observerX, center.z - observerZ) < reach) {
          useWildlifeStore.getState().see('fireflies');
        }
      }
    }
  });

  /** The animals to place: the nearest homes within reach, up to the cap. */
  const choosePlaced = (current: readonly boolean[], cap: number): boolean[] => {
    const ranked = SLOTS.map((slot, index) => {
      const home = homeOf(slot.herd);
      return { index, distance: Math.hypot(home.x - CAMERA.x, home.z - CAMERA.z) };
    })
      .filter(
        ({ index, distance }) =>
          distance < PLACE_METERS || (current[index] === true && distance < UNPLACE_METERS),
      )
      .sort((a, b) => a.distance - b.distance)
      .slice(0, cap);
    const next = SLOTS.map(() => false);
    for (const { index } of ranked) next[index] = true;
    return next;
  };

  return (
    <>
      {SLOTS.map((slot, index) =>
        placed[index] === true ? (
          <Group
            key={index}
            name={`animal-${slot.herd.species}`}
            visible={false}
            ref={(entity) => {
              roots.current[index] = entity;
            }}
          >
            <ModelSlot
              id={slot.herd.species}
              castShadows={SPECIES_TRAITS[slot.herd.species].castShadows}
              onClips={(model) => {
                clips.current[index] = model;
              }}
            >
              {null}
            </ModelSlot>
          </Group>
        ) : null,
      )}
    </>
  );
}
