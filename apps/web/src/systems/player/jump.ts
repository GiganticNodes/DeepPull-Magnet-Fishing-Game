import type { Place } from '../world-layout.ts';

/**
 * The jump on foot (presentation only: nothing here reaches the chain). A grounded, realistic
 * jump (ADR 0007), not an arcade hop: Space (the throw binding, when it means nothing else, see
 * `systems/input/space-key.ts`) starts a short wind-up while the legs load, then the body leaves
 * the ground with the upward speed that lifts the feet `JUMP_HEIGHT` under the walk's gravity,
 * flies with little air control, and lands with a short recovery that eases the pace back.
 *
 * - Coyote time: a press up to `COYOTE_SECONDS` after walking off an edge still jumps.
 * - Jump buffer: a press up to `BUFFER_SECONDS` before touching down jumps on landing.
 * - No double jump: the body must stand on the ground again before the next jump.
 *
 * The on foot rig steps it at the physics rate and writes `playerJump` for the figure, with the
 * real vertical speed, the ground contact, and every touchdown: the figure's jump pose follows
 * them (`jump-motion.ts`, `jump-pose.ts`). Pure.
 */

/** Gravity on the player (the walk's own, `on-foot.ts` GRAVITY), in meters per second squared. */
const JUMP_GRAVITY = 9.81;

/** How high the feet clear the ground at the top of a jump, in meters. */
export const JUMP_HEIGHT = 0.45;
/** The upward speed at the moment the feet leave the ground, in meters per second. */
export const JUMP_SPEED = Math.sqrt(2 * JUMP_GRAVITY * JUMP_HEIGHT);
/**
 * How high the body rises in the hop of a player standing in water deeper than the hips: the
 * legs push off the bed against the water's hold, so it is a low bob, not a jump (bug 137).
 */
export const HOP_HEIGHT = 0.18;
/** The upward speed of the hop, in meters per second. */
export const HOP_SPEED = Math.sqrt(2 * JUMP_GRAVITY * HOP_HEIGHT);
/**
 * The legs load before the body leaves the ground, in seconds: long enough for the crouch and the
 * arms' back swing to read (`jump-motion.ts`), short enough that Space still feels immediate.
 */
export const WINDUP_SECONDS = 0.12;
/** On the move (from `RUN_WINDUP_SPEED`) the takeoff comes out of the stride: a shorter wind-up. */
export const RUN_WINDUP_SECONDS = 0.08;
/** At this ground speed or faster a jump takes the shorter wind-up, meters per second. */
export const RUN_WINDUP_SPEED = 2.5;
/** After walking off an edge a press still jumps this long, in seconds. */
export const COYOTE_SECONDS = 0.12;
/** A press this long before touching down jumps on landing, in seconds. */
export const BUFFER_SECONDS = 0.15;
/** The landing's length: the pace is held back this long after a touchdown, in seconds. */
export const LAND_SECONDS = 0.4;
/** A walk off an edge counts as a fall after this long in the air (a kerb never does), s. */
export const FALL_CLIP_AFTER = 0.25;
/** How fast the feet steer the body in the air, in meters per second squared: hardly at all. */
export const AIR_ACCELERATION = 2.5;
/**
 * The pace while landing: down to this share of the top speed at touchdown after a long fall,
 * back to the full pace by the end of the landing. A jump on the spot or a hop up a step barely
 * slows (`landingPace`).
 */
export const HARD_LANDING_PACE = 0.35;
/** A touchdown this fast (meters per second down) or slower is a light one; this fast a hard one. */
export const LIGHT_LANDING_SPEED = 3.2;
export const HARD_LANDING_SPEED = 7;

export type JumpPhase = 'ground' | 'windup' | 'air' | 'land';

/** A jump on land or wading (`jump`), or the low hop off the bed chest deep (`hop`). */
export type JumpKind = 'jump' | 'hop';

/** What the figure reads about the jump, written by the on foot rig every physics step. */
export interface PlayerJump {
  phase: JumpPhase;
  /** Seconds in the phase. */
  seconds: number;
  /** True while in the air from a jump, false from a walk off an edge. */
  jumped: boolean;
  /** How hard the last landing was, 0 (light) to 1 (hard). */
  impact: number;
  /** The kind of the last jump: a hop keeps the figure's wading clips. */
  kind: JumpKind;
  /** The last jump left the ground in water (a splash at the push-off). */
  launchWet: boolean;
  /** The last landing came down in water (a splash instead of a thud). */
  landWet: boolean;
  /** The body's speed down after the last step, meters per second (negative while it rises). */
  fallSpeed: number;
  /** The body stood on ground after the last step. */
  grounded: boolean;
  /** The speed down at the last touchdown, meters per second. */
  landSpeed: number;
  /** How many touchdowns after at least one step in the air there were (never goes back). */
  landings: number;
  /** The wind-up of the jump under way or of the last one, seconds. */
  windup: number;
}

