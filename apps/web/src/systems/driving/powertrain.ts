import { GRAVITY, type VehicleSpec } from './vehicle-specs.ts';

/**
 * How hard the engine pulls and what holds the vehicle back (presentation physics, pure). The
 * pull is that of a real drivetrain: the launch is held by the tires (`acceleration`), then the
 * engine's power runs out and the pull falls with speed (power over speed); within each gear it
 * rises and fades with the engine's torque curve, and an upshift cuts it for a moment, so the
 * vehicle surges in steps that grow longer toward the top. The engine's governor stops the pull
 * at the top speed, lower off the asphalt. Air drag grows with the square of the speed and the
 * tires roll harder on grass and gravel. Hills need nothing here: gravity acts on the chassis in
 * the physics world, so a climb eats into the pull and a descent adds to it.
 *
 * Nothing here touches the chain: driving is off chain (CLAUDE.md section 9), and the minimum
 * travel time between places is the contract's, whatever the vehicle does on screen.
 */

/** km/h in one m/s. */
export const KMH_PER_METER_SECOND = 3.6;

/** A speed in m/s as km/h. */
export function toKmh(metersPerSecond: number): number {
  return metersPerSecond * KMH_PER_METER_SECOND;
}

/**
 * Linear damping of the chassis body (Rapier, per second): a little loss besides the drag
 * modelled here, small so that a coasting vehicle keeps its momentum.
 */
export const CHASSIS_LINEAR_DAMPING = 0.01;

/** Density of air, kg/m³. */
const AIR_DENSITY = 1.225;

/** What the ground under the vehicle does to it. */
export interface SurfaceGrip {
  /** Share of the top speed the governor allows here. */
  readonly topShare: number;
  /** Rolling resistance coefficient of the tires. */
  readonly rolling: number;
}

export type Surface = 'asphalt' | 'gravel' | 'grass';

export const SURFACE_GRIP: Readonly<Record<Surface, SurfaceGrip>> = {
  asphalt: { topShare: 1, rolling: 0.013 },
  gravel: { topShare: 0.8, rolling: 0.025 },
  grass: { topShare: 0.55, rolling: 0.05 },
};

/** How fast the felt surface follows the ground under the vehicle, per second. */
const SURFACE_RATE = 2.5;
/** Past the governor off the asphalt, the rough ground holds the vehicle back this hard, m/s². */
const ROUGH_GROUND_DECELERATION = 2.5;
/** The rough ground's hold reaches full strength this far past the governor, m/s. */
const ROUGH_GROUND_RAMP = 3;

/** The share of the governed speed over which the governor fades the pull out. */
const GOVERNOR_BAND = 0.015;
/** An upshift happens this close to the end of a gear. */
const UPSHIFT_SHARE = 0.96;
/** A downshift happens once the speed falls below this share of the lower gear's end. */
const DOWNSHIFT_SHARE = 0.62;
/** Share of the pull left while an upshift cuts the power. */
const SHIFT_PULL_SHARE = 0.2;
/** The engine's revs never count lower than this share of a gear: the clutch slips at a launch. */
const LOWEST_REVS = 0.45;
/** Engine braking in the lowest gears is at most this many times that of top gear. */
const LOW_GEAR_BRAKING = 1.6;

/** What the drivetrain remembers between physics steps. */
export interface Drivetrain {
  /** The forward gear, 1 for the lowest. */
  gear: number;
  /** Seconds left of an upshift's power cut. */
  shift: number;
  /** True while the gearbox is in reverse. */
  reverse: boolean;
  /** The ground as the tires feel it, eased toward the surface under the vehicle. */
  topShare: number;
  rolling: number;
}

export function createDrivetrain(): Drivetrain {
  return {
    gear: 1,
    shift: 0,
    reverse: false,
    topShare: SURFACE_GRIP.asphalt.topShare,
    rolling: SURFACE_GRIP.asphalt.rolling,
  };
}

/** A drivetrain in the gear that fits a speed, with no shift under way: for one-off commands. */
export function drivetrainAt(spec: VehicleSpec, speed: number): Drivetrain {
  return { ...createDrivetrain(), gear: gearFor(spec, speed), reverse: speed < 0 };
}

/** The speed where a gear runs out, m/s. */
export function gearTop(spec: VehicleSpec, gear: number): number {
  const share = spec.gears[Math.min(spec.gears.length, Math.max(1, gear)) - 1] ?? 1;
  return share * spec.topSpeed;
}

/** The lowest gear whose range holds a speed (no hysteresis). */
export function gearFor(spec: VehicleSpec, speed: number): number {
  const forward = Math.abs(speed);
  for (let gear = 1; gear < spec.gears.length; gear += 1) {
    if (forward < gearTop(spec, gear) * UPSHIFT_SHARE) return gear;
  }
  return Math.max(1, spec.gears.length);
}

/**
 * The engine's torque over its revs, as a share of its peak: `revs` is the speed over the end of
 * the gear. It peaks a little past the middle and fades toward the limiter, as a real engine's.
 */
export function torqueShape(revs: number): number {
  const r = Math.min(1, Math.max(LOWEST_REVS, revs));
  return 1 - 1.2 * (r - 0.65) * (r - 0.65);
}

/** The governor's share of the pull at a speed: 1 well under `limit`, 0 at it. */
export function governor(speed: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(1, Math.max(0, (limit - Math.abs(speed)) / (limit * GOVERNOR_BAND)));
}

/** The speed the governor holds on a ground, m/s. */
export function governedSpeed(spec: VehicleSpec, topShare: number): number {
  return spec.topSpeed * topShare;
}

