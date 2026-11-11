import type { MoveAxes } from '../../systems/input/input.ts';

/**
 * The math of the touch joystick: a thumb offset from the center of the pad becomes movement
 * axes. Pure, so it is tested without a touch screen.
 */

/** Share of the radius around the center where a resting thumb moves nothing. */
export const JOYSTICK_DEADZONE = 0.12;

/** Where the knob sits and what the axes are for one thumb position. */
export interface JoystickReading {
  /** Knob offset from the center in pixels, kept inside the pad. */
  readonly knobX: number;
  readonly knobY: number;
  /** Movement axes: up on the screen is forward. */
  readonly axes: MoveAxes;
}

/**
 * Reads a thumb at `(dx, dy)` pixels from the center of a pad of `radius` pixels. Past the edge
 * the knob stays on the rim at full speed; inside the deadzone nothing moves.
 */
export function readJoystick(dx: number, dy: number, radius: number): JoystickReading {
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || radius <= 0 || distance === 0) {
    return { knobX: 0, knobY: 0, axes: { x: 0, y: 0 } };
  }
  const reach = Math.min(distance, radius);
  const knobX = (dx / distance) * reach;
  const knobY = (dy / distance) * reach;
  const share = reach / radius;
  if (share <= JOYSTICK_DEADZONE) return { knobX, knobY, axes: { x: 0, y: 0 } };
  const speed = (share - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
  // Screen y grows downward; forward is up.
  return {
    knobX,
    knobY,
    axes: { x: (dx / distance) * speed, y: (-dy / distance) * speed },
  };
}
