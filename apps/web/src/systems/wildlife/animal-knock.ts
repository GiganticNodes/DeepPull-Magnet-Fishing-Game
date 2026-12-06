import type { GroundProbe } from '../../entities/animals/animal-brain.ts';
import { SPECIES_TRAITS, type AnimalSpecies } from '../../entities/animals/species.ts';

/**
 * What a vehicle hit does to an animal (presentation only, off chain): the impulse of the hit
 * from the closing speed and the two masses, then a short physical reaction played by a small
 * state machine at a fixed 1/60 s step. A light or medium animal hit hard enough is thrown along
 * the hit with an arc and a spin, bounces or rolls on landing, slides to a stop on the ground's
 * friction, lies stunned for a moment that grows with the impulse, gets up, and runs (or limps)
 * away. A soft bump only makes it stagger aside. A heavy animal (the buffalo, a deer met slowly)
 * braces: it barely moves, and the vehicle takes the hit instead (`animal-hit-feed.ts`).
 *
 * The ground comes from the same probe as the animal's walk (`GroundProbe`): a step never ends
 * below the ground, and a wall, a building, or water stops the slide and throws it back. A few
 * knocked animals at most exist at once (`KnockPool`), each moved without allocating. Animal
 * behavior reads only public, local facts (CLAUDE.md section 9): the vehicle's place and speed.
 */

/** Gravity, m/s². */
export const GRAVITY = 9.81;
/** The fixed step of the reaction, seconds. */
export const KNOCK_STEP = 1 / 60;
/** At most this many fixed steps run in one frame (a long frame is cut, never sped up). */
const MAX_STEPS_PER_FRAME = 6;

/**
 * How much of the closing speed a soft animal body and a sprung bumper give back: a mostly dead
 * hit, yet enough that a thrown animal leaves ahead of the bumper instead of under the hood.
 */
export const ANIMAL_RESTITUTION = 0.2;
/** A heavy animal standing its ground pushes the vehicle back a little more. */
export const HEAVY_RESTITUTION = 0.25;
/** An animal at least this heavy, in kilograms, never leaves its feet: it braces. */
export const HEAVY_MASS = 200;
/**
 * Legs planted on the ground carry a share of the hit into the ground: a bracing or staggering
 * animal weighs this many times its mass in the exchange of momentum.
 */
export const BRACE_FACTOR = 3;
/** A closing speed below this, m/s, is a touch, not a hit. */
export const MIN_CLOSING_SPEED = 0.3;
/**
 * The fastest an animal is thrown, m/s: a bound for a runaway vehicle only. Below it the throw
 * is the momentum exchange itself: a cap lower than the vehicle's speed would leave the animal
 * under the vehicle's nose.
 */
export const MAX_LAUNCH_SPEED = 30;
/** A thrown animal leaves the bumper at least this share of the vehicle's speed along its way. */
const BUMPER_LEAD = 1.02;
/** The bumper's spring adds at most this share to the throw. */
const MAX_BUMPER_BOOST = 1.35;
/**
 * An animal is knocked off its feet when the hit would throw it at least this fast (m/s), scaled
 * by its mass to the power `TUMBLE_MASS_POWER` against a 2 kg animal: a chicken is bowled over
 * by a slow car, a deer stands a soft bump.
 */
export const TUMBLE_BASE_SPEED = 2.6;
const TUMBLE_MASS_POWER = 0.2;

