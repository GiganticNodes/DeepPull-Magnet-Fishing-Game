/**
 * The hill a vehicle stands on, read from its own body (pure). Gravity already acts on the
 * chassis in the physics world, so the climb slows a vehicle by itself; the drivetrain reads the
 * slope only to let the engine's low gears bite on a climb (`hillReserve` of `powertrain.ts`),
 * never to add a second pull of gravity.
 */

/**
 * The climb along the nose of a body with rotation `q`: the sine of the angle its forward axis
 * (+Z) points above the horizon, positive nose up, negative nose down.
 */
export function slopeOfRotation(q: {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}): number {
  // The world Y of the body's +Z axis.
  return 2 * (q.y * q.z - q.w * q.x);
}
