/**
 * How soft plants are pushed aside and spring back (presentation only). The foliage vertex
 * shader (`scenes/world/foliage-bend.ts`) bends every plant away from a small set of contacts,
 * vertical cylinders with an amplitude each; this module moves those contacts on the CPU, once
 * per frame and without allocating:
 *
 * - every interactor near the camera (the player, the vehicle's front and rear, the nearest
 *   animals) holds a live contact that follows it at full amplitude;
 * - while it moves through plants it leaves a trail of contacts behind it, one every
 *   `trailSpacing`; a trail contact stays held while its interactor is still over it, and once
 *   the interactor has passed it is released: its amplitude swings back to zero as a damped
 *   spring (`RELEASE_HERTZ`, `RELEASE_DAMPING`), so the plants it held overshoot, wobble, and
 *   settle in about a second;
 * - an interactor that goes away (the player gets into the vehicle, an animal leaves the range)
 *   releases its live contact the same way.
 *
 * The contacts are packed into the two uniform arrays the shader reads (`MAX_CONTACTS` of
 * each), plus a circle around all of them, outside which the shader skips the contacts.
 */

/** Contacts the shader reads. When the trails need more, the weakest released one gives way. */
export const MAX_CONTACTS = 20;
/** Floats per contact in each uniform array. */
export const CONTACT_FLOATS = 4;

/** How fast a released contact swings back, in hertz, and how damped (0 none, 1 critical). */
export const RELEASE_HERTZ = 1.5;
export const RELEASE_DAMPING = 0.3;
/** How fast a contact reaches its full push when it appears, in radians per second. */
export const ATTACK_RATE = 14;
/** A released contact this still is gone. */
const SETTLED = 0.015;
/** The longest step of the spring; a longer frame is taken in steps of this size. */
const SPRING_STEP_SECONDS = 1 / 120;
/** A trail contact stays held while its interactor is within this share of its radius. */
const HOLD_SHARE = 0.9;
/** Plants lean along the way of an interactor by this much per meter per second of its speed. */
export const LEAN_PER_SPEED = 0.12;
/** The most they lean along the way, as a share of the push. */
export const MAX_LEAN = 0.55;
/** The circle around the contacts reaches this far beyond their own radius, in meters. */
export const REACH_MARGIN_METERS = 0.6;

/** Something that pushes through plants: where it stands and how it moves this frame. */
export interface Interactor {
  /** Stable while it lives: a new id is a new interactor. */
  id: number;
  x: number;
  z: number;
  /** Its radius on the ground, in meters. */
  radius: number;
  /** The height of its feet and of its top: plants above or below it are not pushed. */
  bottom: number;
  top: number;
  /** Its velocity on the ground, meters per second. */
  vx: number;
  vz: number;
  /** True while it stands in plants: only then does it leave a trail. */
  inPlants: boolean;
}

export function createInteractor(): Interactor {
  return {
    id: -1,
    x: 0,
    z: 0,
    radius: 0,
    bottom: 0,
    top: 0,
    vx: 0,
    vz: 0,
    inPlants: false,
  };
}

/** How far apart an interactor of `radius` moving at `speed` leaves its trail contacts. */
export function trailSpacing(radius: number, speed: number): number {
  return Math.max(radius * 0.9, speed * 0.12);
}

type ContactState = 'free' | 'live' | 'held' | 'released';

interface Contact {
  state: ContactState;
  owner: number;
  x: number;
  z: number;
  radius: number;
  bottom: number;
  top: number;
  leanX: number;
  leanZ: number;
  amplitude: number;
  velocity: number;
  /** Live contacts: where the last trail contact was left. */
  dropX: number;
  dropZ: number;
  /** Live contacts: seen this frame. */
  seen: boolean;
}

function freeContact(): Contact {
  return {
    state: 'free',
    owner: -1,
    x: 0,
    z: 0,
    radius: 0,
    bottom: 0,
    top: 0,
    leanX: 0,
    leanZ: 0,
    amplitude: 0,
    velocity: 0,
    dropX: 0,
    dropZ: 0,
    seen: false,
  };
}

/**
 * One step of a released contact's spring toward 0: a damped oscillator, semi-implicit Euler.
 * Writes the amplitude and its velocity into `out` ([amplitude, velocity]).
 */