/** Vertical speed kept by a bounce on the ground, and horizontal speed kept through it. */
const GROUND_BOUNCE = 0.3;
const BOUNCE_KEEP = 0.5;
/** Landing slower than this (m/s, downward), it stays down and rolls instead of bouncing. */
export const BOUNCE_MIN_SPEED = 1.6;
/** Rolling and sliding on the ground slows it by this much, m/s². */
const GROUND_FRICTION = 8;
/** Below this ground speed (m/s), it stops rolling and settles on its side. */
const SETTLE_SPEED = 0.25;
/** A wall it meets sends this share of its speed back. */
const WALL_KEEP = 0.3;
/** Ground higher than this over its feet, meters, is a wall for it, not a step. */
export const STEP_UP_METERS = 0.45;
/** Ground lower than this under it while it rolls, meters, is a drop: it falls again. */
const DROP_METERS = 0.3;
/** The roll of a body on its side, a share of its speed over its half thickness. */
const ROLL_SHARE = 0.35;
/** The fastest roll, radians per second, in the air and on the ground. */
const MAX_ROLL_RATE = 10;
/** How quickly it settles onto its side, per second. */
const SETTLE_RATE = 12;

/** The cry of a thrown animal comes this long after the contact, seconds, while it flies. */
export const CRY_DELAY_SECONDS = 0.08;
/** A stagger lasts this long, seconds. */
export const STAGGER_SECONDS = 0.5;
/** A stagger slides on this friction, m/s², at most this far (meters), light or heavy. */
const STAGGER_FRICTION = 9;
const STAGGER_MAX_METERS = 0.6;
const BRACE_MAX_METERS = 0.35;
/** The sway of a stagger, radians: light animals reel, heavy ones rock. */
const STAGGER_TILT = 0.3;
const BRACE_TILT = 0.08;
/** Lying stunned: seconds at least and at most, and per m/s of the throw. */
export const STUN_MIN_SECONDS = 0.6;
export const STUN_MAX_SECONDS = 2.2;
const STUN_PER_SPEED = 0.15;
/** Getting up takes this long, seconds. */
export const RECOVER_SECONDS = 0.7;
/** Thrown this fast or faster (m/s), it limps away instead of running. */
export const LIMP_LAUNCH_SPEED = 7;

/** How one species takes a hit: its mass and the shape it tumbles with. */
export interface KnockProfile {
  /** Body mass, kilograms (the species' traits). */
  readonly mass: number;
  /** Height of the body's center over its feet, meters: the point it spins about. */
  readonly centerHeight: number;
  /** Half its thickness, meters: the center's height while it lies on its side. */
  readonly sideHalfWidth: number;
  /** The air's hold on its flight, per second (a chicken's flapping wings hold a lot). */
  readonly drag: number;
  /** The angle it is thrown up at, radians (a low animal is scooped higher than a tall one). */
  readonly launchRadians: number;
}

const DEGREES = Math.PI / 180;

/** The shape each species tumbles with, by its real proportions. */
const SHAPES: Readonly<Record<AnimalSpecies, Omit<KnockProfile, 'mass'>>> = {
  chicken: { centerHeight: 0.2, sideHalfWidth: 0.12, drag: 1.4, launchRadians: 26 * DEGREES },
  duck: { centerHeight: 0.13, sideHalfWidth: 0.12, drag: 1.2, launchRadians: 24 * DEGREES },
  cat: { centerHeight: 0.16, sideHalfWidth: 0.08, drag: 0.2, launchRadians: 18 * DEGREES },
  dog: { centerHeight: 0.3, sideHalfWidth: 0.16, drag: 0.15, launchRadians: 14 * DEGREES },
  deer: { centerHeight: 0.7, sideHalfWidth: 0.22, drag: 0.1, launchRadians: 10 * DEGREES },
  'water-buffalo': {
    centerHeight: 0.75,
    sideHalfWidth: 0.5,
    drag: 0.1,
    launchRadians: 8 * DEGREES,
  },
  'mouse-deer': { centerHeight: 0.15, sideHalfWidth: 0.1, drag: 0.2, launchRadians: 18 * DEGREES },
  macaque: { centerHeight: 0.25, sideHalfWidth: 0.15, drag: 0.2, launchRadians: 18 * DEGREES },
  'monitor-lizard': {
    centerHeight: 0.08,
    sideHalfWidth: 0.12,
    drag: 0.2,
    launchRadians: 10 * DEGREES,
  },
  kingfisher: { centerHeight: 0.05, sideHalfWidth: 0.04, drag: 2.5, launchRadians: 30 * DEGREES },
  eagle: { centerHeight: 0.2, sideHalfWidth: 0.12, drag: 2, launchRadians: 26 * DEGREES },
};

