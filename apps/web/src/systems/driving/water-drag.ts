import type { DriveCommand } from './handling.ts';
import { GRAVITY, type VehicleSpec } from './vehicle-specs.ts';

/**
 * A vehicle driven into water (presentation only, the player's own driving), by the depth of
 * the water at its wheels and body: the water's surface over the ground the vehicle stands on,
 * the same depth model as the player's (`systems/player/water-state.ts`). Pure.
 *
 * - **Shallow**, up to a little over the wheel hubs (`shallowDepth`: 0.41 m for the starter
 *   car): fully drivable. The water's resistance grows with the square of the speed, so the top
 *   speed falls to about 28 km/h at the top of the band, and the tires grip the wet bed a little
 *   less.
 * - **Medium**, up to the doors' sills and the engine's air intake (`stallDepth`: 0.62 m for the
 *   starter car): a slow crawl (17 km/h in the middle of the band, 7 at its top). Pushing hard
 *   (high throttle near the band's top speed) throws a bow wave over the engine and may stall it
 *   (`stepWaterEngine`); easing off the throttle restarts it after `RESTART_SECONDS`.
 * - **Deep**, past the doors: the engine drowns and stays off while the water is that deep. The
 *   body floats on the air in the cabin, then floods and sinks gently onto the bed
 *   (`buoyancy`, `heaveDamping`).
 *
 * The thresholds scale with each vehicle: its wheels for the shallow band, its clearance and
 * height for the doors, so the pickup, the heavy truck, and the crane wade deeper than the car.
 * The resistance is a force on the body (`waterSlowing`, applied by `pushWater` in `wading.ts`),
 * not a wheel brake: Rapier's ray cast vehicle ignores a wheel's brake while its engine force is
 * not zero, so a brake never held a vehicle under throttle.
 */

/** The shallow band ends this many wheel radii deep: a little over the hubs. */
export const SHALLOW_HUB_SHARE = 1.3;
/**
 * The doors' sills and the engine's air intake stand this share of the body's height over its
 * clearance: 0.62 m for the starter car, 0.76 m for the pickup, 1.26 m for the heavy truck.
 */
export const DOOR_HEIGHT_SHARE = 0.28;
/** The top speed at the top of the shallow band and of the medium band, and afloat, in km/h. */
export const SHALLOW_TOP_KMH = 28;
export const MEDIUM_TOP_KMH = 7;
export const DEEP_TOP_KMH = 2.5;
/**
 * The share of the resistance at the band's top speed that grows with the speed itself (the
 * rest grows with its square): the water holds a slow crawl back too.
 */
const SHALLOW_LINEAR_SHARE = 0.2;
const MEDIUM_LINEAR_SHARE = 0.35;
const DEEP_LINEAR_SHARE = 0.5;
/** The tires' grip on a wet bed at the top of the shallow band, the medium band, and afloat. */
const SHALLOW_GRIP = 0.92;
const MEDIUM_GRIP = 0.85;
/** A drowned engine stays drowned until the water is this far below the doors. */
export const DROWN_HYSTERESIS_METERS = 0.05;
/** The throttle at or past which a crawl in medium water risks a stall. */
export const STALL_THROTTLE = 0.7;
/** The share of the band's top speed past which the bow wave reaches the engine. */
export const STALL_PUSH = 0.6;
/** Stalls per second at the top of the medium band while pushing hard (less, by the square, lower). */
export const STALL_RATE = 0.15;
/** A stalled engine restarts after the throttle is let go this long, seconds. */
export const RESTART_SECONDS = 1.2;
/** The throttle counts as let go below this. */
export const RESTART_THROTTLE = 0.15;
/**
 * The water's lift on the body as a share of the weight, fully under water: at first the air in
 * the cabin floats it, then it floods over `FLOOD_SECONDS` and sinks gently.
 */
export const FLOAT_SHARE = 1.6;
export const SINK_SHARE = 0.75;
export const FLOOD_SECONDS = 14;
/** How fast the water stills the body's rise and fall, and its turning, while it is afloat, 1/s. */
export const HEAVE_DAMPING = 2.5;
export const TURN_DAMPING = 1.5;

