import type { RapierWorld } from '../../engine/physics/rapier.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { isBoarding } from '../../systems/driving/boarding.ts';
import { onHeldPress } from '../../systems/input/input.ts';
import { spaceAction, type SpaceAction } from '../../systems/input/space-key.ts';
import { Jump, RUN_WINDUP_SPEED, playerJump } from '../../systems/player/jump.ts';
import {
  MODE_HYSTERESIS,
  SHALLOW_FROM,
  nextWaterMode,
  noteSplash,
  playerWater,
} from '../../systems/player/water-state.ts';

import { playerState } from './player-state.ts';

/**
 * The jump on foot for the on foot rig (`PlayerRig.tsx`): it hears Space (the throw binding),
 * decides what the press means now (`spaceAction`: fishing and the climb out of the water come
 * first), and steps the jump (`systems/player/jump.ts`) around the walk's move, turning the
 * character controller's snap to the ground off while the body is in the air, so the snap never
 * pulls a rising jump back down. On land, in the shallows, and wading up to the hips it is the
 * jump; chest deep a low hop off the bed; afloat a swim stroke (bug 137). A push-off or a
 * landing in water throws a splash. Presentation only.
 */

type Controller = ReturnType<RapierWorld['createCharacterController']>;

/** The snap to the ground of the walk (`PlayerRig`'s controller), in meters. */
const WALK_SNAP_METERS = 0.4;

/** True afloat or climbing out of the water: the feet push off nothing there. */
function afloat(): boolean {
  return playerWater.mode === 'swim' || playerWater.climbSeconds >= 0;
}

/** Water at least this deep over the feet (meters) makes a landing a splash: the shallows' start. */
const WET_LANDING = SHALLOW_FROM - MODE_HYSTERESIS;

/** How big a jump's splash is (0 to 1): a push-off by the depth, a landing by the touchdown speed. */
function launchSplash(immersion: number): number {
  return Math.min(0.5, 0.15 + immersion * 0.4);
}
function landingSplash(fallSpeed: number, immersion: number): number {
  return Math.min(1, 0.2 + Math.max(0, fallSpeed) * 0.08 + immersion * 0.3);
}

/** Where the body is: its feet, the origin of the capsule's rigid body. */
interface Feet {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export class JumpStep {
  readonly jump = new Jump();
  private pressed = false;
  private snapOff = false;
  /** `playerWater.splashes` when the body left the ground: a splash in flight was the landing's. */
  private airSplashes = -1;

  /** Hears Space from any device until the returned function is called. */
  listen(): () => void {
    return onHeldPress('throw', () => {
      // At the wheel Space is the brake: a press there never waits to jump after getting out.
      const { mode, area } = useWorldStore.getState();
      if (mode === 'onFoot' && area !== 'road') this.pressed = true;
    });
  }

  /** True while the body is in the air or about to leave the ground. */
  get airborne(): boolean {
    return this.jump.airborne;
  }

  /** The share of the top speed the walk may have now (a landing holds it back). */
  get pace(): number {
    return this.jump.pace;
  }

  /**
   * Reads a press of Space since the last step and does what it means (`spaceAction`): a jump
   * or a hop is kept for `begin`, a climb out of the water goes to `climb`, a stroke afloat to
   * `stroke`. Fishing and the brakes have their own readers of the same key.
   */
  takePress(canClimb: boolean, climb: () => void, stroke: () => void): SpaceAction | undefined {
    if (!this.pressed) return undefined;
    this.pressed = false;
    const { focus } = useWorldStore.getState();
    const action = spaceAction({
      driving: false,
      fishing: focus === 'fishing',
      onFoot: true,
      busy: focus === 'counter' || usePlayerStore.getState().panel !== undefined || isBoarding(),
      water: playerWater.mode,
      climbing: playerWater.climbSeconds >= 0,
      canClimb,
    });
    // Out of a run the takeoff comes from the stride: a shorter wind-up.
    if (action === 'jump') this.jump.press('jump', playerState.speed >= RUN_WINDUP_SPEED);
    if (action === 'climb') climb();
    if (action === 'stroke') {
      // Chest deep the feet still reach the bed: a low hop off it. Afloat, a stroke.
      if (playerWater.mode === 'swim') stroke();
      else this.jump.press('hop');
    }
    return action;
  }

  /**
   * Before the walk's move: the upward speed the body leaves the ground with this step, or 0.
   * A jump may start only on foot in the free view, with the feet on land or on the bed.
   *
   * @param feet Where the body is before the move (for the splash of a push-off in water).
   */
  begin(controller: Controller, dt: number, feet: Feet): number {
    const { focus } = useWorldStore.getState();
    const allowed = focus === 'free' && !afloat() && !isBoarding();
    const launch = this.jump.begin(dt, allowed);
    if (launch > 0) {
      const wet = playerWater.mode !== 'dry';
      playerJump.launchWet = wet;
      playerJump.landWet = false;
      if (wet) noteSplash('jump', launchSplash(playerWater.immersion), feet.x, feet.z);
      this.airSplashes = playerWater.splashes;
    }
    this.snap(controller);
    return launch;
  }

  /**
   * After the walk's move.
   *
   * @param grounded The body stands on ground after the move.
   * @param fallSpeed The body's speed down before the move took it off (its touchdown speed).
   * @param feet Where the body is after the move (for the splash of a landing in water).
   */
  settle(controller: Controller, grounded: boolean, fallSpeed: number, feet: Feet): void {
    const before = this.jump.phase;
    this.jump.settle(grounded, fallSpeed);
    if (before === 'air' && this.jump.phase === 'land') this.landing(fallSpeed, feet);
    if (this.jump.phase === 'air' && before !== 'air') this.airSplashes = playerWater.splashes;
    this.snap(controller);
  }

  /**
   * A touchdown: in water over the shallows' start it splashes. A body that went into the water
   * in flight already threw the splash of going in (`swim-step.ts`); one that came down on the
   * bed from above the surface is in the water from this step, so the swim's next step does not
   * count it as going in again.
   */
  private landing(fallSpeed: number, feet: Feet): void {
    const level = playerWater.level;
    const immersion = Number.isFinite(level) ? level - feet.y : 0;
    const wet = immersion >= WET_LANDING;
    playerJump.landWet = wet;
    if (!wet) return;
    const mode =
      playerWater.mode === 'dry' ? nextWaterMode('dry', immersion, undefined) : undefined;
    // Deep enough to swim, the swim takes the body over and throws its own splash.
    if (mode === 'swim') return;
    if (playerWater.splashes === this.airSplashes) {
      noteSplash('jump', landingSplash(fallSpeed, immersion), feet.x, feet.z);
    }
    if (mode !== undefined) {
      playerWater.mode = mode;
      playerWater.immersion = immersion;
    }
  }

  /** Forgets the jump: the player stood up somewhere, swims, or climbs out. */
  reset(): void {
    this.jump.reset();
    this.airSplashes = -1;
    // The swim turns the snap off and on by itself; the next walk step sets it again.
    this.snapOff = false;
    this.pressed = false;
  }

  private snap(controller: Controller): void {
    const off = this.jump.airborne;
    if (off === this.snapOff) return;
    this.snapOff = off;
    if (off) controller.disableSnapToGround();
    else controller.enableSnapToGround(WALK_SNAP_METERS);
  }
}
