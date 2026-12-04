import type { SpeciesTraits } from './species.ts';

/**
 * The bodies of the animals, for everything that must not pass through them: the player on
 * foot, the vehicle, and the other animals. Each body is a capsule seen from above (a spine
 * along the heading with a radius), which follows the animal the frame loop moves
 * (`Animals.tsx`). No rigid bodies (ADR 0003): a few dozen capsule checks a frame cost less
 * than as many kinematic Rapier bodies, and the shove of an animal goes through the same ground
 * probe as its walk, so it never ends up in a wall, on the water, or up a step.
 *
 * The player's walk asks `pushThroughAnimals` before Rapier's character controller moves it: an
 * animal in the way takes its share of the push by mass (a chicken is shoved aside and slows
 * the player a little, a dog more, a deer or a buffalo stops the player), and the bump is noted
 * for the animal to startle. Presentation only: nothing here reads or writes game state.
 */

/** The player's body mass in kilograms, against which the animals' masses are weighed. */
export const WALKER_MASS = 75;
/** An animal at least this heavy, in kilograms, stops the player outright. */
export const STOPPING_MASS = 60;
/** A body still counts as touched this far beyond contact, in meters (a resting push). */
const TOUCH_SLACK = 0.05;

/** One animal's body, as the walk and the frame loop share it. */
export interface AnimalBody {
  /** False while the animal is not placed, hidden, or holds still far away. */
  active: boolean;
  x: number;
  z: number;
  /** Yaw in radians; heading 0 faces +Z. */
  heading: number;
  radius: number;
  halfLength: number;
  mass: number;
  /** The shove the walk queued since the last frame, in meters; the frame loop applies it. */
  shoveX: number;
  shoveZ: number;
  /** True while a shove could not move the animal (a wall behind it): it then stops the walk. */
  blocked: boolean;
  /** True while the walk touches it; a block lasts until the touch ends. */
  touched: boolean;
  /** True when the walk ran into it since the last frame, from (`bumpX`, `bumpZ`). */
  bumped: boolean;
  bumpX: number;
  bumpZ: number;
}

export function createBody(): AnimalBody {
  return {
    active: false,
    x: 0,
    z: 0,
    heading: 0,
    radius: 0,
    halfLength: 0,
    mass: 0,
    shoveX: 0,
    shoveZ: 0,
    blocked: false,
    touched: false,
    bumped: false,
    bumpX: 0,
    bumpZ: 0,
  };
}

/** Places a body on the animal it belongs to. */
export function syncBody(
  body: AnimalBody,
  animal: { readonly x: number; readonly z: number; readonly heading: number },
  traits: SpeciesTraits,
): void {
  body.x = animal.x;
  body.z = animal.z;
  body.heading = animal.heading;
  body.radius = traits.bodyRadius;
  body.halfLength = traits.bodyHalfLength;
  body.mass = traits.mass;
}

/**
 * The share of a push the walker takes back from an animal of `mass` kilograms, from 0 (it
 * walks on unhindered) to 1 (it stops): the square root of the animal's share of the two
 * masses, so a chicken is still felt; heavy animals stop the walk outright.
 */
export function resistanceOf(mass: number): number {
  if (mass >= STOPPING_MASS) return 1;
  if (mass <= 0) return 0;
  return Math.sqrt(mass / (mass + WALKER_MASS));
}

export interface Point {
  x: number;
  z: number;
}

/** The point of the body's spine nearest to (`x`, `z`), written into `out`. */
export function nearestOnSpine(body: AnimalBody, x: number, z: number, out: Point): Point {
  const ax = Math.sin(body.heading);
  const az = Math.cos(body.heading);
  const along = Math.max(
    -body.halfLength,
    Math.min(body.halfLength, (x - body.x) * ax + (z - body.z) * az),
  );
  out.x = body.x + ax * along;
  out.z = body.z + az * along;
  return out;
}

export interface Contact {
  /** Unit direction from the body toward the other shape. */
  nx: number;
  nz: number;
  /** How deep the shapes overlap, in meters; 0 or less for no overlap. */
  overlap: number;
}

const SPINE: Point = { x: 0, z: 0 };