export const playerJump: PlayerJump = {
  phase: 'ground',
  seconds: 0,
  jumped: false,
  impact: 0,
  kind: 'jump',
  launchWet: false,
  landWet: false,
  fallSpeed: 0,
  grounded: true,
  landSpeed: 0,
  landings: 0,
  windup: WINDUP_SECONDS,
};

/** How hard a touchdown at `speed` meters per second down is, 0 (light) to 1 (hard). */
export function landingImpact(speed: number): number {
  const share = (speed - LIGHT_LANDING_SPEED) / (HARD_LANDING_SPEED - LIGHT_LANDING_SPEED);
  return Math.min(1, Math.max(0, share));
}

/**
 * The share of the top speed while landing, `seconds` after touchdown: a hard landing holds the
 * pace back most at touchdown and lets it go by the end of the landing; a light one barely.
 */
export function landingPace(seconds: number, impact: number): number {
  const left = Math.max(0, 1 - seconds / LAND_SECONDS);
  const dip = (1 - HARD_LANDING_PACE) * (0.15 + 0.85 * impact);
  return 1 - dip * left;
}

/**
 * The ground velocity in the air after `dt` seconds: the feet push nothing, so the body keeps
 * its speed and turns toward the input only by `AIR_ACCELERATION`.
 */
export function airVelocity(current: Place, wanted: Place, dt: number): Place {
  const dx = wanted.x - current.x;
  const dz = wanted.z - current.z;
  const gap = Math.hypot(dx, dz);
  const step = AIR_ACCELERATION * Math.max(0, dt);
  if (gap <= step || gap === 0) return { x: wanted.x, z: wanted.z };
  return { x: current.x + (dx / gap) * step, z: current.z + (dz / gap) * step };
}

/**
 * The jump of one body, stepped at the physics rate. Each step: `press` for a new press of the
 * jump input, `begin` before the move (it says when the body leaves the ground), `settle` after
 * the move with what the character controller found.
 */
export class Jump {
  private phaseNow: JumpPhase = 'ground';
  private seconds = 0;
  /** Seconds since the body last stood on the ground; Infinity after a jump left it. */
  private sinceGround = 0;
  /** Seconds since the last press nobody used yet; Infinity without one. */
  private sincePress = Number.POSITIVE_INFINITY;
  private jumped = false;
  private impact = 0;
  /** The kind of the jump under way or of the last one. */
  private kindNow: JumpKind = 'jump';
  /** The kind of the press waiting in the buffer. */
  private pressKind: JumpKind = 'jump';
  /** The press waiting in the buffer came on the move (`RUN_WINDUP_SPEED`). */
  private pressMoving = false;
  /** The wind-up of the jump under way, or of the last one, seconds. */
  private windupNow = WINDUP_SECONDS;
  /** The last step's length, seconds. */
  private lastStep = 1 / 60;
  /** What the last `settle` found: the speed down, the ground, and the touchdowns so far. */
  private fallSpeedNow = 0;
  private groundedNow = true;
  private landSpeedNow = 0;
  private landingsNow = 0;

  /** The phase now. */
  get phase(): JumpPhase {
    return this.phaseNow;
  }

  /** True while the body is off the ground or about to leave it: the walk's snap must not hold it. */
  get airborne(): boolean {
    return this.phaseNow === 'windup' || this.phaseNow === 'air';
  }

  /** The share of the top speed the walk may have now (`landingPace`). */
  get pace(): number {
    return this.phaseNow === 'land' ? landingPace(this.seconds, this.impact) : 1;
  }

  /** The kind of the jump under way, or of the last one. */
  get kind(): JumpKind {
    return this.kindNow;
  }

  /**
   * A new press of the jump input: a jump, or the hop of a player standing chest deep. `moving`:
   * the body runs (`RUN_WINDUP_SPEED`), so the takeoff comes out of the stride with a shorter
   * wind-up.
   */
  press(kind: JumpKind = 'jump', moving = false): void {
    this.sincePress = 0;
    this.pressKind = kind;
    this.pressMoving = moving;
  }

