/**
 * How the ambient traffic sounds (audio v2, section A 4 and 7), as pure functions: the Doppler
 * shift of a car's engine from its velocity and the listener's, the level of a car by distance,
 * the nearest cars that get an engine voice, the engine pitch and the idle crossfade by the car's
 * speed, and a pass-by when a fast car goes by close. Ambient traffic is public, purely visual
 * state.
 */

/** The speed of sound, m/s. */
export const SPEED_OF_SOUND = 343;
/** The Doppler shift stays within these, so a glitch in a velocity never howls. */
export const DOPPLER_RANGE: readonly [number, number] = [0.75, 1.35];

/** A position and a velocity on the ground plane and up, m and m/s. */
export interface Moving {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
}

/**
 * The pitch factor a listener hears from a moving source: higher while they close, lower while
 * they part (`f' = f (c - vL.u) / (c - vS.u)`, `u` from the source to the listener).
 */
export function dopplerRate(source: Moving, listener: Moving): number {
  const dx = listener.x - source.x;
  const dy = listener.y - source.y;
  const dz = listener.z - source.z;
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance > 1e-3)) return 1;
  const ux = dx / distance;
  const uy = dy / distance;
  const uz = dz / distance;
  const sourceToward = source.vx * ux + source.vy * uy + source.vz * uz;
  const listenerAway = listener.vx * ux + listener.vy * uy + listener.vz * uz;
  const rate = (SPEED_OF_SOUND - listenerAway) / (SPEED_OF_SOUND - sourceToward);
  return Math.min(DOPPLER_RANGE[1], Math.max(DOPPLER_RANGE[0], rate));
}

/** Within this distance (m) a car's engine plays at its full level. */
export const TRAFFIC_REF_METERS = 7;
/** Beyond this distance (m) a car's engine is not heard at all. */
export const TRAFFIC_HEAR_METERS = 110;

/**
 * The level of a car's engine at `distance` meters: the inverse distance law past
 * `TRAFFIC_REF_METERS`, faded to nothing toward `TRAFFIC_HEAR_METERS` so it never cuts off.
 */
export function trafficDistanceLevel(distance: number): number {
  if (!(distance < TRAFFIC_HEAR_METERS)) return 0;
  const law = TRAFFIC_REF_METERS / Math.max(TRAFFIC_REF_METERS, distance);
  const edge = Math.min(1, (TRAFFIC_HEAR_METERS - distance) / (TRAFFIC_HEAR_METERS * 0.35));
  return law * edge;
}

/** The engine pitch of a traffic car at `speed` m/s: town pace to the open road. */
export function trafficEngineRate(speed: number): number {
  return 0.85 + 0.5 * Math.min(1, Math.abs(speed) / 16);
}

/** The share of the idle loop at `speed` m/s; the driving loop has the rest. */
export function trafficIdleShare(speed: number): number {
  const moving = Math.abs(speed);
  if (moving <= 0.3) return 1;
  if (moving >= 2) return 0;
  return 1 - (moving - 0.3) / 1.7;
}

/** The loudness of the driving loop: an engine under load is louder than one rolling slow. */
export function trafficDriveLevel(speed: number): number {
  return 0.55 + 0.45 * Math.min(1, Math.abs(speed) / 14);
}

/**
 * The nearest `count` cars within `TRAFFIC_HEAR_METERS`, written into `out` as indices (the
 * rest -1), nearest first. `distance(index)` gives a car's distance, or Infinity for none.
 * No allocation: `scratch` holds the distances.
 */
export function nearestCars(
  total: number,
  distance: (index: number) => number,
  out: Int32Array,
  scratch: Float64Array,
): number {
  const count = out.length;
  out.fill(-1);
  scratch.fill(Infinity);
  let found = 0;
  for (let index = 0; index < total; index += 1) {
    const meters = distance(index);
    if (!(meters < TRAFFIC_HEAR_METERS)) continue;
    // Insertion into the sorted short list.
    let place = Math.min(found, count);
    while (place > 0 && (scratch[place - 1] ?? Infinity) > meters) place -= 1;
    if (place >= count) continue;
    for (let move = Math.min(found, count - 1); move > place; move -= 1) {
      scratch[move] = scratch[move - 1] ?? Infinity;
      out[move] = out[move - 1] ?? -1;
    }
    scratch[place] = meters;
    out[place] = index;
    found = Math.min(count, found + 1);
  }
  return found;
}

/** A car passing closer than this (m) at least `PASS_SPEED` faster than the listener whooshes. */
export const PASS_METERS = 9;
export const PASS_SPEED = 9;
/** Beyond this distance (m) a car may whoosh again. */
export const PASS_REARM_METERS = 22;

/** Per car: whether it is closing, and whether it already whooshed on this pass. */
export interface PassState {
  closing: boolean;
  passed: boolean;
  lastDistance: number;
}

export function createPassState(): PassState {
  return { closing: false, passed: false, lastDistance: Infinity };
}

/**
 * The level of a pass-by to play now, or 0: a car that closed on the listener and starts to
 * part within `PASS_METERS`, at `relativeSpeed` m/s or more, once per pass.
 */
export function passStep(state: PassState, distance: number, relativeSpeed: number): number {
  const closing = distance < state.lastDistance;
  let level = 0;
  if (distance > PASS_REARM_METERS) state.passed = false;
  if (
    state.closing &&
    !closing &&
    !state.passed &&
    distance < PASS_METERS &&
    relativeSpeed >= PASS_SPEED
  ) {
    state.passed = true;
    level = Math.min(1, 0.45 + 0.55 * ((relativeSpeed - PASS_SPEED) / 10));
  }
  state.closing = closing;
  state.lastDistance = distance;
  return level;
}

/** A car held up longer than this (s) honks the long, angry horn. */
export const ANGRY_HONK_SECONDS = 6;
