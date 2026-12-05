import type { MoveAxes } from '../input/input.ts';
import { angleGap, clampAim, type Aim, type AimLimits } from './aim.ts';

/**
 * The controls of fishing in the world (PRD 13.7), as a pure step per frame:
 *
 * - The mouse moved over the world, a drag on a touch screen, A and D or the stick sideways turn
 *   the aim left and right; the mouse forward and back, W and S, or the stick forward and back
 *   move the aim nearer or farther. The marker on the water follows the aim.
 * - Holding the throw button (the left mouse button over the world, Space, the right bumper,
 *   or the throw button on a touch screen) winds up: the power arc fills over
 *   `CHARGE_SECONDS`, and the landing point grows from the shortest throw out to the aim. A full
 *   arc lands on the marker; letting go early throws short. A quick tap throws on the marker.
 * - Letting go throws: the step reports the aim the throw lands on. Whether it may go is the
 *   caller's to decide (`throwBlocker`): a blocked throw is not sent.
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
/** Seconds the power arc takes to fill. */
export const CHARGE_SECONDS = 1.1;
/** A press shorter than this is a tap: the throw lands on the marker. */
export const TAP_SECONDS = 0.18;
/** The share of the arc at which a throw lands on the marker. */
export const FULL_POWER = 0.92;

/** What the controls hold between frames. */
export interface ControlState {
  /** Where the marker is: the aim of a full throw. */
  readonly aim: Aim;
  /** True while the throw button is held. */
  readonly charging: boolean;
  /** Seconds the throw button has been held. */
  readonly heldSeconds: number;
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
  /** The aim of a throw let go this frame. */
  readonly thrown: Aim | undefined;
}

/** The starting state of the controls, with the aim at rest. */
export function restingControls(aim: Aim): ControlState {
  return { aim, charging: false, heldSeconds: 0 };
}

/** The power arc of a held throw, 0 to 1. A tap counts as a full throw. */
export function chargePower(heldSeconds: number): number {
  if (!Number.isFinite(heldSeconds) || heldSeconds <= 0) return 0;
  return Math.min(1, heldSeconds / CHARGE_SECONDS);
}

/**
 * Where a throw lands with the power of the arc: on the marker from `FULL_POWER` on, short of it
 * before, down to the shortest throw.
 */
export function poweredAim(limits: AimLimits, aim: Aim, power: number): Aim {
  const share = Math.min(1, Math.max(0, power) / FULL_POWER);
  const distance = limits.minDistance + (aim.distance - limits.minDistance) * share;
  return clampAim(limits, { heading: aim.heading, distance });
}

/** Where the throw would land if it were let go now: the marker, or short of it while charging. */
export function predictedAim(limits: AimLimits, state: ControlState): Aim {
  if (!state.charging || state.heldSeconds < TAP_SECONDS) return state.aim;
  return poweredAim(limits, state.aim, chargePower(state.heldSeconds));
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * One frame of the controls. The aim turns and moves by the axes and the pointer, held inside
 * the site's range; a press winds up, and a release throws.
 *
 * @param canAim False while the magnet is away (a cast runs): the aim and the arc stay put.
 */
export function stepControls(
  state: ControlState,
  input: ControlInput,
  limits: AimLimits,
  canAim: boolean,
): ControlStep {
  if (!canAim) {
    return { state: { ...state, charging: false, heldSeconds: 0 }, thrown: undefined };
  }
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

  if (input.throwHeld) {
    const heldSeconds = state.charging ? state.heldSeconds + dt : 0;
    return { state: { aim, charging: true, heldSeconds }, thrown: undefined };
  }
  if (state.charging) {
    const thrown = predictedAim(limits, { ...state, aim });
    return { state: { aim, charging: false, heldSeconds: 0 }, thrown };
  }
  return { state: { aim, charging: false, heldSeconds: 0 }, thrown: undefined };
}
