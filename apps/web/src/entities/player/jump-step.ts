import type { RapierWorld } from '../../engine/physics/rapier.ts';
import { usePlayerStore } from '../../state/player-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { isBoarding } from '../../systems/driving/boarding.ts';
import { useShoreStore } from '../../systems/fishing/shore-watch.ts';
import { onHeldPress } from '../../systems/input/input.ts';
import { spaceAction, type SpaceAction } from '../../systems/input/space-key.ts';
import { Jump } from '../../systems/player/jump.ts';
import { playerWater } from '../../systems/player/water-state.ts';

/**
 * The jump on foot for the on foot rig (`PlayerRig.tsx`): it hears Space (the throw binding),
 * decides what the press means now (`spaceAction`: fishing and the climb out of the water come
 * first), and steps the jump (`systems/player/jump.ts`) around the walk's move, turning the
 * character controller's snap to the ground off while the body is in the air, so the snap never
 * pulls a rising jump back down. Presentation only.
 */

type Controller = ReturnType<RapierWorld['createCharacterController']>;

/** The snap to the ground of the walk (`PlayerRig`'s controller), in meters. */
const WALK_SNAP_METERS = 0.4;

/** True in water deeper than the shallows, or climbing out of it: no jump there. */
function inDeepWater(): boolean {
  return (
    playerWater.mode === 'wade' ||
    playerWater.mode === 'deep' ||
    playerWater.mode === 'swim' ||
    playerWater.climbSeconds >= 0
  );
}

export class JumpStep {
  readonly jump = new Jump();
  private pressed = false;
  private snapOff = false;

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
   * is kept for `begin`, a climb out of the water goes to `climb`. Fishing and the brakes have
   * their own readers of the same key.
   */
  takePress(canClimb: boolean, climb: () => void): SpaceAction | undefined {
    if (!this.pressed) return undefined;
    this.pressed = false;
    const { focus } = useWorldStore.getState();
    const action = spaceAction({
      driving: false,
      fishing: focus === 'fishing',
      atSpot: useShoreStore.getState().focus?.atSpot === true,
      onFoot: true,
      busy: focus === 'counter' || usePlayerStore.getState().panel !== undefined || isBoarding(),
      inWater: inDeepWater(),
      canClimb,
    });
    if (action === 'jump') this.jump.press();
    if (action === 'climb') climb();
    return action;
  }

  /**
   * Before the walk's move: the upward speed the body leaves the ground with this step, or 0.
   * A jump may start only on foot in the free view, on land or in the shallows.
   */
  begin(controller: Controller, dt: number): number {
    const { focus } = useWorldStore.getState();
    const allowed = focus === 'free' && !inDeepWater() && !isBoarding();
    const launch = this.jump.begin(dt, allowed);
    this.snap(controller);
    return launch;
  }

  /**
   * After the walk's move.
   *
   * @param grounded The body stands on ground after the move.
   * @param fallSpeed The body's speed down before the move took it off (its touchdown speed).
   */
  settle(controller: Controller, grounded: boolean, fallSpeed: number): void {
    this.jump.settle(grounded, fallSpeed);
    this.snap(controller);
  }

  /** Forgets the jump: the player stood up somewhere, swims, or climbs out. */
  reset(): void {
    this.jump.reset();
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