export const KNOCK_PROFILES: Readonly<Record<AnimalSpecies, KnockProfile>> = Object.fromEntries(
  (Object.keys(SHAPES) as AnimalSpecies[]).map((species) => [
    species,
    { ...SHAPES[species], mass: SPECIES_TRAITS[species].mass },
  ]),
) as Record<AnimalSpecies, KnockProfile>;

/** The speed (m/s) a hit must throw an animal of `mass` kilograms at to knock it over. */
export function tumbleSpeed(mass: number): number {
  return TUMBLE_BASE_SPEED * Math.pow(Math.max(mass, 0.01) / 2, TUMBLE_MASS_POWER);
}

/** One vehicle hit, as the frame loop measures it. */
export interface CarHit {
  /** The vehicle's ground velocity and mass. */
  carVx: number;
  carVz: number;
  carMass: number;
  /** The animal's own ground velocity (its walk or flight). */
  animalVx: number;
  animalVz: number;
  /** Unit contact normal from the vehicle into the animal, on the ground plane. */
  nx: number;
  nz: number;
  /** Unit direction a thrown animal flies along (the normal turned out of the lane). */
  throwX: number;
  throwZ: number;
  /** Unit direction a staggering animal steps aside to (out of the vehicle's way). */
  asideX: number;
  asideZ: number;
}

export function createCarHit(): CarHit {
  return {
    carVx: 0,
    carVz: 0,
    carMass: 1,
    animalVx: 0,
    animalVz: 0,
    nx: 0,
    nz: 1,
    throwX: 0,
    throwZ: 1,
    asideX: 1,
    asideZ: 0,
  };
}

/**
 * A thrown animal flies out of the vehicle's lane by this share of its way along the normal:
 * the least for a hit dead center, the most for one at the corner of the bumper.
 */
export const THROW_ASIDE: readonly [number, number] = [0.4, 0.85];

/**
 * Aims the throw of a hit (`throwX`, `throwZ`) from its normal and its aside direction: turned
 * out of the lane the more, the farther off center (`across`, the animal's side offset over the
 * vehicle's half width, -1 to 1) the bumper met it.
 */
export function aimThrow(hit: CarHit, across: number): CarHit {
  const share = Math.min(1, Math.abs(across));
  const aside = THROW_ASIDE[0] + (THROW_ASIDE[1] - THROW_ASIDE[0]) * share;
  const x = hit.nx + hit.asideX * aside;
  const z = hit.nz + hit.asideZ * aside;
  const length = Math.hypot(x, z);
  hit.throwX = length > 1e-9 ? x / length : hit.nx;
  hit.throwZ = length > 1e-9 ? z / length : hit.nz;
  return hit;
}

/** Nothing; a soft stagger aside; a heavy animal bracing; or knocked off its feet. */
export type HitKind = 'none' | 'stagger' | 'brace' | 'tumble';

/** What a hit does. */
export interface HitOutcome {
  kind: HitKind;
  /** The closing speed along the normal, m/s. */
  closing: number;
  /** The impulse the two exchanged, newton seconds. */
  impulse: number;
  /** The animal's speed right after the hit, m/s (its slide for a stagger or a brace). */
  launch: number;
  /** The animal's velocity right after the hit. */
  vx: number;
  vy: number;
  vz: number;
  /** The change of the vehicle's velocity, m/s. */
  carDvX: number;
  carDvZ: number;
}

export function createHitOutcome(): HitOutcome {
  return {
    kind: 'none',
    closing: 0,
    impulse: 0,
    launch: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    carDvX: 0,
    carDvZ: 0,
  };
}