export function releaseStep(amplitude: number, velocity: number, dt: number, out: number[]): void {
  const omega = 2 * Math.PI * RELEASE_HERTZ;
  const accel = -omega * omega * amplitude - 2 * RELEASE_DAMPING * omega * velocity;
  const v = velocity + accel * dt;
  out[0] = amplitude + v * dt;
  out[1] = v;
}

/** One step of a held contact toward its full push: critically damped, no overshoot. */
export function attackStep(amplitude: number, velocity: number, dt: number, out: number[]): void {
  const accel = ATTACK_RATE * ATTACK_RATE * (1 - amplitude) - 2 * ATTACK_RATE * velocity;
  const v = velocity + accel * dt;
  out[0] = Math.min(1.05, amplitude + v * dt);
  out[1] = v;
}

// Scratch pair of the spring steps.
const PAIR = [0, 0];

function advance(contact: Contact, dt: number): void {
  const release = contact.state === 'released';
  let left = Math.max(0, Math.min(dt, 0.25));
  while (left > 1e-6) {
    const step = Math.min(left, SPRING_STEP_SECONDS);
    if (release) releaseStep(contact.amplitude, contact.velocity, step, PAIR);
    else attackStep(contact.amplitude, contact.velocity, step, PAIR);
    contact.amplitude = PAIR[0] ?? 0;
    contact.velocity = PAIR[1] ?? 0;
    left -= step;
  }
  if (
    release &&
    Math.abs(contact.amplitude) < SETTLED &&
    Math.abs(contact.velocity) < SETTLED * 10
  ) {
    contact.state = 'free';
    contact.owner = -1;
  }
}

function leanOf(interactor: Interactor, out: Contact): void {
  const speed = Math.hypot(interactor.vx, interactor.vz);
  if (speed < 1e-3) {
    out.leanX = 0;
    out.leanZ = 0;
    return;
  }
  const lean = Math.min(MAX_LEAN, speed * LEAN_PER_SPEED) / speed;
  out.leanX = interactor.vx * lean;
  out.leanZ = interactor.vz * lean;
}

function follow(contact: Contact, interactor: Interactor): void {
  contact.x = interactor.x;
  contact.z = interactor.z;
  contact.radius = interactor.radius;
  contact.bottom = interactor.bottom;
  contact.top = interactor.top;
  leanOf(interactor, contact);
}

export class FoliagePush {
  private readonly contacts: Contact[] = Array.from({ length: MAX_CONTACTS }, freeContact);
  /** x, z, radius, amplitude per contact. */
  readonly shape = new Float32Array(MAX_CONTACTS * CONTACT_FLOATS);
  /** Lean x, lean z, bottom, top per contact. */
  readonly motion = new Float32Array(MAX_CONTACTS * CONTACT_FLOATS);
  /** Center x, center z, radius of the circle around every contact (0: none), and 0. */
  readonly reach = new Float32Array(4);
  /** Contacts packed now. */
  count = 0;

  /**
   * Moves every contact one frame: the first `count` of `interactors` are those near the camera
   * this frame (ids stable, at most `MAX_CONTACTS`).
   */
  update(dt: number, interactors: readonly Interactor[], count: number): void {
    const { contacts } = this;
    for (const contact of contacts) contact.seen = false;
    for (let index = 0; index < count && index < interactors.length; index += 1) {
      const interactor = interactors[index];
      if (interactor === undefined) continue;
      let live = this.liveOf(interactor.id);
      if (live === undefined) {
        live = this.claim();
        if (live === undefined) continue;
        live.state = 'live';
        live.owner = interactor.id;
        live.amplitude = 0;
        live.velocity = 0;
        live.dropX = interactor.x;
        live.dropZ = interactor.z;
      }
      live.seen = true;
      follow(live, interactor);
      const speed = Math.hypot(interactor.vx, interactor.vz);
      const moved = Math.hypot(interactor.x - live.dropX, interactor.z - live.dropZ);
      if (moved >= trailSpacing(interactor.radius, speed)) {
        live.dropX = interactor.x;
        live.dropZ = interactor.z;
        if (interactor.inPlants) {
          const trail = this.claim();
          if (trail !== undefined) {
            trail.state = 'held';
            trail.owner = interactor.id;
            follow(trail, interactor);
            trail.amplitude = live.amplitude;
            trail.velocity = 0;
          }
        }
      }
    }
    for (const contact of contacts) {
      if (contact.state === 'live' && !contact.seen) {
        contact.state = 'released';
        contact.velocity = 0;
      }
      if (contact.state === 'held') {
        const owner = this.ownerOf(contact.owner, interactors, count);
        const near =
          owner !== undefined &&
          Math.hypot(owner.x - contact.x, owner.z - contact.z) < contact.radius * HOLD_SHARE;
        if (!near) {
          contact.state = 'released';
          contact.velocity = 0;
        }
      }
      if (contact.state !== 'free') advance(contact, dt);
    }
    this.pack();
  }

