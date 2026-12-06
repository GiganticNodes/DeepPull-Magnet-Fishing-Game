import { GRAVITY, type VehicleSpec } from './vehicle-specs.ts';

/**
 * How hard the engine pulls and what holds the vehicle back (presentation physics, pure). The
 * pull is that of a real drivetrain: the launch is held by the tires (`acceleration`), then the
 * engine's power runs out and the pull falls with speed (power over speed); within each gear it
 * rises and fades with the engine's torque curve, and an upshift cuts it for a moment, so the
 * vehicle surges in steps that grow longer toward the top. Nothing caps the speed anywhere: near
 * the top the engine nears its free revs in top gear (`revFade`), where its net torque runs out,
 * so its pull falls smoothly and meets the load (air drag, which grows with the square of the
 * air speed, the tires, and the chassis damping). The top gear is set so that on level asphalt at
 * full throttle in still air that balance is the spec's top speed (`freeSpeed`); a hill, a
 * headwind or a tailwind (`wind.ts`), or less throttle moves it. Off the asphalt the tires roll
 * harder and hold less, and the bumps and soft ground soak up a share of the motion that grows
 * with the square of the speed (`roughLoss`), so the vehicle settles lower. That pace differs
 * with the throttle, the vehicle, its wheels, the patch of ground, and the hill. Gravity acts on
 * the chassis in the physics world, so a climb eats into the pull and a descent adds to it; it is
 * never counted here a second time. The drivetrain reads the slope only for the low gears'
 * reserve (`HILL_RESERVE`): on a climb the launch pull grows, so a hill slows the vehicle where
 * its power meets the climb instead of holding it to a crawl.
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
  /** Rolling resistance coefficient of the tires. */
  readonly rolling: number;
  /**
   * The bumps, ruts, and soft ground, 1/m: the vehicle loses `roughness * speed²` m/s² to them
   * on the starter car's wheels, less on larger ones (`roughShare`). None on asphalt.
   */
  readonly roughness: number;
  /** How hard the tires can push on this ground before they spin, as a share of the weight. */
  readonly traction: number;
  /** Share of the tires' road grip left for bends (Rapier's friction slip of each wheel). */
  readonly slip: number;
}

export type Surface = 'asphalt' | 'paving' | 'gravel' | 'grass';

/**
 * The surfaces of the region. With these a vehicle at full throttle on level ground settles
 * near 60 to 70 percent of its top speed on grass and 75 to 85 percent on gravel, each at its
 * own pace (see `powertrain.test.ts`), and moves around it with the ground. Paving (stone sets,
 * concrete slabs, bridge planks) rolls a little harder than asphalt, with a faint rumble.
 */
export const SURFACE_GRIP: Readonly<Record<Surface, SurfaceGrip>> = {
  asphalt: { rolling: 0.013, roughness: 0, traction: 0.9, slip: 1 },
  paving: { rolling: 0.016, roughness: 0.0005, traction: 0.85, slip: 0.95 },
  gravel: { rolling: 0.03, roughness: 0.0026, traction: 0.6, slip: 0.85 },
  grass: { rolling: 0.06, roughness: 0.0058, traction: 0.4, slip: 0.75 },
};

/**
 * The wheel radius the surfaces' `roughness` is given for (the starter car's): a larger wheel
 * rolls over the same bumps with less loss.
 */
const ROUGH_WHEEL_RADIUS = 0.312;

/** How fast the felt surface follows the ground under the vehicle, per second. */
const SURFACE_RATE = 2.5;
/** How fast the felt slope follows the vehicle's pitch, per second: over the bumps, not each one. */
const SLOPE_RATE = 4;

/**
 * Past this share of its free speed, the engine's net pull fades as the square of the way left to
 * the free revs, where it is gone (`revFade`).
 */
export const FREE_REV_KNEE = 0.66;
/** An upshift happens this close to the end of a gear. */
const UPSHIFT_SHARE = 0.96;
/** A downshift happens once the speed falls below this share of the lower gear's end. */
const DOWNSHIFT_SHARE = 0.62;
/**
 * Grade logic: on a climb an upshift waits until the speed left after its power cut stays at
 * least this share of the lower gear's end, well clear of the downshift point, so a heavy
 * vehicle never hunts between two gears on a hill.
 */
const UPSHIFT_KEEP_SHARE = 0.75;
/** However steep the climb, the gearbox shifts up once the engine revs this far past a gear's end. */
const UPSHIFT_LIMIT_SHARE = 1.25;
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
  rolling: number;
  roughness: number;
  traction: number;
  slip: number;
  /**
   * The bumps under the wheels this step, a factor on `roughness` around 1: not eased, so that
   * the needle trembles over rough ground.
   */
  bumps: number;
  /** The wind against the vehicle's nose this step, m/s (`headwindAt`; negative from behind). */
  wind: number;
  /**
   * The climb under the vehicle, eased: the sine of the angle its nose points up (`slopeOfRotation`
   * of `hill.ts`), negative downhill. Only the low gears' reserve reads it (`hillReserve`);
   * gravity itself acts on the chassis in the physics world.
   */
  slope: number;
}