/**
 * Resolves a vehicle hit on an animal into `out`: the impulse along the normal from the closing
 * speed and the two masses (`J = (1 + e) m M / (m + M) v`), and what the animal does with it.
 * Thrown: when it is not heavy and the impulse would carry it at least `tumbleSpeed`, it flies
 * along the throw direction at the launch angle, at most `MAX_LAUNCH_SPEED`. Otherwise its legs
 * hold (it weighs `BRACE_FACTOR` times its mass in the exchange): a light one staggers aside, a
 * heavy one is pushed back a little along the normal. The vehicle always loses the momentum the
 * animal gained.
 */
export function resolveHit(profile: KnockProfile, hit: CarHit, out: HitOutcome): HitOutcome {
  const closing = (hit.carVx - hit.animalVx) * hit.nx + (hit.carVz - hit.animalVz) * hit.nz;
  out.closing = Math.max(0, closing);
  out.vx = 0;
  out.vy = 0;
  out.vz = 0;
  out.carDvX = 0;
  out.carDvZ = 0;
  out.impulse = 0;
  out.launch = 0;
  if (!(closing >= MIN_CLOSING_SPEED) || profile.mass <= 0 || hit.carMass <= 0) {
    out.kind = 'none';
    return out;
  }
  const car = hit.carMass;
  const heavy = profile.mass >= HEAVY_MASS;
  const freeMass = profile.mass;
  const free = ((1 + ANIMAL_RESTITUTION) * car * closing) / (freeMass + car);
  if (!heavy && free >= tumbleSpeed(profile.mass)) {
    out.kind = 'tumble';
    out.impulse = freeMass * free;
    out.launch = Math.min(MAX_LAUNCH_SPEED, free);
    const flat = out.launch * Math.cos(profile.launchRadians);
    out.vx = hit.throwX * flat;
    out.vz = hit.throwZ * flat;
    out.vy = out.launch * Math.sin(profile.launchRadians);
    // Thrown ahead, it keeps ahead of the bumper: the bumper's spring adds what the angle took.
    const carSpeed = Math.hypot(hit.carVx, hit.carVz);
    if (carSpeed > 0 && flat > 0) {
      const ahead = (hit.throwX * hit.carVx + hit.throwZ * hit.carVz) / carSpeed;
      const along = flat * ahead;
      const need = carSpeed * BUMPER_LEAD;
      if (ahead > 0.5 && along < need) {
        const boost = Math.min(MAX_BUMPER_BOOST, need / along);
        out.vx *= boost;
        out.vz *= boost;
      }
    }
    const thrown = Math.hypot(out.vx, out.vy, out.vz);
    const bound = thrown > MAX_LAUNCH_SPEED ? MAX_LAUNCH_SPEED / thrown : 1;
    out.vx *= bound;
    out.vy *= bound;
    out.vz *= bound;
    out.launch = thrown * bound;
  } else {
    out.kind = heavy ? 'brace' : 'stagger';
    const braced = profile.mass * BRACE_FACTOR;
    const restitution = heavy ? HEAVY_RESTITUTION : ANIMAL_RESTITUTION;
    const slide = ((1 + restitution) * car * closing) / (braced + car);
    out.impulse = braced * slide;
    // The slide the legs let through: never more than a short shuffle.
    const most = Math.sqrt(2 * STAGGER_FRICTION * (heavy ? BRACE_MAX_METERS : STAGGER_MAX_METERS));
    out.launch = Math.min(slide, most);
    const dirX = heavy ? hit.nx : hit.asideX;
    const dirZ = heavy ? hit.nz : hit.asideZ;
    out.vx = dirX * out.launch;
    out.vz = dirZ * out.launch;
  }
  out.carDvX = (-hit.nx * out.impulse) / car;
  out.carDvZ = (-hit.nz * out.impulse) / car;
  return out;
}

/** The phases of a knock. */
export type KnockPhase = 'stagger' | 'airborne' | 'tumbling' | 'stunned' | 'recovering';

/** Events of a knock step, as bits: each fires once per knock. */
export const KNOCK_CRY = 1;
export const KNOCK_LAND = 2;
export const KNOCK_UP = 4;
export const KNOCK_DONE = 8;

