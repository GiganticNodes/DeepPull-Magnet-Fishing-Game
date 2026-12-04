import type { DriveCommand } from './handling.ts';
import type { VehicleSpec } from './vehicle-specs.ts';

/**
 * A vehicle driven into water (presentation only, the player's own driving): shallow water
 * holds it back a little, water over the wheel hubs slows it hard, and water up to the doors
 * drowns the engine, which stays off until the vehicle stands in water shallower than its hubs
 * again (pushed out, or put back on the road). The player can always get out, into the water if
 * there is no dry ground beside it (`exit-placement.ts`). Pure.
 *
 * The depth is the water over the ground under the vehicle: the chassis origin is the model's
 * base, which stands on the ground (`wheelMountHeight` of `vehicle-specs.ts`).
 */

/** The sills of the doors stand this far above the bottom of the body, in meters. */
export const DOOR_SILL_METERS = 0.3;
/** The engine's share at the hubs and just short of the doors. */
const HUB_ENGINE_SHARE = 0.45;
const DOOR_ENGINE_SHARE = 0.15;
/** The water's hold on the vehicle, in meters per second squared: at the hubs and at the doors. */
const HUB_DRAG = 1.5;
const DOOR_DRAG = 3.2;
/** Below the hubs: the share of the engine lost, and the drag, at the depth of the hubs. */
const SHALLOW_ENGINE_LOSS = 0.3;
const SHALLOW_DRAG = 0.6;

/** Water this deep reaches the wheel hubs. */
export function hubDepth(spec: VehicleSpec): number {
  return spec.wheelRadius;
}

/** Water this deep reaches the doors and drowns the engine. */
export function stallDepth(spec: VehicleSpec): number {
  return Math.max(hubDepth(spec) + 0.05, spec.clearance + DOOR_SILL_METERS);
}

/** What the water does to the vehicle this step. */
export interface WaterDrive {
  /** The share of the engine's force that still drives the wheels, 0 to 1. */
  readonly engineShare: number;
  /** The water's hold, in meters per second squared. */
  readonly drag: number;
  /** True while the engine is drowned. */
  readonly stalled: boolean;
}

export const DRY_DRIVE: WaterDrive = { engineShare: 1, drag: 0, stalled: false };

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.min(1, Math.max(0, t));
}

/**
 * The water's effect at `depth` meters (undefined or 0 or less on dry ground), for a vehicle
 * whose engine was `stalled` a step ago.
 */
export function waterDrive(
  spec: VehicleSpec,
  depth: number | undefined,
  stalled: boolean,
): WaterDrive {
  const water = depth !== undefined && Number.isFinite(depth) ? Math.max(0, depth) : 0;
  const hub = hubDepth(spec);
  const doors = stallDepth(spec);
  // A drowned engine stays off until the water is below the hubs again.
  const drowned = water >= doors || (stalled && water >= hub);
  if (drowned) return { engineShare: 0, drag: DOOR_DRAG, stalled: true };
  if (water <= 0) return DRY_DRIVE;
  if (water < hub) {
    const share = water / hub;
    return {
      engineShare: 1 - SHALLOW_ENGINE_LOSS * share,
      drag: SHALLOW_DRAG * share,
      stalled: false,
    };
  }
  const share = (water - hub) / (doors - hub);
  return {
    engineShare: lerp(HUB_ENGINE_SHARE, DOOR_ENGINE_SHARE, share),
    drag: lerp(HUB_DRAG, DOOR_DRAG, share),
    stalled: false,
  };
}

/**
 * The driver's command in the water: the engine's force cut to its share, and the water's hold
 * added to the brakes as an impulse per wheel for one step (as `handling.ts` brakes).
 */
export function inWater(
  command: DriveCommand,
  spec: VehicleSpec,
  drive: WaterDrive,
  step: number,
): DriveCommand {
  if (drive.engineShare >= 1 && drive.drag <= 0) return command;
  const hold = (drive.drag * spec.mass * Math.max(0, step)) / (spec.axles.length * 2);
  return {
    engineForce: command.engineForce * drive.engineShare,
    brake: command.brake + hold,
    steering: command.steering,
  };
}