export function createDrivetrain(): Drivetrain {
  const { rolling, roughness, traction, slip } = SURFACE_GRIP.asphalt;
  return {
    gear: 1,
    shift: 0,
    reverse: false,
    rolling,
    roughness,
    traction,
    slip,
    bumps: 1,
    wind: 0,
    slope: 0,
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

/**
 * The share of the engine's pull left as it nears its free revs: 1 up to `FREE_REV_KNEE` of the
 * free speed, then falling as a square to 0 at it. Smooth and never a wall: the speed settles
 * where the pull meets the load, and a hill or the wind moves that point.
 *
 * @param free The speed of the free revs, m/s (`freeSpeed`, `reverseFreeSpeed`).
 */
export function revFade(speed: number, free: number): number {
  if (!(free > 0)) return 0;
  const share = Math.abs(speed) / free;
  if (share <= FREE_REV_KNEE) return 1;
  if (share >= 1) return 0;
  const past = (share - FREE_REV_KNEE) / (1 - FREE_REV_KNEE);
  return 1 - past * past;
}

/**
 * The most the tires push before they spin on a ground, newtons: every wheel drives, so the
 * whole weight presses them on. `traction` is given for the starter car's road tires; on soft
 * ground (less traction than asphalt) a larger wheel bites better, its wider and deeper tread
 * losing only `roughShare` of what the small tire loses there.
 */
export function tractionLimit(spec: VehicleSpec, traction: number): number {
  const road = SURFACE_GRIP.asphalt.traction;
  const held = traction >= road ? traction : road - (road - traction) * roughShare(spec);
  return held * spec.mass * GRAVITY;
}

/**
 * On a climb the low gears' torque bites: the launch pull grows by this share of the weight's
 * pull down the slope. An automatic's torque converter multiplies the engine's torque while the
 * vehicle is held back; on level ground the launch is over in a moment and the pull is the spec's
 * `acceleration`, but uphill the reserve keeps the vehicle climbing in a low gear instead of
 * crawling. The power still runs out with the speed (power over speed), so a hill slows the
 * vehicle where the engine meets the climb, and the tires still cap it (`tractionLimit`).
 */
export const HILL_RESERVE = 0.8;

/**
 * The pull of the launch, newtons, before the power runs out: the spec's launch, plus the hill
 * reserve on a climb, held by the tires on the ground.
 *
 * @param share The launch's share of the forward launch (1, or the short reverse gear's).
 * @param climb The sine of the climb the way the vehicle drives (`Drivetrain.slope` forward, its
 *   negative in reverse); a descent adds nothing.
 */
export function launchPull(spec: VehicleSpec, traction: number, climb = 0, share = 1): number {
  const reserve = HILL_RESERVE * GRAVITY * Math.max(0, climb);
  return Math.min(spec.mass * (spec.acceleration * share + reserve), tractionLimit(spec, traction));
}

/** The engine's pull in a gear before the free revs fade it, newtons (`enginePull`). */
function pullBeforeFade(
  spec: VehicleSpec,
  speed: number,
  gear: number,
  traction: number,
  climb = 0,
): number {
  const forward = Math.max(0, speed);
  const launch = launchPull(spec, traction, climb);
  const powered = forward > 0 ? spec.power / forward : launch;
  const revs = forward / Math.max(0.1, gearTop(spec, gear));
  return Math.min(launch, powered) * torqueShape(revs);
}

/** Reverse has a short gear: this share of the forward launch. */
export const REVERSE_FORCE_SHARE = 0.6;

/** The short reverse gear's pull before the free revs fade it, newtons (`reversePull`). */
function reverseLaunch(spec: VehicleSpec, traction: number, climb = 0): number {
  return launchPull(spec, traction, climb, REVERSE_FORCE_SHARE);
}

/**
 * What holds a vehicle back on level asphalt in still air at a speed, newtons: the air, the tires,
 * and the chassis damping of the physics world. The load the engine meets at its top speed.
 */
export function levelRoadLoad(spec: VehicleSpec, speed: number): number {
  const forward = Math.abs(speed);
  return (
    airDrag(spec, forward) +
    rollingResistance(spec, SURFACE_GRIP.asphalt.rolling) +
    CHASSIS_LINEAR_DAMPING * spec.mass * forward
  );
}

/**
 * The speed where a pull fading by `revFade` meets the load at `speed`: `pull` is the pull at that
 * speed before the fade. A pull too weak to get there never fades.
 */
function freeSpeedFor(speed: number, pull: number, load: number): number {
  if (!(speed > 0) || !(pull > load)) return Infinity;
  const kept = Math.sqrt(1 - load / pull);
  return speed / (FREE_REV_KNEE + (1 - FREE_REV_KNEE) * kept);
}

const freeSpeeds = new WeakMap<VehicleSpec, { forward: number; reverse: number }>();

function freeSpeedsOf(spec: VehicleSpec): { forward: number; reverse: number } {
  let speeds = freeSpeeds.get(spec);
  if (speeds === undefined) {
    const { traction } = SURFACE_GRIP.asphalt;
    const top = spec.topSpeed;
    const back = spec.reverseSpeed;
    speeds = {
      forward: freeSpeedFor(
        top,
        pullBeforeFade(spec, top, spec.gears.length, traction),
        levelRoadLoad(spec, top),
      ),
      reverse: freeSpeedFor(back, reverseLaunch(spec, traction), levelRoadLoad(spec, back)),
    };
    freeSpeeds.set(spec, speeds);
  }
  return speeds;
}

/**
 * The speed of the engine's free revs in top gear, m/s: the top gear is set so that at full
 * throttle on level asphalt in still air the faded pull meets the load (`levelRoadLoad`) at the
 * spec's top speed. The lower gears end before it. Built once per spec.
 */
export function freeSpeed(spec: VehicleSpec): number {
  return freeSpeedsOf(spec).forward;
}

/** The free speed of the reverse gear, m/s: its pull meets the level road at `reverseSpeed`. */
export function reverseFreeSpeed(spec: VehicleSpec): number {
  return freeSpeedsOf(spec).reverse;
}

/**
 * The engine's forward pull at full throttle, newtons, in a gear: the launch held by the tires
 * (and by the ground's `traction`), with the hill reserve on a climb (`launchPull`), then the
 * power over the speed, shaped by the torque curve and faded toward the free revs of the top
 * gear. Without the shift cut (`drivePull` adds it).
 *
 * @param climb The sine of the climb under the vehicle (`Drivetrain.slope`), 0 on the level.
 */
export function enginePull(
  spec: VehicleSpec,
  speed: number,
  gear: number,
  traction = SURFACE_GRIP.asphalt.traction,
  climb = 0,
): number {
  return (
    pullBeforeFade(spec, speed, gear, traction, climb) *
    revFade(Math.max(0, speed), freeSpeed(spec))
  );
}

/**
 * The reverse gear's pull at full throttle, newtons, backward: the short gear's launch held by
 * the tires on the ground (with the hill reserve when backing up a climb), faded toward its free
 * revs. `speed` is negative while rolling back.
 *
 * @param climb The sine of the climb the way the vehicle backs: the negative of its slope.
 */
export function reversePull(spec: VehicleSpec, speed: number, traction: number, climb = 0): number {
  return reverseLaunch(spec, traction, climb) * revFade(Math.min(0, speed), reverseFreeSpeed(spec));
}

/**
 * The pull left while an upshift cuts the power, newtons: `SHIFT_PULL_SHARE` of `pull` on the
 * level. On a climb the automatic's clutches overlap through the shift under load, so the pull
 * never drops below what holds the vehicle on the hill (the weight's pull down the slope, up to
 * the whole pull): a climb costs no extra speed at a shift.
 */
export function shiftCutPull(spec: VehicleSpec, pull: number, climb: number): number {
  const hold = spec.mass * GRAVITY * Math.max(0, climb);
  return Math.max(pull * SHIFT_PULL_SHARE, Math.min(pull, hold));
}

/** The pull of a drivetrain now, newtons: `enginePull` on its slope, with an upshift's cut. */
export function drivePull(spec: VehicleSpec, speed: number, drivetrain: Drivetrain): number {
  const pull = enginePull(spec, speed, drivetrain.gear, drivetrain.traction, drivetrain.slope);
  return drivetrain.shift > 0 ? shiftCutPull(spec, pull, drivetrain.slope) : pull;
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
 * How much of a ground's roughness a vehicle feels: all of it on the starter car's wheels, less
 * on larger wheels, which bridge the ruts and roll over the bumps.
 */
export function roughShare(spec: VehicleSpec): number {
  return ROUGH_WHEEL_RADIUS / Math.max(0.1, spec.wheelRadius);
}

/**
 * What the bumps and the soft ground soak up, newtons, against the motion: the springs and the
 * tires take a share of the motion at every bump, so it grows with the square of the speed.
 * Zero on asphalt; `bumps` is the ground under the wheels now, around 1.
 */
export function roughLoss(spec: VehicleSpec, speed: number, roughness: number, bumps = 1): number {
  return spec.mass * roughness * Math.max(0, bumps) * roughShare(spec) * speed * speed;
}

/**
 * What holds the vehicle back besides the chassis damping, newtons, against the motion: air (at
 * the speed through it: the vehicle's plus the wind against the way it moves), tires, and off the
 * asphalt the rough ground.
 */
export function resistance(spec: VehicleSpec, speed: number, drivetrain: Drivetrain): number {
  const forward = Math.abs(speed);
  const air = Math.max(0, forward + (speed < 0 ? -drivetrain.wind : drivetrain.wind));
  return (
    airDrag(spec, air) +
    rollingResistance(spec, drivetrain.rolling) +
    roughLoss(spec, forward, drivetrain.roughness, drivetrain.bumps)
  );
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
 * One step of the drivetrain: the ground the tires feel eases toward `ground` (the bumps of this
 * step are taken as they are), the automatic gearbox picks its gear for the speed (an upshift
 * under throttle cuts the power for a moment, a downshift does not), and reverse engages the way
 * the lamps read it (`nextGear` of `vehicle-lights.ts`).
 *
 * @param throttle Forward positive, past the dead zone or 0.
 * @param directionChange Below this speed back reverses and forward drives on.
 * @param bumps The bumps under the wheels now, a factor on the roughness around 1 (`bumpsAt`).
 * @param wind The wind against the vehicle's nose now, m/s (`headwindAt`), taken as it is.
 * @param slope The climb along the nose now (`slopeOfRotation`), eased into `drivetrain.slope`.
 */
export function stepDrivetrain(
  drivetrain: Drivetrain,
  spec: VehicleSpec,
  speed: number,
  throttle: number,
  ground: SurfaceGrip,
  directionChange: number,
  step: number,
  bumps = 1,
  wind = 0,
  slope = 0,
): void {
  const ease = 1 - Math.exp(-SURFACE_RATE * Math.max(0, step));
  drivetrain.slope += (slope - drivetrain.slope) * (1 - Math.exp(-SLOPE_RATE * Math.max(0, step)));
  drivetrain.rolling += (ground.rolling - drivetrain.rolling) * ease;
  drivetrain.roughness += (ground.roughness - drivetrain.roughness) * ease;
  drivetrain.traction += (ground.traction - drivetrain.traction) * ease;
  drivetrain.slip += (ground.slip - drivetrain.slip) * ease;
  drivetrain.bumps = bumps;
  drivetrain.wind = wind;
  // A remainder of a rounding error is no cut.
  drivetrain.shift = drivetrain.shift - step > 1e-6 ? drivetrain.shift - step : 0;

  if (throttle < 0 && speed <= directionChange) drivetrain.reverse = true;
  else if (throttle > 0 && speed >= -directionChange) drivetrain.reverse = false;

  const forward = Math.max(0, speed);
  const gears = Math.max(1, spec.gears.length);
  if (
    drivetrain.gear < gears &&
    forward >= gearTop(spec, drivetrain.gear) * UPSHIFT_SHARE &&
    upshiftKeepsPace(spec, drivetrain, forward, throttle)
  ) {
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

/**
 * Grade logic of the automatic gearbox: whether an upshift now keeps the vehicle in the next
 * gear. The power cut of the shift (`shiftSeconds`, `shiftCutPull`) costs speed to the load and
 * to a climb steeper than the pull can hold; on the level and on most hills that loss is small
 * and the answer is yes at the end of every gear, but a heavy vehicle on a steep hill would fall
 * back under the next gear's downshift point and hunt. Then the gear is held, its revs running past the gear's end, until the speed
 * left after the cut clears `UPSHIFT_KEEP_SHARE` of it, or the revs reach `UPSHIFT_LIMIT_SHARE`.
 */
function upshiftKeepsPace(
  spec: VehicleSpec,
  drivetrain: Drivetrain,
  forward: number,
  throttle: number,
): boolean {
  const end = gearTop(spec, drivetrain.gear);
  if (throttle <= 0 || forward >= end * UPSHIFT_LIMIT_SHARE) return true;
  const next = enginePull(
    spec,
    forward,
    drivetrain.gear + 1,
    drivetrain.traction,
    drivetrain.slope,
  );
  const cutPull = throttle * shiftCutPull(spec, next, drivetrain.slope);
  const slowing =
    GRAVITY * Math.max(0, drivetrain.slope) +
    (resistance(spec, forward, drivetrain) - cutPull) / spec.mass;
  const kept = forward - Math.max(0, slowing) * spec.shiftSeconds;
  return kept >= end * UPSHIFT_KEEP_SHARE;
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