/** One knocked animal. */
export interface Knock {
  active: boolean;
  /** The animal slot it belongs to. */
  slot: number;
  phase: KnockPhase;
  /** True for a heavy animal that braced. */
  heavy: boolean;
  /** Its feet (the lowest point of its body), and its velocity. */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** The ground under it now. */
  floor: number;
  /** Yaw (heading 0 faces +Z) and the roll about its own nose to tail axis, radians. */
  heading: number;
  roll: number;
  rollRate: number;
  yawRate: number;
  /** +1 or -1: the way it rolls over (or sways). */
  rollSign: number;
  /** The roll it lies at once settled, NaN before it settles. */
  rollTarget: number;
  /** The roll it got up from. */
  rollFrom: number;
  /** Seconds since the hit and since the phase began. */
  total: number;
  time: number;
  /** Seconds it lies stunned. */
  stun: number;
  /** Seconds getting up takes, and the failed tries on the way (`struggleCurve`). */
  recover: number;
  struggles: number;
  /** The speed it was thrown at, m/s. */
  launch: number;
  /** True when it limps away. */
  limp: boolean;
  /** Where the vehicle was at the hit: it runs away from there. */
  fromX: number;
  fromZ: number;
  /** Events fired so far (bits), and the downward speed of its first landing. */
  fired: number;
  landSpeed: number;
  /** Seconds of time not yet stepped. */
  pending: number;
}

export function createKnock(): Knock {
  return {
    active: false,
    slot: -1,
    phase: 'stagger',
    heavy: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    floor: 0,
    heading: 0,
    roll: 0,
    rollRate: 0,
    yawRate: 0,
    rollSign: 1,
    rollTarget: Number.NaN,
    rollFrom: 0,
    total: 0,
    time: 0,
    stun: 0,
    recover: RECOVER_SECONDS,
    struggles: 0,
    launch: 0,
    limp: false,
    fromX: 0,
    fromZ: 0,
    fired: 0,
    landSpeed: 0,
    pending: 0,
  };
}

/** Seconds a thrown animal lies stunned, by how fast it was thrown. */
export function stunSeconds(launch: number): number {
  return Math.min(STUN_MAX_SECONDS, Math.max(STUN_MIN_SECONDS, 0.5 + STUN_PER_SPEED * launch));
}

