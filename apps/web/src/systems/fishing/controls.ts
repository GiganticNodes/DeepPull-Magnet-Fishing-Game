import type { MoveAxes } from '../input/input.ts';
import { angleGap, clampAim, type Aim, type AimLimits } from './aim.ts';

/**
 * The controls of fishing in the world (PRD 13.7), as a pure step per frame:
 *
 * - The mouse moved over the world, a drag on a touch screen, A and D or the stick sideways turn
 *   the aim left and right; the mouse forward and back, W and S, or the stick forward and back
 *   move the aim nearer or farther. The marker on the water follows the aim.
 * - One press of the throw button (the left mouse button over the world, Space, the right bumper,
 *   or the throw button on a touch screen) throws at once onto the marker: the aim already chose
 *   the cell, so there is nothing to hold. Holding the button does nothing more; the next throw
 *   needs a new press.
 * - Whether the throw may go is the caller's to decide (`throwBlocker`): a blocked throw is not
 *   sent.
 *
 * Presentation only. The aim chooses the cell the `cast` transaction names; nothing the player
 * does with the controls changes what the chain decides.
 */

/** Radians per second the aim turns at full stick or with a key held. */
export const AIM_TURN_RATE = 0.9;
/** Share of the throw range per second the aim moves at full stick or with a key held. */
export const AIM_REACH_RATE = 0.45;
/** Radians per pixel the mouse or a finger turns the aim. */
export const AIM_POINTER_TURN = 0.0028;
/** Share of the throw range per pixel the mouse or a finger moves the aim. */
export const AIM_POINTER_REACH = 0.0022;

/** What the controls hold between frames. */
export interface ControlState {
  /** Where the marker is: where a throw lands. */
  readonly aim: Aim;
  /** True while the throw button was down last frame: a throw needs it to go down anew. */
  readonly held: boolean;
}

/** What the player did this frame. */
export interface ControlInput {
  /** The movement axes: x turns the aim (right positive), y moves it (farther positive). */
  readonly axes: MoveAxes;
  /** Pixels the mouse or a finger moved over the world since the last frame. */
  readonly pointerDx: number;
  readonly pointerDy: number;
  /** True while the throw button is down. */
  readonly throwHeld: boolean;
  /** Seconds since the last frame. */
  readonly dt: number;
}

/** What a step of the controls produced. */
export interface ControlStep {
  readonly state: ControlState;
  /** The aim of a throw pressed this frame. */
  readonly thrown: Aim | undefined;
}

/** The starting state of the controls, with the aim at rest. */
export function restingControls(aim: Aim): ControlState {
  return { aim, held: false };
}

/** True when the throw button went down this frame. */
export function throwPressed(state: ControlState, input: ControlInput): boolean {
  return input.throwHeld && !state.held;
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * One frame of the controls. The aim turns and moves by the axes and the pointer, held inside
 * the site's range; a press throws onto the marker.
 *
 * @param canAim False while the magnet is away (a cast runs) or there is no magnet: the aim stays
 *   put and a press does not throw. The button is still followed, so a press that began then (a
 *   tug of the pull rhythm) never turns into a throw when the magnet is back.
 */
export function stepControls(
  state: ControlState,
  input: ControlInput,
  limits: AimLimits,
  canAim: boolean,
): ControlStep {
  const held = input.throwHeld;
  if (!canAim) return { state: { aim: state.aim, held }, thrown: undefined };
  const dt = Math.max(0, Math.min(0.25, finite(input.dt)));
  const range = limits.maxDistance - limits.minDistance;
  // Right turns the heading down (`forwardOf`: a larger heading is to the left).
  const turn =
    -finite(input.axes.x) * AIM_TURN_RATE * dt - finite(input.pointerDx) * AIM_POINTER_TURN;
  const reach =
    finite(input.axes.y) * AIM_REACH_RATE * range * dt -
    finite(input.pointerDy) * AIM_POINTER_REACH * range;
  // Turned from the middle of the swing, so a big turn stops at the edge instead of wrapping
  // round to the other side.
  const gap = angleGap(limits.middle, state.aim.heading) + turn;
  const aim = clampAim(limits, {
    heading: limits.middle + Math.max(-limits.swing, Math.min(limits.swing, gap)),
    distance: state.aim.distance + reach,
  });
  const thrown = throwPressed(state, input) ? aim : undefined;
  return { state: { aim, held }, thrown };
}