/**
 * The contact between a body and a circle of `radius` at (`x`, `z`), written into `out`. A
 * circle right on the spine is pushed out sideways from the body's heading.
 */
export function circleContact(
  body: AnimalBody,
  x: number,
  z: number,
  radius: number,
  out: Contact,
): Contact {
  nearestOnSpine(body, x, z, SPINE);
  const dx = x - SPINE.x;
  const dz = z - SPINE.z;
  const distance = Math.hypot(dx, dz);
  if (distance > 1e-6) {
    out.nx = dx / distance;
    out.nz = dz / distance;
  } else {
    out.nx = Math.cos(body.heading);
    out.nz = -Math.sin(body.heading);
  }
  out.overlap = body.radius + radius - distance;
  return out;
}

const CONTACT: Contact = { nx: 0, nz: 0, overlap: 0 };

/**
 * Resolves a walker of `radius` at (`x`, `z`) that wants to move by `move` against the bodies:
 * for every body the move ends inside, the walker takes back its resistance share of the
 * overlap and the animal is shoved by the rest (queued on the body, and the body moves at once
 * so a second physics step in the same frame sees it). A blocked animal stops the walk. A move
 * toward the animal counts as a bump. Changes `move` in place.
 */
export function resolveWalker(
  bodies: readonly AnimalBody[],
  x: number,
  z: number,
  move: { x: number; z: number },
  radius: number,
): void {
  const wantX = move.x;
  const wantZ = move.z;
  for (const body of bodies) {
    if (!body.active) continue;
    const contact = circleContact(body, x + move.x, z + move.z, radius, CONTACT);
    if (contact.overlap <= -TOUCH_SLACK) continue;
    body.touched = true;
    if (contact.overlap <= 0) continue;
    const resist = body.blocked ? 1 : resistanceOf(body.mass);
    move.x += contact.nx * contact.overlap * resist;
    move.z += contact.nz * contact.overlap * resist;
    const shove = contact.overlap * (1 - resist);
    body.shoveX -= contact.nx * shove;
    body.shoveZ -= contact.nz * shove;
    body.x -= contact.nx * shove;
    body.z -= contact.nz * shove;
    // Walking into it, not only standing against it while it walks into the player.
    if (wantX * -contact.nx + wantZ * -contact.nz > 0) {
      body.bumped = true;
      body.bumpX = x;
      body.bumpZ = z;
    }
  }
}

/** The bodies of the animals placed in the world, indexed like the animal slots. */
const BODIES: AnimalBody[] = [];

/** The body of the animal of slot `index`, made on first use. */
export function animalBody(index: number): AnimalBody {
  let body = BODIES[index];
  if (body === undefined) {
    body = createBody();
    BODIES[index] = body;
  }
  return body;
}

/** Every body made so far, by slot, inactive ones too: the plants read them (`FoliageRig`). */
export function animalBodies(): readonly AnimalBody[] {
  return BODIES;
}

/**
 * The walk of the player on foot (`PlayerRig.tsx`) asks this once per physics step, before the
 * character controller: animals in the way give way, slow the walk, or stop it.
 */
export function pushThroughAnimals(
  x: number,
  z: number,
  move: { x: number; z: number },
  radius: number,
): void {
  resolveWalker(BODIES, x, z, move, radius);
}

const ON_A: Point = { x: 0, z: 0 };
const ON_B: Point = { x: 0, z: 0 };

/**
 * Where two bodies overlap, how they part: writes into `out` the shove that would part them if
 * `a` moved alone (along the line between their spines, the whole overlap) and returns the
 * share of it `b` takes instead, by mass (`a` moves `out` times one minus the share, `b` moves
 * the opposite of `out` times the share). Returns -1 when they do not overlap.
 */