/** Where the animal is when it is hit. */
export interface KnockStart {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

/**
 * Starts the knock of animal `slot` from a resolved hit (`resolveHit`, not `none`): thrown, it
 * spins over its side the way it flies (and a little about the vertical for an off center hit);
 * staggering or bracing, it sways away from the hit. `random` gives [0, 1).
 */
export function startKnock(
  knock: Knock,
  slot: number,
  hit: HitOutcome,
  start: KnockStart,
  fromX: number,
  fromZ: number,
  random: () => number,
): void {
  knock.active = true;
  knock.slot = slot;
  knock.heavy = hit.kind === 'brace';
  knock.phase = hit.kind === 'tumble' ? 'airborne' : 'stagger';
  knock.x = start.x;
  knock.y = start.y;
  knock.z = start.z;
  knock.floor = start.y;
  knock.vx = hit.vx;
  knock.vy = hit.vy;
  knock.vz = hit.vz;
  knock.heading = start.heading;
  knock.roll = 0;
  // Its right side (heading 0 faces +Z, so its right is -X): it rolls over toward where it goes.
  const rightX = -Math.cos(start.heading);
  const rightZ = Math.sin(start.heading);
  const across = hit.vx * rightX + hit.vz * rightZ;
  knock.rollSign = Math.abs(across) > 0.05 ? Math.sign(across) : random() < 0.5 ? -1 : 1;
  knock.rollRate =
    hit.kind === 'tumble' ? knock.rollSign * Math.min(MAX_ROLL_RATE, 0.8 * hit.launch) : 0;
  knock.yawRate = hit.kind === 'tumble' ? (random() * 2 - 1) * Math.min(4, 0.3 * hit.launch) : 0;
  knock.rollTarget = Number.NaN;
  knock.rollFrom = 0;
  knock.total = 0;
  knock.time = 0;
  knock.launch = hit.launch;
  knock.stun = hit.kind === 'tumble' ? stunSeconds(hit.launch) : 0;
  knock.recover = RECOVER_SECONDS;
  knock.struggles = 0;
  knock.limp = hit.kind === 'tumble' && hit.launch >= LIMP_LAUNCH_SPEED;
  knock.fromX = fromX;
  knock.fromZ = fromZ;
  knock.fired = 0;
  knock.landSpeed = 0;
  knock.pending = 0;
}

function fire(knock: Knock, event: number): number {
  if ((knock.fired & event) !== 0) return 0;
  knock.fired |= event;
  return event;
}

/**
 * Moves the knock along the ground by its velocity for one step, never into a wall (ground the
 * probe refuses, or ground higher than `STEP_UP_METERS` over its feet): there it bounces back.
 * Returns the ground height reached, or NaN when a wall held it.
 */
function slide(knock: Knock, h: number, ground: GroundProbe): number {
  const nextX = knock.x + knock.vx * h;
  const nextZ = knock.z + knock.vz * h;
  const floor = ground(nextX, nextZ);
  if (floor === undefined || floor - knock.y > STEP_UP_METERS) {
    knock.vx = -knock.vx * WALL_KEEP;
    knock.vz = -knock.vz * WALL_KEEP;
    return Number.NaN;
  }
  knock.x = nextX;
  knock.z = nextZ;
  return floor;
}

/** Slows the ground velocity by `decel` m/s² over `h` seconds. */
function brake(knock: Knock, decel: number, h: number): number {
  const speed = Math.hypot(knock.vx, knock.vz);
  if (speed <= 0) return 0;
  const keep = Math.max(0, speed - decel * h) / speed;
  knock.vx *= keep;
  knock.vz *= keep;
  return speed * keep;
}

function wrapAngle(angle: number): number {
  let wrapped = angle % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped <= -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

/**
 * The keys of getting up with failed tries: (share of the time, share of the way up). One try
 * rises halfway and sinks back; two tries rise less and sink twice before it stands.
 */
const STRUGGLE_KEYS: readonly (readonly (readonly [number, number])[])[] = [
  [
    [0, 0],
    [1, 1],
  ],
  [
    [0, 0],
    [0.34, 0.5],
    [0.5, 0.15],
    [1, 1],
  ],
  [
    [0, 0],
    [0.22, 0.38],
    [0.33, 0.08],
    [0.55, 0.6],
    [0.66, 0.3],
    [1, 1],
  ],
];

/**
 * How far up a rising animal is (0 lying, 1 standing) at `share` of its getting up, with
 * `struggles` failed tries (0 to 2) on the way; smooth between the keys.
 */
export function struggleCurve(share: number, struggles: number): number {
  const t = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 1));
  const keys =
    STRUGGLE_KEYS[Math.min(STRUGGLE_KEYS.length - 1, Math.max(0, Math.round(struggles)))] ??
    STRUGGLE_KEYS[0] ??
    [];
  for (let index = 1; index < keys.length; index += 1) {
    const [t1, v1] = keys[index] ?? [1, 1];
    if (t > t1 && index < keys.length - 1) continue;
    const [t0, v0] = keys[index - 1] ?? [0, 0];
    const local = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
    const eased = local * local * (3 - 2 * local);
    return v0 + (v1 - v0) * eased;
  }
  return 1;
}