/**
 * The engine's forward pull at full throttle, newtons, in a gear: the launch held by the tires,
 * then the power over the speed, shaped by the torque curve and cut by the governor. Without the
 * shift cut (`drivePull` adds it).
 */
export function enginePull(spec: VehicleSpec, speed: number, gear: number, topShare = 1): number {
  const forward = Math.max(0, speed);
  const launch = spec.mass * spec.acceleration;
  const powered = forward > 0 ? spec.power / forward : launch;
  const revs = forward / Math.max(0.1, gearTop(spec, gear));
  return (
    Math.min(launch, powered) * torqueShape(revs) * governor(forward, governedSpeed(spec, topShare))
  );
}

/** The pull of a drivetrain now, newtons: `enginePull` with an upshift's cut. */
export function drivePull(spec: VehicleSpec, speed: number, drivetrain: Drivetrain): number {
  const pull = enginePull(spec, speed, drivetrain.gear, drivetrain.topShare);
  return drivetrain.shift > 0 ? pull * SHIFT_PULL_SHARE : pull;
}

/** Air drag at a speed, newtons, against the motion. */
export function airDrag(spec: VehicleSpec, speed: number): number {
  return 0.5 * AIR_DENSITY * spec.dragArea * speed * speed;
}

/** Rolling resistance of the tires, newtons, against the motion. */
export function rollingResistance(spec: VehicleSpec, rolling: number): number {
  return rolling * spec.mass * GRAVITY;
}

/**
 * What holds the vehicle back besides the chassis damping, newtons, against the motion: air,
 * tires, and, past the governor off the asphalt, the rough ground.
 */
export function resistance(spec: VehicleSpec, speed: number, drivetrain: Drivetrain): number {
  const forward = Math.abs(speed);
  const over = forward - governedSpeed(spec, drivetrain.topShare);
  const rough =
    drivetrain.topShare < 1 && over > 0
      ? spec.mass * ROUGH_GROUND_DECELERATION * Math.min(1, over / ROUGH_GROUND_RAMP)
      : 0;
  return airDrag(spec, forward) + rollingResistance(spec, drivetrain.rolling) + rough;
}

/**
 * The deceleration with nothing pressed, m/s²: engine braking (stronger in a low gear), the
 * tires, and the air. The chassis damping comes on top in the physics world.
 */
export function coastDeceleration(
  spec: VehicleSpec,
  speed: number,
  drivetrain: Drivetrain,
): number {
  const top = gearTop(spec, spec.gears.length);
  const inGear = gearTop(spec, drivetrain.gear);
  const lowGear = Math.min(LOW_GEAR_BRAKING, Math.sqrt(top / Math.max(0.1, inGear)));
  return spec.engineBraking * lowGear + resistance(spec, speed, drivetrain) / spec.mass;
}

/**
 * One step of the drivetrain: the ground the tires feel eases toward `ground`, the automatic
 * gearbox picks its gear for the speed (an upshift under throttle cuts the power for a moment,
 * a downshift does not), and reverse engages the way the lamps read it (`nextGear` of
 * `vehicle-lights.ts`).
 *
 * @param throttle Forward positive, past the dead zone or 0.
 * @param directionChange Below this speed back reverses and forward drives on.
 */
export function stepDrivetrain(
  drivetrain: Drivetrain,
  spec: VehicleSpec,
  speed: number,
  throttle: number,
  ground: SurfaceGrip,
  directionChange: number,
  step: number,
): void {
  const ease = 1 - Math.exp(-SURFACE_RATE * Math.max(0, step));
  drivetrain.topShare += (ground.topShare - drivetrain.topShare) * ease;
  drivetrain.rolling += (ground.rolling - drivetrain.rolling) * ease;
  // A remainder of a rounding error is no cut.
  drivetrain.shift = drivetrain.shift - step > 1e-6 ? drivetrain.shift - step : 0;

  if (throttle < 0 && speed <= directionChange) drivetrain.reverse = true;
  else if (throttle > 0 && speed >= -directionChange) drivetrain.reverse = false;

  const forward = Math.max(0, speed);
  const gears = Math.max(1, spec.gears.length);
  if (drivetrain.gear < gears && forward >= gearTop(spec, drivetrain.gear) * UPSHIFT_SHARE) {
    drivetrain.gear += 1;
    if (throttle > 0) drivetrain.shift = spec.shiftSeconds;
  } else if (
    drivetrain.gear > 1 &&
    forward < gearTop(spec, drivetrain.gear - 1) * DOWNSHIFT_SHARE
  ) {
    drivetrain.gear -= 1;
    drivetrain.shift = 0;
  }
}

/** The gear to show: `R` in reverse, else the forward gear. */
export function gearLabel(drivetrain: Pick<Drivetrain, 'gear' | 'reverse'>): string {
  return drivetrain.reverse ? 'R' : String(drivetrain.gear);
}

/**
 * The most steering a driver may ask for at a speed, radians: the full lock at walking pace,
 * then the angle whose bend asks the tires for `cornerGrip` (a bend of radius `v² / grip`, so
 * `tan(angle) = wheelbase * grip / v²`). Well under the tipping point, so a full turn at the top
 * speed draws a wide arc instead of rolling the vehicle over.
 */
export function steerLimit(spec: VehicleSpec, wheelbase: number, speed: number): number {
  const squared = speed * speed;
  if (squared < 1e-6) return spec.maxSteer;
  return Math.min(spec.maxSteer, Math.atan((wheelbase * spec.cornerGrip) / squared));
}
