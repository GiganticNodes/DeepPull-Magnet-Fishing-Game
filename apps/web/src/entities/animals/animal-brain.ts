import type { SpeciesTraits } from './species.ts';

/**
 * What one animal does from frame to frame (PRD 5.3): it idles, walks to a spot near its home,
 * pecks (the chicken), and flees from a moving vehicle or from a player who walks right up to
 * it. Run into, it is startled: it hops (a chicken's flutter, a dog's jump back) and flees for a
 * few seconds; a vehicle bearing down makes it dodge out of the lane. Pure and allocation free:
 * the world gives it the time step, a random source, the threats near it, and a way to read the
 * ground, and it moves the animal's state in place. It reads only public, local facts (where the
 * player and the vehicle are), never game state.
 */

export type AnimalMode = 'idle' | 'walk' | 'peck' | 'flee';

export interface AnimalState {
  x: number;
  y: number;
  z: number;
  /** Yaw in radians; heading 0 faces +Z, as the models do. */
  heading: number;
  mode: AnimalMode;
  /** Seconds left of an idle or a peck. */
  timer: number;
  targetX: number;
  targetZ: number;
  /** Meters per second of the flight under way. */
  flightSpeed: number;
  /** Seconds left of the startle hop (`STARTLE_SECONDS` when it begins); 0 for none. */
  startle: number;
  /** Seconds left of a flight after a bump or a dodge, which no other threat interrupts. */
  panic: number;
  /** Where it lives: walks stay within `radius` of it, flights within twice that. */
  readonly homeX: number;
  readonly homeZ: number;
  readonly radius: number;
}

/** Something the animal may flee from: a moving vehicle or a player on foot. */
export interface Threat {
  x: number;
  z: number;
  /** Closer than this, the animal flees, in meters. 0 for none. */
  reach: number;
}

/**
 * The height of the ground an animal of this kind can stand on at a point, or undefined where
 * it cannot (water for a land animal, land for a duck, a wall, nothing loaded yet).
 */
export type GroundProbe = (x: number, z: number) => number | undefined;

export interface BrainInput {
  /** Seconds since the last step. */
  readonly delta: number;
  /** A random number in [0, 1). */
  readonly random: () => number;
  readonly threats: readonly Threat[];
  readonly ground: GroundProbe;
  /**
   * How far ahead of its center the body reaches (nose or rump), in meters: a step stands only
   * where the ground holds the leading edge too, so no body pokes into a wall. 0 by default.
   */
  readonly reach?: number;
}

/** How long a startle hop lasts, in seconds. */
export const STARTLE_SECONDS = 0.45;
/** How long a flight after a bump or a dodge goes on undisturbed, in seconds. */
export const PANIC_SECONDS = 3;
/** A bumped animal scatters up to this far to either side of straight away, in radians. */
const SCATTER_RADIANS = 0.9;

/** A fresh animal at a point of its home, idling. */
export function createAnimal(
  homeX: number,
  homeZ: number,
  radius: number,
  x: number,
  y: number,
  z: number,
  heading: number,
): AnimalState {
  return {
    x,
    y,
    z,
    heading,
    mode: 'idle',
    timer: 0,
    targetX: x,
    targetZ: z,
    flightSpeed: 0,
    startle: 0,
    panic: 0,
    homeX,
    homeZ,
    radius,
  };
}

/** Within this distance of its target a walk ends, in meters. */
const ARRIVE_METERS = 0.25;
/** A flight that ends with the threat still close turns this far aside, in radians. */
const SWERVE_RADIANS = Math.PI / 2;

function between(range: readonly [number, number], random: () => number): number {
  return range[0] + (range[1] - range[0]) * random();
}