  /** Contacts in use now, for tests and the debug overlay. */
  get active(): number {
    return this.contacts.filter((contact) => contact.state !== 'free').length;
  }

  /** Drops every contact. */
  reset(): void {
    for (const contact of this.contacts) {
      contact.state = 'free';
      contact.owner = -1;
    }
    this.pack();
  }

  private liveOf(id: number): Contact | undefined {
    for (const contact of this.contacts) {
      if (contact.state === 'live' && contact.owner === id) return contact;
    }
    return undefined;
  }

  private ownerOf(
    id: number,
    interactors: readonly Interactor[],
    count: number,
  ): Interactor | undefined {
    for (let index = 0; index < count && index < interactors.length; index += 1) {
      const interactor = interactors[index];
      if (interactor?.id === id) return interactor;
    }
    return undefined;
  }

  /** A free contact, or the weakest released one; undefined when every one is live or held. */
  private claim(): Contact | undefined {
    let weakest: Contact | undefined;
    let energy = Infinity;
    for (const contact of this.contacts) {
      if (contact.state === 'free') return contact;
      if (contact.state !== 'released') continue;
      const own = Math.abs(contact.amplitude) + Math.abs(contact.velocity) * 0.1;
      if (own < energy) {
        energy = own;
        weakest = contact;
      }
    }
    return weakest;
  }

  private pack(): void {
    const { shape, motion, reach } = this;
    let count = 0;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const contact of this.contacts) {
      if (contact.state === 'free') continue;
      const at = count * CONTACT_FLOATS;
      shape[at] = contact.x;
      shape[at + 1] = contact.z;
      shape[at + 2] = contact.radius;
      shape[at + 3] = contact.amplitude;
      motion[at] = contact.leanX;
      motion[at + 1] = contact.leanZ;
      motion[at + 2] = contact.bottom;
      motion[at + 3] = contact.top;
      const span = contact.radius + REACH_MARGIN_METERS;
      minX = Math.min(minX, contact.x - span);
      minZ = Math.min(minZ, contact.z - span);
      maxX = Math.max(maxX, contact.x + span);
      maxZ = Math.max(maxZ, contact.z + span);
      count += 1;
    }
    this.count = count;
    if (count === 0) {
      reach.fill(0);
      return;
    }
    reach[0] = (minX + maxX) / 2;
    reach[1] = (minZ + maxZ) / 2;
    reach[2] = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    reach[3] = 0;
  }
}

/** An animal as the push reads it. */
export interface PushingAnimal {
  readonly active: boolean;
  readonly x: number;
  readonly z: number;
}

/**
 * The indices of the `max` nearest active animals within `range` of (`x`, `z`), nearest first,
 * written into `out`; returns how many.
 */
export function nearestAnimals(
  animals: readonly (PushingAnimal | undefined)[],
  x: number,
  z: number,
  range: number,
  max: number,
  out: number[],
  distances: number[],
): number {
  let found = 0;
  for (let index = 0; index < animals.length; index += 1) {
    const animal = animals[index];
    if (animal?.active !== true) continue;
    const distance = Math.hypot(animal.x - x, animal.z - z);
    if (distance > range) continue;
    // Insertion into the sorted few.
    let slot = Math.min(found, max);
    while (slot > 0 && (distances[slot - 1] ?? Infinity) > distance) {
      if (slot < max) {
        distances[slot] = distances[slot - 1] ?? Infinity;
        out[slot] = out[slot - 1] ?? -1;
      }
      slot -= 1;
    }
    if (slot < max) {
      distances[slot] = distance;
      out[slot] = index;
      found = Math.min(max, found + 1);
    }
  }
  return found;
}