/** The nearest roll at which a body lies on its side: a quarter turn plus whole half turns. */
export function lyingRoll(roll: number): number {
  return Math.round((roll - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
}

function stepOnce(knock: Knock, profile: KnockProfile, h: number, ground: GroundProbe): number {
  let events = 0;
  knock.total += h;
  knock.time += h;
  switch (knock.phase) {
    case 'stagger': {
      brake(knock, STAGGER_FRICTION, h);
      const floor = slide(knock, h, ground);
      if (Number.isNaN(floor)) {
        knock.vx = 0;
        knock.vz = 0;
      } else {
        knock.floor = floor;
      }
      knock.y = knock.floor;
      const share = Math.min(1, knock.time / STAGGER_SECONDS);
      const sway = knock.heavy ? BRACE_TILT : STAGGER_TILT;
      knock.roll = knock.rollSign * sway * Math.sin(Math.PI * share);
      if (knock.time >= CRY_DELAY_SECONDS * 0.5) events |= fire(knock, KNOCK_CRY);
      if (knock.time >= STAGGER_SECONDS) {
        knock.roll = 0;
        events |= fire(knock, KNOCK_DONE);
      }
      return events;
    }
    case 'airborne': {
      knock.vy -= GRAVITY * h;
      const air = Math.exp(-profile.drag * h);
      knock.vx *= air;
      knock.vz *= air;
      const floor = slide(knock, h, ground);
      if (!Number.isNaN(floor)) knock.floor = floor;
      knock.y += knock.vy * h;
      knock.roll += knock.rollRate * h;
      knock.heading = wrapAngle(knock.heading + knock.yawRate * h);
      if (knock.total >= CRY_DELAY_SECONDS) events |= fire(knock, KNOCK_CRY);
      if (knock.y <= knock.floor) {
        knock.y = knock.floor;
        const down = Math.max(0, -knock.vy);
        if ((knock.fired & KNOCK_LAND) === 0) knock.landSpeed = down;
        events |= fire(knock, KNOCK_LAND);
        events |= fire(knock, KNOCK_CRY);
        if (down > BOUNCE_MIN_SPEED) {
          knock.vy = down * GROUND_BOUNCE;
          knock.vx *= BOUNCE_KEEP;
          knock.vz *= BOUNCE_KEEP;
          knock.rollRate *= 0.6;
          knock.yawRate *= 0.5;
        } else {
          knock.vy = 0;
          knock.phase = 'tumbling';
          knock.time = 0;
        }
      }
      return events;
    }
    case 'tumbling': {
      const speed = brake(knock, GROUND_FRICTION, h);
      knock.yawRate *= Math.exp(-3 * h);
      knock.heading = wrapAngle(knock.heading + knock.yawRate * h);
      if (speed > SETTLE_SPEED) {
        const floor = slide(knock, h, ground);
        if (!Number.isNaN(floor)) {
          if (floor < knock.floor - DROP_METERS) {
            // Off a ledge: it falls again from where it is.
            knock.floor = floor;
            knock.phase = 'airborne';
            knock.time = 0;
            return events;
          }
          knock.floor = floor;
        }
        knock.y = knock.floor;
        const rate = (ROLL_SHARE * speed) / Math.max(0.05, profile.sideHalfWidth);
        knock.rollRate = knock.rollSign * Math.min(MAX_ROLL_RATE, rate);
        knock.roll += knock.rollRate * h;
        return events;
      }
      knock.vx = 0;
      knock.vz = 0;
      knock.y = knock.floor;
      if (Number.isNaN(knock.rollTarget)) knock.rollTarget = lyingRoll(knock.roll);
      knock.roll += (knock.rollTarget - knock.roll) * Math.min(1, SETTLE_RATE * h);
      if (Math.abs(knock.rollTarget - knock.roll) < 0.03) {
        knock.roll = wrapAngle(knock.rollTarget);
        knock.phase = 'stunned';
        knock.time = 0;
      }
      return events;
    }
    case 'stunned': {
      knock.y = knock.floor;
      if (knock.time >= knock.stun) {
        knock.phase = 'recovering';
        knock.time = 0;
        knock.rollFrom = wrapAngle(knock.roll);
        events |= fire(knock, KNOCK_UP);
      }
      return events;
    }
    case 'recovering': {
      knock.y = knock.floor;
      const share = Math.min(1, knock.time / Math.max(0.1, knock.recover));
      knock.roll = knock.rollFrom * (1 - struggleCurve(share, knock.struggles));
      if (share >= 1) {
        knock.roll = 0;
        events |= fire(knock, KNOCK_DONE);
      }
      return events;
    }
  }
}

/**
 * Advances a knock by `delta` seconds of the frame in fixed `KNOCK_STEP` steps (at most
 * `MAX_STEPS_PER_FRAME`), reading the ground with `ground`. Returns the events that fired in
 * this call (`KNOCK_CRY`, `KNOCK_LAND`, `KNOCK_UP`, `KNOCK_DONE`), each once per knock. After
 * `KNOCK_DONE` it stays where it is and steps no more.
 */
export function stepKnock(
  knock: Knock,
  profile: KnockProfile,
  delta: number,
  ground: GroundProbe,
): number {
  if (!knock.active || (knock.fired & KNOCK_DONE) !== 0) return 0;
  knock.pending = Math.min(knock.pending + Math.max(0, delta), KNOCK_STEP * MAX_STEPS_PER_FRAME);
  let events = 0;
  while (knock.pending >= KNOCK_STEP - 1e-9) {
    knock.pending -= KNOCK_STEP;
    events |= stepOnce(knock, profile, KNOCK_STEP, ground);
    if ((events & KNOCK_DONE) !== 0) {
      knock.pending = 0;
      break;
    }
  }
  return events;
}

/**
 * How high the body's center is over its feet at a roll: its center height standing, its half
 * thickness lying on its side.
 */
export function centerLift(profile: KnockProfile, roll: number): number {
  return (
    profile.centerHeight * Math.abs(Math.cos(roll)) +
    profile.sideHalfWidth * Math.abs(Math.sin(roll))
  );
}

/** The clip a knocked animal plays and its rate. */
export interface KnockClip {
  clip: string;
  rate: number;
}

/**
 * The clip of a knock: legs scrambling in the air and while it rolls (the chicken, which has no
 * run, a hurried walk), a slow breath while it lies stunned, its idle while it gets up and
 * while it staggers.
 */
export function knockClip(phase: KnockPhase, species: AnimalSpecies, out: KnockClip): KnockClip {
  const scramble = species === 'chicken' ? 'walk' : 'flee';
  switch (phase) {
    case 'airborne':
    case 'tumbling':
      out.clip = scramble;
      out.rate = species === 'chicken' ? 3 : 1.6;
      return out;
    case 'stunned':
      out.clip = 'idle';
      out.rate = 0.35;
      return out;
    case 'stagger':
    case 'recovering':
      out.clip = 'idle';
      out.rate = 1;
      return out;
  }
}

/** Knocked animals at once at most: more hits than this fall back to a plain shove. */
export const MAX_KNOCKS = 4;

/** The knocked animals: a fixed pool, made once. */
export class KnockPool {
  readonly knocks: readonly Knock[] = Array.from({ length: MAX_KNOCKS }, createKnock);

  /** The knock of animal `slot`, if it has one. */
  of(slot: number): Knock | undefined {
    for (const knock of this.knocks) if (knock.active && knock.slot === slot) return knock;
    return undefined;
  }

  /** A free knock for animal `slot`, or undefined while every one is in use. */
  claim(slot: number): Knock | undefined {
    const own = this.of(slot);
    if (own !== undefined) return own;
    for (const knock of this.knocks) {
      if (!knock.active) {
        knock.slot = slot;
        return knock;
      }
    }
    return undefined;
  }

  release(knock: Knock): void {
    knock.active = false;
    knock.slot = -1;
  }

  /** Releases the knock of animal `slot` (it left the scene). */
  releaseSlot(slot: number): void {
    const knock = this.of(slot);
    if (knock !== undefined) this.release(knock);
  }

  get count(): number {
    let count = 0;
    for (const knock of this.knocks) if (knock.active) count += 1;
    return count;
  }
}