const KMH = 1 / 3.6;

/** How deep the water stands at the vehicle, from dry ground to over its doors. */
export type WaterBand = 'dry' | 'shallow' | 'medium' | 'deep';

/** Water this deep reaches the wheel hubs. */
export function hubDepth(spec: VehicleSpec): number {
  return spec.wheelRadius;
}

/** The top of the shallow band: a little over the hubs. */
export function shallowDepth(spec: VehicleSpec): number {
  return spec.wheelRadius * SHALLOW_HUB_SHARE;
}

/** Water this deep reaches the doors and the engine's air intake, and drowns the engine. */
export function stallDepth(spec: VehicleSpec): number {
  return Math.max(shallowDepth(spec) + 0.1, spec.clearance + DOOR_HEIGHT_SHARE * spec.height);
}

/** A depth as a finite number of meters, 0 on dry ground or with no water. */
function meters(depth: number | undefined): number {
  return depth !== undefined && Number.isFinite(depth) ? Math.max(0, depth) : 0;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

/**
 * The band of the water at `depth` meters. A drowned engine keeps the deep band until the water
 * is `DROWN_HYSTERESIS_METERS` below the doors, so it does not flicker at the edge.
 */
export function waterBand(
  spec: VehicleSpec,
  depth: number | undefined,
  drowned = false,
): WaterBand {
  const water = meters(depth);
  if (water <= 0) return 'dry';
  const doors = stallDepth(spec);
  if (water >= doors || (drowned && water >= doors - DROWN_HYSTERESIS_METERS)) return 'deep';
  return water <= shallowDepth(spec) ? 'shallow' : 'medium';
}

/** How far into the medium band `depth` is, 0 at its bottom and 1 at the doors. */
export function mediumShare(spec: VehicleSpec, depth: number | undefined): number {
  const shallow = shallowDepth(spec);
  return clamp01((meters(depth) - shallow) / (stallDepth(spec) - shallow));
}

/** The top speed the water leaves on level ground at full throttle, m/s; Infinity when dry. */
export function waterTopSpeed(spec: VehicleSpec, depth: number | undefined): number {
  const water = meters(depth);
  const band = waterBand(spec, water);
  switch (band) {
    case 'dry':
      return Infinity;
    case 'shallow':
      return (SHALLOW_TOP_KMH * KMH) / Math.sqrt(water / shallowDepth(spec));
    case 'medium':
      return lerp(SHALLOW_TOP_KMH, MEDIUM_TOP_KMH, mediumShare(spec, water)) * KMH;
    case 'deep':
      return DEEP_TOP_KMH * KMH;
  }
}

/**
 * The water's resistance on the body: a deceleration of `linear * v + quadratic * v * v` (m/s²
 * at `v` m/s), and the share of the tires' grip left on the wet bed.
 */
export interface WaterResistance {
  readonly linear: number;
  readonly quadratic: number;
  readonly grip: number;
}

export const NO_RESISTANCE: WaterResistance = { linear: 0, quadratic: 0, grip: 1 };

/** A resistance the physics step owns and refills every step, so wading allocates nothing. */
export interface MutableWaterResistance {
  linear: number;
  quadratic: number;
  grip: number;
}

/** The resistance that holds the vehicle at `top` m/s, written into `out` when given. */
function resist(
  spec: VehicleSpec,
  top: number,
  linearShare: number,
  grip: number,
  out: MutableWaterResistance | undefined,
): WaterResistance {
  const linear = (linearShare * spec.acceleration) / top;
  const quadratic = ((1 - linearShare) * spec.acceleration) / (top * top);
  if (out === undefined) return { linear, quadratic, grip };
  out.linear = linear;
  out.quadratic = quadratic;
  out.grip = grip;
  return out;
}

/**
 * The resistance at `depth`: at the band's top speed (`waterTopSpeed`) it holds the vehicle back
 * as hard as its engine pulls at a launch (`spec.acceleration`), so the speed settles there.
 *
 * @param out Filled and returned in water, so the physics step allocates nothing; dry ground
 *   returns `NO_RESISTANCE`.
 */
export function waterResistance(
  spec: VehicleSpec,
  depth: number | undefined,
  out?: MutableWaterResistance,
): WaterResistance {
  const water = meters(depth);
  const band = waterBand(spec, water);
  if (band === 'dry') return NO_RESISTANCE;
  const top = waterTopSpeed(spec, water);
  if (band === 'shallow') {
    const share = water / shallowDepth(spec);
    return resist(spec, top, SHALLOW_LINEAR_SHARE * share, lerp(1, SHALLOW_GRIP, share), out);
  }
  if (band === 'medium') {
    const share = mediumShare(spec, water);
    return resist(
      spec,
      top,
      lerp(SHALLOW_LINEAR_SHARE, MEDIUM_LINEAR_SHARE, share),
      lerp(SHALLOW_GRIP, MEDIUM_GRIP, share),
      out,
    );
  }
  return resist(spec, top, DEEP_LINEAR_SHARE, MEDIUM_GRIP, out);
}

/** A velocity, m/s. */
export interface Velocity {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * The change of the body's horizontal velocity the water's resistance makes over one step, m/s
 * (multiply by the mass for the impulse). It opposes the motion and never reverses it.
 *
 * @param out Filled and returned, so the physics step allocates nothing.
 */
export function waterSlowing(
  resistance: WaterResistance,
  velocity: Velocity,
  step: number,
  out: { x: number; z: number } = { x: 0, z: 0 },
): { readonly x: number; readonly z: number } {
  out.x = 0;
  out.z = 0;
  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed <= 1e-6 || step <= 0) return out;
  const deceleration = resistance.linear * speed + resistance.quadratic * speed * speed;
  const cut = Math.min(speed, deceleration * step);
  if (cut <= 0) return out;
  out.x = (-velocity.x / speed) * cut;
  out.z = (-velocity.z / speed) * cut;
  return out;
}

/**
 * The water's lift on the body, m/s² upward: none until the water reaches the doors (the floor
 * keeps the water out below them), then the share of the body under water past the doors, times
 * the share of the weight the air in the cabin floats, which sinks from `FLOAT_SHARE` to
 * `SINK_SHARE` as the cabin floods over `FLOOD_SECONDS` (`flooded`, seconds in deep water).
 */
export function buoyancy(spec: VehicleSpec, depth: number | undefined, flooded: number): number {
  const doors = stallDepth(spec);
  const under = clamp01((meters(depth) - doors) / Math.max(0.1, spec.height - doors));
  if (under <= 0) return 0;
  return GRAVITY * under * lerp(FLOAT_SHARE, SINK_SHARE, flooded / FLOOD_SECONDS);
}

/** The share of a velocity the water takes away over one step while the body is afloat. */
export function heaveDamping(rate: number, step: number): number {
  return clamp01(rate * Math.max(0, step));
}

/** The engine in the water: drowned in deep water, stalled by a bow wave, and its restart. */
export interface WaterEngine {
  /** The engine is off: drowned, or stalled and not restarted yet. */
  stalled: boolean;
  /** The water is over the doors: the engine cannot restart. */
  drowned: boolean;
  /** Seconds the throttle has been let go while stalled out of deep water (the restart). */
  released: number;
  /** Seconds in deep water: the cabin floods (`buoyancy`). */
  flooded: number;
  /** How many times the engine stalled or drowned, and restarted: the sounds follow these. */
  stalls: number;
  restarts: number;
}

export function createWaterEngine(): WaterEngine {
  return { stalled: false, drowned: false, released: 0, flooded: 0, stalls: 0, restarts: 0 };
}

/** Puts the engine back as on dry ground, running (a placement, a recovery). */
export function resetWaterEngine(engine: WaterEngine): void {
  engine.stalled = false;
  engine.drowned = false;
  engine.released = 0;
  engine.flooded = 0;
}

/**
 * One step of the engine in the water at `depth`: it drowns in deep water and stays off there;
 * out of it a stalled engine restarts once the throttle has been let go for `RESTART_SECONDS`;
 * pushing hard in medium water (throttle at least `STALL_THROTTLE`, speed at least `STALL_PUSH`
 * of the band's top speed) stalls it at `STALL_RATE` per second times the square of how deep
 * into the band it is. `random` draws from 0 to 1.
 *
 * @param throttle The driver's throttle, -1 (reverse) to 1.
 * @param speed The forward speed, m/s.
 */
export function stepWaterEngine(
  engine: WaterEngine,
  spec: VehicleSpec,
  depth: number | undefined,
  throttle: number,
  speed: number,
  step: number,
  random: () => number,
): void {
  const band = waterBand(spec, depth, engine.drowned);
  if (band === 'deep') {
    engine.flooded += step;
    engine.released = 0;
    if (!engine.drowned) {
      engine.drowned = true;
      if (!engine.stalled) engine.stalls += 1;
      engine.stalled = true;
    }
    return;
  }
  engine.drowned = false;
  engine.flooded = 0;
  const pressed = Math.abs(throttle);
  if (engine.stalled) {
    engine.released = pressed < RESTART_THROTTLE ? engine.released + step : 0;
    if (engine.released >= RESTART_SECONDS) {
      engine.stalled = false;
      engine.released = 0;
      engine.restarts += 1;
    }
    return;
  }
  engine.released = 0;
  if (band !== 'medium' || pressed < STALL_THROTTLE) return;
  if (Math.abs(speed) < STALL_PUSH * waterTopSpeed(spec, depth)) return;
  const share = mediumShare(spec, depth);
  const chance = 1 - Math.exp(-STALL_RATE * share * share * Math.max(0, step));
  if (random() < chance) {
    engine.stalled = true;
    engine.stalls += 1;
  }
}

/** What the water leaves of the engine and the brakes this step. */
export interface WaterDrive {
  /** The share of the engine's force that still drives the wheels, 0 to 1. */
  readonly engineShare: number;
  /**
   * A hold on the wheels, in meters per second squared, added to the brakes (plants, `foliage-
   * slow.ts`). The water's own resistance acts on the body (`pushWater` in `wading.ts`), not here.
   */
  readonly drag: number;
  /** True while the engine is off. */
  readonly stalled: boolean;
}

export const DRY_DRIVE: WaterDrive = { engineShare: 1, drag: 0, stalled: false };
const STALLED_DRIVE: WaterDrive = { engineShare: 0, drag: 0, stalled: true };

/**
 * The drive at `depth` for an engine that is `stalled`: off while stalled or with the water over
 * the doors, else the whole engine (the water slows the body, `waterResistance`).
 */
export function waterDrive(
  spec: VehicleSpec,
  depth: number | undefined,
  stalled: boolean,
): WaterDrive {
  if (stalled || waterBand(spec, depth) === 'deep') return STALLED_DRIVE;
  return DRY_DRIVE;
}

/**
 * The driver's command with the water's drive: the engine's force cut to its share, and the
 * hold added to the brakes as an impulse per wheel for one step (as `handling.ts` brakes).
 */
export function inWater(
  command: DriveCommand,
  spec: VehicleSpec,
  drive: WaterDrive,
  step: number,
): DriveCommand {
  if (drive.engineShare >= 1 && drive.drag <= 0) return command;
  const hold = (drive.drag * spec.mass * Math.max(0, step)) / (spec.axles.length * 2);
  return {
    engineForce: command.engineForce * drive.engineShare,
    brake: command.brake + hold,
    steering: command.steering,
  };
}

/**
 * The depth of the water at a vehicle, meters: the deeper of the water over the ground under
 * its body (its origin, the model's base) and the mean over its wheels of the water over the
 * ground each one stands on (0 for a wheel out of the water).
 */
export function vehicleDepth(
  bodyDepth: number | undefined,
  wheelDepths: readonly number[],
): number {
  let total = 0;
  for (const depth of wheelDepths) total += meters(depth);
  const wheels = wheelDepths.length === 0 ? 0 : total / wheelDepths.length;
  return Math.max(meters(bodyDepth), wheels);
}