  /** Forgets everything: the player stood up somewhere, went into the water, or got in a vehicle. */
  reset(): void {
    this.phaseNow = 'ground';
    this.seconds = 0;
    this.sinceGround = 0;
    this.sincePress = Number.POSITIVE_INFINITY;
    this.jumped = false;
    this.impact = 0;
    this.kindNow = 'jump';
    this.pressKind = 'jump';
    this.pressMoving = false;
    this.windupNow = WINDUP_SECONDS;
    this.fallSpeedNow = 0;
    this.groundedNow = true;
    // The touchdown count never goes back: the figure tells a new touchdown by a new count.
    this.write();
  }

  /**
   * Before the move of a step: the upward speed the body leaves the ground with this step, in
   * meters per second, or 0. `allowed` is false where no jump may start (in water, fishing, at
   * a counter): a wind-up under way is called off, and a press is dropped.
   */
  begin(dt: number, allowed: boolean): number {
    const step = Math.max(0, dt);
    if (step > 0) this.lastStep = step;
    this.seconds += step;
    this.sinceGround += step;
    this.sincePress += step;
    if (!allowed) {
      this.sincePress = Number.POSITIVE_INFINITY;
      if (this.phaseNow === 'windup') this.enter('ground');
      this.write();
      return 0;
    }
    if (this.phaseNow === 'windup') {
      if (this.seconds < this.windupNow - 1e-9) {
        this.write();
        return 0;
      }
      return this.launch();
    }
    if (this.phaseNow === 'land' && this.seconds >= LAND_SECONDS) this.enter('ground');
    const wanted = this.sincePress <= BUFFER_SECONDS;
    const footed = this.sinceGround <= COYOTE_SECONDS && this.phaseNow !== 'air';
    const walkedOff = this.phaseNow === 'air' && !this.jumped && this.sinceGround <= COYOTE_SECONDS;
    if (wanted && (footed || walkedOff)) {
      this.sincePress = Number.POSITIVE_INFINITY;
      this.kindNow = this.pressKind;
      // On the ground the legs load first; just past an edge there is no ground to push from
      // for long, so the body goes at once.
      if (this.sinceGround <= step + 1e-9 && this.phaseNow !== 'air') {
        this.enter('windup');
        this.windupNow = this.pressMoving ? RUN_WINDUP_SECONDS : WINDUP_SECONDS;
        // This step is the first of the wind-up.
        this.seconds = step;
        this.write();
        return 0;
      }
      return this.launch();
    }
    this.write();
    return 0;
  }

  /**
   * After the move of a step.
   *
   * @param grounded The character controller stands the body on ground after the move.
   * @param fallSpeed The body's speed down after the move (negative while it rises).
   */
  settle(grounded: boolean, fallSpeed: number): void {
    const rising = fallSpeed < 0;
    this.fallSpeedNow = Number.isFinite(fallSpeed) ? fallSpeed : 0;
    this.groundedNow = grounded && !rising;
    if (grounded && !rising) {
      // Back on the ground after at least one step in the air: a touchdown.
      if (this.sinceGround > this.lastStep * 1.5) {
        this.landingsNow += 1;
        this.landSpeedNow = Math.max(0, this.fallSpeedNow);
      }
      if (this.phaseNow === 'air') {
        this.impact = landingImpact(fallSpeed);
        this.enter('land');
      }
      this.sinceGround = 0;
      this.jumped = false;
    } else if (this.phaseNow === 'ground' || this.phaseNow === 'land') {
      // Off an edge without a jump: a fall once the drop is more than a kerb.
      if (this.sinceGround >= FALL_CLIP_AFTER) {
        this.jumped = false;
        this.kindNow = 'jump';
        this.enter('air');
      }
    }
    this.write();
  }

  private launch(): number {
    this.enter('air');
    this.jumped = true;
    // No second jump before the feet are on the ground again.
    this.sinceGround = Number.POSITIVE_INFINITY;
    this.write();
    return this.kindNow === 'hop' ? HOP_SPEED : JUMP_SPEED;
  }

  private enter(phase: JumpPhase): void {
    this.phaseNow = phase;
    this.seconds = 0;
  }

  private write(): void {
    playerJump.phase = this.phaseNow;
    playerJump.seconds = this.seconds;
    playerJump.jumped = this.jumped;
    playerJump.impact = this.impact;
    playerJump.kind = this.kindNow;
    playerJump.fallSpeed = this.fallSpeedNow;
    playerJump.grounded = this.groundedNow;
    playerJump.landSpeed = this.landSpeedNow;
    playerJump.landings = this.landingsNow;
    playerJump.windup = this.windupNow;
  }
}