export function partBodies(a: AnimalBody, b: AnimalBody, out: Point): number {
  // The nearest points of the two spines, refined once: close enough for short spines.
  const onA = nearestOnSpine(a, b.x, b.z, ON_A);
  const onB = nearestOnSpine(b, onA.x, onA.z, ON_B);
  nearestOnSpine(a, onB.x, onB.z, onA);
  let dx = onA.x - onB.x;
  let dz = onA.z - onB.z;
  let distance = Math.hypot(dx, dz);
  const overlap = a.radius + b.radius - distance;
  if (overlap <= 0) return -1;
  if (distance < 1e-6) {
    dx = Math.cos(a.heading);
    dz = -Math.sin(a.heading);
    distance = 1;
  }
  out.x = (dx / distance) * overlap;
  out.z = (dz / distance) * overlap;
  const total = a.mass + b.mass;
  return total > 0 ? a.mass / total : 0.5;
}

/** The vehicle as the animals see it: a box on the ground with its motion. */
export interface CarBox {
  x: number;
  z: number;
  /** Yaw in radians; heading 0 faces +Z. */
  heading: number;
  halfWidth: number;
  halfLength: number;
  /** Forward speed in meters per second; negative while reversing. */
  speed: number;
}

/** Seconds ahead a vehicle's lane is watched: an animal in it dodges in time. */
export const DODGE_LOOKAHEAD_SECONDS = 1.4;
/** A vehicle slower than this, in meters per second, sends nothing out of its lane. */
export const DODGE_MIN_SPEED = 1.5;
/** An animal leaves the lane by this much more than it needs, in meters. */
const LANE_MARGIN = 0.8;
/** A box counts as touched this far beyond its sides, in meters. */
const HULL_MARGIN = 0.05;

export type CarReaction =
  | { readonly kind: 'none' }
  /** Out of the lane, along the unit direction (`x`, `z`), `meters` far. */
  | { readonly kind: 'dodge'; readonly x: number; readonly z: number; readonly meters: number }
  /**
   * Inside the hull: shoved out to the nearer side (`x`, `z`, in meters), or to the other side
   * (`altX`, `altZ`) when that one is walled.
   */
  | {
      readonly kind: 'knock';
      readonly x: number;
      readonly z: number;
      readonly altX: number;
      readonly altZ: number;
    };

const NONE: CarReaction = { kind: 'none' };

/**
 * How an animal at (`x`, `z`) reacts to the vehicle: knocked out of a hull that reached its
 * body (`radius`, the margin the animals' ground probe keeps from the hull too, so one standing
 * beside a parked vehicle is never knocked), dodging out of the lane ahead of a moving vehicle
 * (where its whole length, `reach`, must clear), or nothing.
 */
export function carReaction(
  car: CarBox,
  x: number,
  z: number,
  radius: number,
  reach: number,
): CarReaction {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  // The side axis (to the vehicle's left looking forward is negative).
  const sx = fz;
  const sz = -fx;
  const dx = x - car.x;
  const dz = z - car.z;
  const ahead = dx * fx + dz * fz;
  const side = dx * sx + dz * sz;
  const sign = side >= 0 ? 1 : -1;
  const sideClear = car.halfWidth + radius + HULL_MARGIN;
  if (Math.abs(ahead) < car.halfLength + radius && Math.abs(side) < car.halfWidth + radius) {
    const out = sideClear - Math.abs(side);
    const across = sideClear + Math.abs(side);
    return {
      kind: 'knock',
      x: sx * sign * out,
      z: sz * sign * out,
      altX: -sx * sign * across,
      altZ: -sz * sign * across,
    };
  }
  if (Math.abs(car.speed) < DODGE_MIN_SPEED) return NONE;
  const travel = car.speed > 0 ? ahead : -ahead;
  const lane = car.halfWidth + reach + LANE_MARGIN;
  if (travel <= 0 || travel > car.halfLength + Math.abs(car.speed) * DODGE_LOOKAHEAD_SECONDS) {
    return NONE;
  }
  if (Math.abs(side) >= lane) return NONE;
  return { kind: 'dodge', x: sx * sign, z: sz * sign, meters: lane - Math.abs(side) + 1.5 };
}

/** True when a point is within `margin` of the vehicle's box, seen from above. */
export function insideCar(car: CarBox, x: number, z: number, margin: number): boolean {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const dx = x - car.x;
  const dz = z - car.z;
  const ahead = dx * fx + dz * fz;
  const side = dx * fz - dz * fx;
  return Math.abs(ahead) < car.halfLength + margin && Math.abs(side) < car.halfWidth + margin;
}