/** Wraps an angle into (-PI, PI]. */
export function wrapAngle(angle: number): number {
  let wrapped = angle % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped <= -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

/** The nearest threat within its reach, or undefined. */
export function nearestThreat(
  state: Pick<AnimalState, 'x' | 'z'>,
  threats: readonly Threat[],
): Threat | undefined {
  let found: Threat | undefined;
  let best = Infinity;
  for (const threat of threats) {
    if (threat.reach <= 0) continue;
    const distance = Math.hypot(threat.x - state.x, threat.z - state.z);
    if (distance < threat.reach && distance < best) {
      best = distance;
      found = threat;
    }
  }
  return found;
}

/** Picks a walk to a random point near home; stays idle when the point is not ground. */
function startWalk(state: AnimalState, traits: SpeciesTraits, input: BrainInput): void {
  const angle = input.random() * Math.PI * 2;
  const length = between(traits.walkMeters, input.random);
  let x = state.x + Math.sin(angle) * length;
  let z = state.z + Math.cos(angle) * length;
  // Back toward home when the walk would leave it.
  const fromHome = Math.hypot(x - state.homeX, z - state.homeZ);
  if (fromHome > state.radius) {
    const pull = state.radius / fromHome;
    x = state.homeX + (x - state.homeX) * pull * input.random();
    z = state.homeZ + (z - state.homeZ) * pull * input.random();
  }
  if (input.ground(x, z) === undefined) {
    state.mode = 'idle';
    state.timer = between(traits.idleSeconds, input.random) * 0.5;
    return;
  }
  state.mode = 'walk';
  state.targetX = x;
  state.targetZ = z;
}

/**
 * Picks a flight away from the threat (turned aside by `swerve` radians when the way straight
 * away is blocked), bent toward home when it strays far (unless `homeward` is false).
 */
function startFlight(
  state: AnimalState,
  traits: SpeciesTraits,
  threat: Pick<Threat, 'x' | 'z'>,
  swerve = 0,
  speed = traits.fleeSpeed,
  meters = traits.fleeMeters,
  homeward = true,
): void {
  const away = Math.atan2(state.x - threat.x, state.z - threat.z) + swerve;
  let dx = Math.sin(away);
  let dz = Math.cos(away);
  // Far from home, the flight bends back toward it.
  const homeX = state.homeX - state.x;
  const homeZ = state.homeZ - state.z;
  const fromHome = Math.hypot(homeX, homeZ);
  if (homeward && fromHome > state.radius) {
    const bend = Math.min(1, (fromHome - state.radius) / state.radius);
    dx = dx * (1 - bend) + (homeX / fromHome) * bend;
    dz = dz * (1 - bend) + (homeZ / fromHome) * bend;
  }
  state.mode = 'flee';
  state.flightSpeed = speed;
  state.targetX = state.x + dx * meters;
  state.targetZ = state.z + dz * meters;
}

/** Turns toward a heading at the species' turning speed. */
function turnToward(state: AnimalState, goal: number, traits: SpeciesTraits, delta: number): void {
  const turn = wrapAngle(goal - state.heading);
  const most = traits.turnRate * delta;
  state.heading = wrapAngle(state.heading + Math.max(-most, Math.min(most, turn)));
}

/** Moves toward the target at `speed`. Returns false when the ground ahead stopped it. */
function moveToward(
  state: AnimalState,
  speed: number,
  traits: SpeciesTraits,
  input: BrainInput,
): boolean {
  const dx = state.targetX - state.x;
  const dz = state.targetZ - state.z;
  const distance = Math.hypot(dx, dz);
  if (distance < ARRIVE_METERS) return false;
  const goal = Math.atan2(dx, dz);
  turnToward(state, goal, traits, input.delta);
  // It walks the way it faces, slower while it still turns.
  const facing = Math.max(0, Math.cos(wrapAngle(goal - state.heading)));
  const step = Math.min(distance, speed * input.delta * (0.25 + 0.75 * facing));
  // The way it faces first; while it turns away from something in its way, straight at the goal.
  return stepTo(state, state.heading, step, input) || stepTo(state, goal, step, input);
}

/** Steps along a direction when there is ground there. */
function stepTo(state: AnimalState, direction: number, step: number, input: BrainInput): boolean {
  const dx = Math.sin(direction);
  const dz = Math.cos(direction);
  return moveTo(state, state.x + dx * step, state.z + dz * step, dx, dz, input);
}

/**
 * Moves to a point when the ground holds it and the body's leading edge along (`dx`, `dz`), a
 * unit direction. Returns false, and leaves the animal where it is, otherwise.
 */
function moveTo(
  state: AnimalState,
  x: number,
  z: number,
  dx: number,
  dz: number,
  input: Pick<BrainInput, 'ground' | 'reach'>,
): boolean {
  const y = input.ground(x, z);
  if (y === undefined) return false;
  const reach = input.reach ?? 0;
  if (reach > 0 && input.ground(x + dx * reach, z + dz * reach) === undefined) return false;
  state.x = x;
  state.y = y;
  state.z = z;
  return true;
}

/**
 * Shoves the animal by (`dx`, `dz`) meters, as far as the ground lets it: the whole way, else
 * along whichever axis is free (it slides along a wall), else not at all. Never through a wall,
 * onto water, or up a step. Returns the share of the shove it moved, from 0 to 1.
 */
export function shoveAnimal(
  state: AnimalState,
  dx: number,
  dz: number,
  input: Pick<BrainInput, 'ground' | 'reach'>,
): number {
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return 1;
  const ux = dx / length;
  const uz = dz / length;
  if (moveTo(state, state.x + dx, state.z + dz, ux, uz, input)) return 1;
  // Along the wall: the free axis keeps the part of the shove that runs along it.
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const first = alongX ? [dx, 0] : [0, dz];
  const second = alongX ? [0, dz] : [dx, 0];
  for (const [sx = 0, sz = 0] of [first, second]) {
    const part = Math.hypot(sx, sz);
    if (part < 1e-6) continue;
    if (moveTo(state, state.x + sx, state.z + sz, sx / part, sz / part, input)) {
      return part / length;
    }
  }
  return 0;
}

/**
 * Startles the animal that something ran into at (`fromX`, `fromZ`): it hops, and flees away
 * from it for a few seconds, scattered to one side (an animal that never moves only hops).
 * Returns false, changing nothing, while it is still in the air from the last startle.
 */
export function startleAnimal(
  state: AnimalState,
  traits: SpeciesTraits,
  fromX: number,
  fromZ: number,
  random: () => number,
): boolean {
  if (state.startle > 0) return false;
  state.startle = STARTLE_SECONDS;
  const speed = Math.max(traits.fleeSpeed, traits.bumpSpeed);
  if (speed <= 0 || traits.walkSpeed <= 0) return true;
  const swerve = (random() * 2 - 1) * SCATTER_RADIANS;
  startFlight(state, traits, { x: fromX, z: fromZ }, swerve, speed, traits.bumpMeters);
  state.panic = PANIC_SECONDS;
  return true;
}

/**
 * Sends the animal `meters` along (`sideX`, `sideZ`), a unit direction out of a vehicle's lane,
 * with a startle. Returns false while a flight after a bump or a dodge is still under way, or
 * for an animal that never moves.
 */
export function dodgeAnimal(
  state: AnimalState,
  traits: SpeciesTraits,
  sideX: number,
  sideZ: number,
  meters: number,
): boolean {
  if (state.panic > 0) return false;
  const speed = Math.max(traits.fleeSpeed, traits.bumpSpeed);
  if (speed <= 0 || traits.walkSpeed <= 0) return false;
  state.mode = 'flee';
  state.flightSpeed = speed;
  state.targetX = state.x + sideX * meters;
  state.targetZ = state.z + sideZ * meters;
  state.panic = PANIC_SECONDS;
  if (state.startle <= 0) state.startle = STARTLE_SECONDS;
  return true;
}

/** A limping animal runs at this share of its flight speed. */
export const LIMP_SHARE = 0.45;
/** After a knock it flees undisturbed this long, seconds. */
export const KNOCKED_PANIC_SECONDS = 5;
/** The ways a knocked animal tries to run, radians off straight away from the vehicle. */
const BOLT_SWERVES: readonly number[] = [0, 0.7, -0.7, 1.4, -1.4, Math.PI];
/** It runs a way whose ground holds this far along it, meters. */
const BOLT_CHECK_METERS = 1;

/**
 * Sends an animal that just got up from a knock (`systems/wildlife/animal-knock.ts`) away from
 * the vehicle at (`fromX`, `fromZ`): at its full flight speed, or limping at `LIMP_SHARE` of it
 * (never slower than a brisk walk), for `KNOCKED_PANIC_SECONDS` undisturbed, then it calms down
 * as after any flight. An animal that never moves only stands up.
 */
export function boltAfterKnock(
  state: AnimalState,
  traits: SpeciesTraits,
  fromX: number,
  fromZ: number,
  limp: boolean,
  ground?: GroundProbe,
): void {
  state.startle = 0;
  const speed = Math.max(traits.fleeSpeed, traits.bumpSpeed);
  if (speed <= 0 || traits.walkSpeed <= 0) {
    state.mode = 'idle';
    state.timer = traits.idleSeconds[0];
    state.panic = 0;
    return;
  }
  const pace = limp ? Math.max(traits.walkSpeed * 1.3, speed * LIMP_SHARE) : speed;
  // Straight away from the vehicle (its walks bring it home later), or aside where that is
  // blocked: the first way whose first meter is ground.
  const meters = Math.max(traits.fleeMeters, 6);
  for (const swerve of BOLT_SWERVES) {
    startFlight(state, traits, { x: fromX, z: fromZ }, swerve, pace, meters, false);
    const length = Math.hypot(state.targetX - state.x, state.targetZ - state.z);
    const stepX = state.x + ((state.targetX - state.x) / length) * BOLT_CHECK_METERS;
    const stepZ = state.z + ((state.targetZ - state.z) / length) * BOLT_CHECK_METERS;
    if (ground === undefined || ground(stepX, stepZ) !== undefined) break;
  }
  state.panic = KNOCKED_PANIC_SECONDS;
}

/** How high the animal is in its startle hop now, in meters: an arc over `STARTLE_SECONDS`. */
export function hopHeight(state: Pick<AnimalState, 'startle'>, traits: SpeciesTraits): number {
  if (state.startle <= 0 || traits.hopMeters <= 0) return 0;
  const done = 1 - Math.min(1, state.startle / STARTLE_SECONDS);
  return traits.hopMeters * Math.sin(Math.PI * done);
}

/** Advances one animal by one frame. */
export function stepAnimal(state: AnimalState, traits: SpeciesTraits, input: BrainInput): void {
  state.startle = Math.max(0, state.startle - input.delta);
  state.panic = Math.max(0, state.panic - input.delta);
  // A threat close by turns any calm moment into a flight.
  const threat = traits.fleeSpeed > 0 ? nearestThreat(state, input.threats) : undefined;
  if (threat !== undefined && state.mode !== 'flee') startFlight(state, traits, threat);

  switch (state.mode) {
    case 'flee': {
      if (state.flightSpeed > 0 && moveToward(state, state.flightSpeed, traits, input)) return;
      // Arrived or cornered: run on, sideways, while the threat is still close; else calm down.
      const still = traits.fleeSpeed > 0 ? nearestThreat(state, input.threats) : undefined;
      if (still !== undefined) {
        startFlight(state, traits, still, (input.random() < 0.5 ? -1 : 1) * SWERVE_RADIANS);
        return;
      }
      state.panic = 0;
      state.mode = 'idle';
      state.timer = between(traits.idleSeconds, input.random);
      return;
    }
    case 'walk': {
      if (!moveToward(state, traits.walkSpeed, traits, input)) {
        state.mode = traits.pecks && input.random() < 0.6 ? 'peck' : 'idle';
        state.timer = between(traits.idleSeconds, input.random);
      }
      return;
    }
    case 'idle':
    case 'peck': {
      state.timer -= input.delta;
      if (state.timer > 0) return;
      if (traits.walkSpeed <= 0) {
        state.timer = between(traits.idleSeconds, input.random);
        return;
      }
      if (traits.pecks && state.mode === 'idle' && input.random() < 0.4) {
        state.mode = 'peck';
        state.timer = between(traits.idleSeconds, input.random);
        return;
      }
      startWalk(state, traits, input);
      return;
    }
  }
}
