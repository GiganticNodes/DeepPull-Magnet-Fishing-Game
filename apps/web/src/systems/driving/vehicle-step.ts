import { quatFromEuler, type QuatLike } from '../../engine/math/euler.ts';
import type { RapierCollider, RapierRigidBody } from '../../engine/physics/rapier.ts';

import { useWorldStore } from '../../state/world-store.ts';
import { isHeld, readMove, type MoveAxes } from '../input/input.ts';
import { forwardOf, tripLength } from '../world-layout.ts';
import { inWorld } from '../player/position-guard.ts';
import { isBoarding } from './boarding.ts';
import { crashFeedback } from './crash.ts';
import { useDriveStore, type DriveState } from './drive-store.ts';
import {
  createDriveIntent,
  intentCommand,
  resetDriveIntent,
  stepDriveIntent,
  type DriveIntent,
} from './drive-intent.ts';
import {
  DIRECTION_CHANGE_SPEED,
  hasInput,
  steerToward,
  throttleOf,
  withBrakesHeld,
} from './handling.ts';
import {
  createDrivetrain,
  gearFor,
  gearLabel,
  gearTop,
  stepDrivetrain,
  type Drivetrain,
} from './powertrain.ts';
import { slopeOfRotation } from './hill.ts';
import { bumpsAt, groundUnderWheels } from './surface.ts';
import { headwindAt } from './wind.ts';
import {
  groundHeight,
  headingOfRotation,
  nearestRouteMeters,
  onGround,
  parkingPose,
  routePlacement,
  uprightOfRotation,
  type GroundPose,
} from './route.ts';
import { vehicleTelemetry } from './telemetry.ts';
import { noteVehicleStep } from '../audio/vehicle-feed.ts';
import { useLocationStore } from '../../state/location-store.ts';
import { noteSwimHint, useSwimHintStore } from '../../state/swim-hint-store.ts';
import { playerState } from '../../entities/player/player-state.ts';
import { waterSurfaceAt } from '../locations/water-surface.ts';
import { areaAt } from '../world-layout.ts';
import { inWater } from './water-drag.ts';
import {
  createWadeState,
  measureWater,
  noteVehicleWater,
  pushWater,
  resetWade,
  restWade,
  stepWade,
  wadeGrip,
  type WadeState,
} from './wading.ts';
import {
  ON_FOOT_REACH_METERS,
  TIPPED_UPRIGHT,
  createStuckWatch,
  recoveryPose,
  resetStuckWatch,
  roadLanes,
  useRecoveryStore,
  watchStuck,
  type RecoveryReason,
  type RecoveryWorld,
  type StuckWatch,
} from './vehicle-recovery.ts';
import { foliageVehicleDrive } from '../foliage/foliage-slow.ts';
import { takeVehiclePlacement } from './placement-request.ts';
import {
  createGroundMemory,
  fallRecovery,
  forgetGround,
  noteGround,
  restingHeight,
  type GroundMemory,
  type GroundReading,
} from './fall-recovery.ts';
import {
  bodyModeOf,
  drivePhase,
  followerMeters,
  phaseKey,
  placementFor,
  reachesDestination,
  rescuePlacement,
  towedPlacement,
  type BodyMode,
  type DrivePhase,
  type FollowAnchor,
} from './trip-machine.ts';
import {
  applyCommand,
  releaseWheels,
  setGroundSlip,
  tireGripUsed,
  type VehicleController,
} from './vehicle-controller.ts';
import {
  DRIVE_METERS_PER_SECOND,
  TOW_TRUCK,
  wheelPlacements,
  wheelbase,
  type VehicleSpec,
} from './vehicle-specs.ts';

/**
 * One physics step of the vehicle (ADR 0006). It applies what the pure trip machine decides to
 * the Rapier body: placements when the phase changes, the body type of each mode, the road
 * follower, the tow, and the player's driving. It reads the stores with `getState()` and writes
 * them only at a transition (the arrival, "Drive for me" handing back the wheel), never per step.
 */

/** No keys held: the input while the player gets in or out. */
const STILL_INPUT: MoveAxes = { x: 0, y: 0 };

/** What the vehicle remembers between steps. One exists per world; it outlives a remount. */
export interface VehicleMachine {
  phase: DrivePhase | undefined;
  key: string | undefined;
  /** Where the vehicle stood before it went to wait for a departure. */
  saved: GroundPose | undefined;
  /** The last pose, where a vehicle of another class appears. */
  pose: GroundPose | undefined;
  bodyMode: BodyMode | undefined;
  anchor: FollowAnchor | undefined;
  /** The presses of "Back on the road" already handled. */
  rescues: number;
  /** Steps left to hold still after a placement. */
  settle: number;
  /** The angle the front wheels have turned to. */
  steering: number;
  /** How far the wheels have rolled while the body is kinematic, radians. */
  spin: number;
  /** The water at the wheels and body, and the engine in it (`wading.ts`, `water-drag.ts`). */
  wade: WadeState;
  /** Whether the vehicle is stuck, in deep water, or on its side (`vehicle-recovery.ts`). */
  watch: StuckWatch;
  /** The presses of "Recover vehicle" already handled. */
  recoveries: number;
  /** The gear, an upshift under way, and the ground the tires feel (`powertrain.ts`). */
  drivetrain: Drivetrain;
  /** The driver's foot and the gearbox's direction: brake, stop, then reverse (`drive-intent.ts`). */
  intent: DriveIntent;
  /** The last firm ground, where a fall through the world goes back to (`fall-recovery.ts`). */
  ground: GroundMemory;
}

export function createVehicleMachine(rescues: number): VehicleMachine {
  return {
    phase: undefined,
    key: undefined,
    saved: undefined,
    pose: undefined,
    bodyMode: undefined,
    anchor: undefined,
    rescues,
    settle: 0,
    steering: 0,
    spin: 0,
    wade: createWadeState(),
    watch: createStuckWatch(),
    recoveries: useRecoveryStore.getState().requests,
    drivetrain: createDrivetrain(),
    intent: createDriveIntent(),
    ground: createGroundMemory(),
  };
}

type BodyType = Parameters<RapierRigidBody['setBodyType']>[0];
/** The query filter flags the wheel rays of the vehicle controller take. */
export type FilterFlags = Parameters<VehicleController['updateVehicle']>[1];

export interface VehicleStep {
  readonly chassis: RapierRigidBody;
  /** Undefined until the controller exists: the vehicle then cannot be driven. */
  readonly controller: VehicleController | undefined;
  readonly bodyTypes: { readonly dynamic: BodyType; readonly kinematic: BodyType };
  /** What the wheel rays ignore: the vehicle itself and sensors. */
  readonly filterFlags: FilterFlags;
  /**
   * The colliders the wheel rays may meet: never a disabled body (`liveColliders`), such as the
   * player's walking capsule waiting at the driver's door while it drives.
   */
  readonly wheelFilter: (collider: RapierCollider) => boolean;
  readonly spec: VehicleSpec;
  readonly machine: VehicleMachine;
  /** Length of this physics step, seconds. */
  readonly step: number;
  /** A steady clock in seconds, for "Drive for me". */
  readonly now: number;
  /** The chain time now, with sub second precision. */
  readonly chainNow: number;
}

/**
 * After a placement the vehicle holds still this many steps before the player may drive it:
 * the ground under a new place may stream in a frame late.
 */
const SETTLE_STEPS = 20;
/** A vehicle this far below the ground fell through it and goes back on the road. */
const FALL_METERS = 6;

// Scratch values of the physics step: one vehicle exists, and nothing here allocates.
const ROTATION: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const TARGET = { x: 0, y: 0, z: 0 };
const STILL = { x: 0, y: 0, z: 0 };
const VELOCITY = { x: 0, y: 0, z: 0 };

function rotationOf(pose: GroundPose): QuatLike {
  return quatFromEuler(ROTATION, -pose.pitch, pose.heading, 0, 'YXZ');
}

/** Puts the vehicle somewhere at once, at rest. */
function teleport(context: VehicleStep, pose: GroundPose): void {
  const { chassis, machine } = context;
  TARGET.x = pose.x;
  TARGET.y = pose.y;
  TARGET.z = pose.z;
  const rotation = rotationOf(pose);
  chassis.setTranslation(TARGET, true);
  chassis.setRotation(rotation, true);
  chassis.setLinvel(STILL, true);
  chassis.setAngvel(STILL, true);
  if (chassis.isKinematic()) {
    chassis.setNextKinematicTranslation(TARGET);
    chassis.setNextKinematicRotation(rotation);
  }
  machine.pose = pose;
  machine.settle = SETTLE_STEPS;
  machine.steering = 0;
  machine.anchor = undefined;
  forgetGround(machine.ground);
  // A vehicle put somewhere stands on dry ground with its engine running.
  resetWade(machine.wade);
  resetStuckWatch(machine.watch);
}

/** Moves a kinematic vehicle to a pose by the end of this step. */
function glide(context: VehicleStep, pose: GroundPose): void {
  TARGET.x = pose.x;
  TARGET.y = pose.y;
  TARGET.z = pose.z;
  context.chassis.setNextKinematicTranslation(TARGET);
  context.chassis.setNextKinematicRotation(rotationOf(pose));
  context.machine.pose = pose;
}

/** Where the vehicle stands, level, at the height of the ground it really stands on. */
function levelPose(chassis: RapierRigidBody): GroundPose {
  const position = chassis.translation();
  const pose = onGround({
    x: position.x,
    z: position.z,
    heading: headingOfRotation(chassis.rotation()),
  });
  return { ...pose, y: restingHeight(position.y, pose.y) };
}

function switchBody(context: VehicleStep, from: BodyMode | undefined, to: BodyMode): void {
  const { chassis, bodyTypes, controller, spec, machine } = context;
  if (to === 'drive') {
    chassis.setBodyType(bodyTypes.dynamic, true);
    // A driver taking the wheel starts in the forward gear with the foot off the brake.
    resetDriveIntent(machine.intent);
    // The gearbox feels the hill it stands on at once, not the last one it climbed.
    machine.drivetrain.slope = slopeOfRotation(chassis.rotation());
    // Taking the wheel from "Drive for me" keeps the vehicle rolling.
    const speed = from === 'follow' ? DRIVE_METERS_PER_SECOND : 0;
    const forward = forwardOf(headingOfRotation(chassis.rotation()));
    VELOCITY.x = forward.x * speed;
    VELOCITY.z = forward.z * speed;
    chassis.setLinvel(VELOCITY, true);
    chassis.setAngvel(STILL, true);
    return;
  }
  chassis.setBodyType(bodyTypes.kinematic, true);
  if (controller !== undefined) releaseWheels(controller, wheelPlacements(spec).length);
  machine.steering = 0;
  machine.anchor = undefined;
  // A vehicle that stops after a drive or a tow stands level where it is.
  if (to === 'hold' && (from === 'drive' || from === 'tow')) teleport(context, levelPose(chassis));
}

/** "Drive for me": along the road at the normal pace, until the player takes the wheel. */
function follow(context: VehicleStep, phase: DrivePhase, drive: DriveState): number {
  if (phase.kind !== 'driving') return 0;
  if (hasInput(readMove())) {
    drive.setAutoDrive(false);
    return DRIVE_METERS_PER_SECOND;
  }
  const { from, to } = phase.trip;
  const { machine } = context;
  machine.anchor ??= {
    meters: nearestRouteMeters(from, to, context.chassis.translation()),
    at: context.now,
  };
  const length = tripLength(from, to);
  const meters = followerMeters(machine.anchor, context.now, length);
  glide(context, routePlacement(from, to, meters, wheelbase(context.spec)));
  return meters < length ? DRIVE_METERS_PER_SECOND : 0;
}

/** The tow: behind the tow truck, at the pace of the chain. */
function tow(context: VehicleStep, phase: DrivePhase): number {
  if (phase.kind !== 'towing') return 0;
  const { trip } = phase;
  glide(context, towedPlacement(trip, context.chainNow, context.spec, TOW_TRUCK));
  const duration = trip.arrivalTime - trip.startedAt;
  if (duration <= 0 || context.chainNow >= trip.arrivalTime) return 0;
  return tripLength(trip.from, trip.to) / duration;
}

/** The water's surface at a point of the loaded world, or undefined where there is none. */
function levelAt(x: number, z: number): number | undefined {
  return waterSurfaceAt(useLocationStore.getState().loaded, x, z)?.level;
}

const DROWNED_HINT = 'The engine drowned in the deep water.';
const STALLED_HINT = 'The engine stalled in the water. Let go of the throttle to restart it.';

/** The hint when the engine stops in the water. */
function stallHint(wade: WadeState): string {
  return wade.engine.drowned ? DROWNED_HINT : STALLED_HINT;
}

/** The player drives: the input core to the wheels, then the controller to the chassis. */
function steer(context: VehicleStep): number {
  const { controller, spec, machine, step } = context;
  if (controller === undefined) return 0;
  const speed = controller.currentVehicleSpeed();
  // While the player gets in or out, the vehicle stands: the keys move nothing.
  const input = isBoarding() ? STILL_INPUT : readMove();
  const throttle = throttleOf(input);
  // The water at the wheels and the body (`wading.ts`): shallow slows it, medium makes it crawl
  // and may stall a hard pushed engine, over the doors the engine drowns and the body floats.
  const at = context.chassis.translation();
  const { wade } = machine;
  const stalls = wade.engine.stalls;
  measureWater(wade, context.chassis, controller, spec, wheelPlacements(spec).length, levelAt);
  const drive = stepWade(wade, spec, throttle, speed, step, Math.random);
  if (wade.engine.stalls !== stalls) noteSwimHint(stallHint(wade));
  // Bushes and reeds hold it back a little more (`foliage-slow.ts`).
  const held = foliageVehicleDrive(drive, at.x, at.y, at.z, spec.width, spec.length);
  // The gearbox, the ground under each wheel (asphalt, paving, gravel, or grass, with its patches
  // and bumps, `surface.ts`), and the breeze on the nose (`wind.ts`). Nothing caps the speed:
  // the pull fades toward the engine's free revs and meets the load.
  const { drivetrain } = machine;
  const rotation = context.chassis.rotation();
  const heading = headingOfRotation(rotation);
  const ground = groundUnderWheels(spec, at.x, at.z, heading);
  const bumps = bumpsAt(at.x, at.z);
  const wind = headwindAt(at.x, at.z, heading, context.now);
  stepDrivetrain(
    drivetrain,
    spec,
    speed,
    throttle,
    ground,
    DIRECTION_CHANGE_SPEED,
    step,
    bumps,
    wind,
    slopeOfRotation(rotation),
  );
  // Right after a crash the tires slide for a moment (`crash.ts`, `tireGripAfterCrash`).
  // A wet bed grips a little less (`water-drag.ts`).
  const grip = drivetrain.slip * crashFeedback.tireGrip * wadeGrip(wade);
  setGroundSlip(controller, spec, wheelPlacements(spec).length, grip);
  // Brake to a stop before the gearbox changes direction (`drive-intent.ts`); the speedometer's
  // `R` follows the gear it engaged.
  stepDriveIntent(machine.intent, throttle, speed, step);
  drivetrain.reverse = machine.intent.gear === 'reverse';
  const pedals = intentCommand(spec, machine.intent, input, speed, step, drivetrain);
  const driven = inWater(pedals, spec, held, step);
  // Space at the wheel holds the brakes on (`space-key.ts`); boarding keeps the vehicle still.
  const handbrake = !isBoarding() && isHeld('throw');
  const command = handbrake ? withBrakesHeld(spec, driven, step) : driven;
  machine.steering = steerToward(machine.steering, command.steering, spec.steerRate, step);
  applyCommand(controller, wheelPlacements(spec), command, machine.steering);
  controller.updateVehicle(step, context.filterFlags, undefined, context.wheelFilter);
  // The water's resistance and lift act on the body, not through the brakes: Rapier ignores a
  // wheel's brake while its engine force is not zero.
  pushWater(wade, context.chassis, spec, step);
  noteVehicleWater(wade);
  readDrive(controller, spec, drivetrain, command.engineForce, speed, step);
  // The engine's load, the brake, and each wheel's spring and grip, for the audio.
  noteVehicleStep(
    controller,
    wheelPlacements(spec).length,
    spec.suspension,
    machine.intent.mode === 'drive' ? throttle : 0,
    machine.intent.pressure,
    step,
    handbrake,
  );
  return speed;
}

/** The drive's readout for the telemetry (the speedometer's revs, the debug probes). */
function readDrive(
  controller: VehicleController,
  spec: VehicleSpec,
  drivetrain: Drivetrain,
  engineForce: number,
  speed: number,
  step: number,
): void {
  const wheels = wheelPlacements(spec).length;
  const end = drivetrain.reverse ? spec.reverseSpeed : gearTop(spec, drivetrain.gear);
  vehicleTelemetry.engineForce = engineForce * wheels;
  vehicleTelemetry.revs = Math.min(1, Math.abs(speed) / Math.max(0.1, end));
  vehicleTelemetry.tireGrip = tireGripUsed(controller, wheels, step);
}

/** What this step tells about the ground under the vehicle, for its fall recovery. */
function groundReading(
  context: VehicleStep,
  position: { readonly x: number; readonly y: number; readonly z: number },
  heading: number,
): GroundReading {
  const { controller, chassis, spec } = context;
  const wheels = wheelPlacements(spec).length;
  let allWheelsDown = controller !== undefined;
  for (let index = 0; allWheelsDown && index < wheels; index += 1) {
    if (controller?.wheelIsInContact(index) !== true) allWheelsDown = false;
  }
  const rotation = chassis.rotation();
  const water = waterSurfaceAt(useLocationStore.getState().loaded, position.x, position.z);
  return {
    x: position.x,
    y: position.y,
    z: position.z,
    heading,
    allWheelsDown,
    slope: slopeOfRotation(rotation),
    upright: uprightOfRotation(rotation),
    inWater: water !== undefined && water.level > position.y,
  };
}

/** The world as "Recover vehicle" reads it (`vehicle-recovery.ts`). */
const RECOVERY_WORLD: RecoveryWorld = {
  areaAt,
  dry: (x, z) => levelAt(x, z) === undefined,
  groundAt: (x, z) => groundHeight(x, z),
  get lanes() {
    return roadLanes();
  },
};

/**
 * True when the player may recover the vehicle in this phase: parked or on a trip the player
 * drives, at the wheel or standing by. Never while it waits to set off, follows the road by
 * itself, or is towed: the chain's trip moves it then.
 */
function recoverable(phase: DrivePhase, mode: BodyMode): boolean {
  return (
    (phase.kind === 'parked' || phase.kind === 'driving') && (mode === 'drive' || mode === 'hold')
  );
}

/**
 * A press of "Recover vehicle": the vehicle stands upright, at rest, on the nearest dry ground
 * near it in the area it is in (`recoveryPose`). Off chain: a placement of the physics only, so
 * the chain's location and the trip never change.
 */
function recover(context: VehicleStep, phase: DrivePhase): void {
  const { machine, chassis, spec } = context;
  const recovery = useRecoveryStore.getState();
  if (recovery.requests === machine.recoveries) return;
  machine.recoveries = recovery.requests;
  if (recovery.offer === undefined || machine.bodyMode === undefined) return;
  if (!recoverable(phase, machine.bodyMode)) return;
  const at = chassis.translation();
  const pose = recoveryPose(
    at,
    headingOfRotation(chassis.rotation()),
    machine.ground.pose,
    RECOVERY_WORLD,
    () => rescuePlacement(phase, at, context.chainNow, spec, TOW_TRUCK),
  );
  if (pose === undefined) {
    noteSwimHint('No dry ground near the vehicle to put it on.');
    return;
  }
  teleport(context, pose);
  recovery.setOffer(undefined);
  // Back on dry ground, a hint about the engine in the water no longer applies.
  const shown = useSwimHintStore.getState().hint;
  if (shown?.text === DROWNED_HINT || shown?.text === STALLED_HINT) {
    useSwimHintStore.getState().clear(shown.shownAt);
  }
}

/** Offers "Recover vehicle" while the vehicle is stuck, in deep water, or on its side. */
function watchRecovery(context: VehicleStep, phase: DrivePhase, mode: BodyMode): void {
  const { machine, chassis, spec } = context;
  let offer: RecoveryReason | undefined;
  if (!recoverable(phase, mode) || machine.settle > 0) {
    resetStuckWatch(machine.watch);
  } else if (mode === 'drive') {
    const at = chassis.translation();
    offer = watchStuck(machine.watch, {
      x: at.x,
      z: at.z,
      throttle: isBoarding() ? 0 : throttleOf(readMove()),
      band: machine.wade.band,
      upright: uprightOfRotation(chassis.rotation()),
      step: context.step,
    });
  } else {
    // Standing by (the player on foot): a vehicle left in deep water or on its side.
    resetStuckWatch(machine.watch);
    const at = chassis.translation();
    restWade(machine.wade, chassis, spec, levelAt);
    const near =
      playerState.onFoot &&
      Math.hypot(playerState.x - at.x, playerState.z - at.z) <= ON_FOOT_REACH_METERS;
    const upright = uprightOfRotation(chassis.rotation());
    if (near && machine.wade.band === 'deep') offer = 'deep';
    else if (near && upright < TIPPED_UPRIGHT) offer = 'tipped';
  }
  useRecoveryStore.getState().setOffer(offer);
}

/** Tells the world where the vehicle is, and whether it reached its destination. */
function report(context: VehicleStep, phase: DrivePhase, speed: number): void {
  const { chassis, machine } = context;
  const position = chassis.translation();
  const rotation = chassis.rotation();
  const heading = headingOfRotation(rotation);
  vehicleTelemetry.present = true;
  vehicleTelemetry.x = position.x;
  vehicleTelemetry.y = position.y;
  vehicleTelemetry.z = position.z;
  vehicleTelemetry.heading = heading;
  vehicleTelemetry.speed = speed;
  vehicleTelemetry.upright = uprightOfRotation(rotation);
  vehicleTelemetry.topSpeed = context.spec.topSpeed;
  // At the wheel the gearbox's own gear; rolling on its own, the gear that fits the pace.
  vehicleTelemetry.gear =
    machine.bodyMode === 'drive'
      ? gearLabel(machine.drivetrain)
      : speed > 0.1
        ? String(gearFor(context.spec, speed))
        : '';
  vehicleTelemetry.slope = slopeOfRotation(rotation);
  if (machine.bodyMode !== 'drive') {
    vehicleTelemetry.engineForce = 0;
    vehicleTelemetry.revs = 0;
    vehicleTelemetry.tireGrip = 0;
  }
  if (machine.bodyMode === 'drive') {
    // A body at NaN or off the land is recovered like a fall (bug 149); the last pose it held
    // stands in for where it is, so the last resort is still found near it.
    const lost = !inWorld(position);
    const near = lost ? (machine.pose ?? { x: 0, z: 0 }) : position;
    if (!lost) machine.pose = onGround({ x: position.x, z: position.z, heading });
    if (lost || position.y < groundHeight(position.x, position.z) - FALL_METERS) {
      // Back onto the last firm ground near the fall; the parking place or the route only as
      // the last resort (bug 109: a fall used to send the vehicle back to where it was parked).
      const back = fallRecovery(machine.ground, context.now, () =>
        rescuePlacement(phase, near, context.chainNow, context.spec, TOW_TRUCK),
      );
      teleport(context, back);
    } else {
      noteGround(machine.ground, groundReading(context, position, heading), context.now);
    }
  }
  if (reachesDestination(phase, position)) useWorldStore.getState().reachDestination();
}

/** One physics step of the vehicle. */
export function stepVehicle(context: VehicleStep): void {
  const { chassis, machine, spec } = context;
  const world = useWorldStore.getState();
  const drive = useDriveStore.getState();
  const phase = drivePhase(world.area, world.trip, drive.departure);
  const key = phaseKey(phase);

  if (key !== machine.key) {
    if (phase.kind === 'waiting' && machine.phase?.kind !== 'waiting') {
      machine.saved = levelPose(chassis);
    }
    // An arrival the player drove into by hand keeps the vehicle where it is (bug 140).
    const handDriven = world.mode === 'driving' && machine.bodyMode === 'drive';
    const placement = placementFor(
      machine.phase,
      phase,
      context.chainNow,
      spec,
      TOW_TRUCK,
      handDriven,
    );
    if (placement.kind === 'place') teleport(context, placement.pose);
    if (placement.kind === 'restore' && phase.kind === 'parked') {
      teleport(context, machine.saved ?? onGround(parkingPose(phase.location)));
    }
    machine.key = key;
  }
  machine.phase = phase;

  if (drive.rescues !== machine.rescues) {
    machine.rescues = drive.rescues;
    teleport(
      context,
      rescuePlacement(phase, chassis.translation(), context.chainNow, spec, TOW_TRUCK),
    );
  }
  // "Recover vehicle", pressed while it was offered (`vehicle-recovery.ts`).
  recover(context, phase);
  // A placement asked for by hand (`placement-request.ts`) moves a parked vehicle only.
  const asked = takeVehiclePlacement();
  if (asked !== undefined && phase.kind === 'parked') teleport(context, asked);

  const wanted = bodyModeOf(phase, world.mode, drive.autoDrive);
  const mode: BodyMode = wanted === 'drive' && machine.settle > 0 ? 'hold' : wanted;
  if (machine.settle > 0) machine.settle -= 1;
  if (mode !== machine.bodyMode) {
    switchBody(context, machine.bodyMode, mode);
    machine.bodyMode = mode;
    // An arrival keeps a driver at the wheel (`syncWorld`); "Drive for me" and a tow do not.
    world.setHandDriving(mode === 'drive');
  }

  let speed = 0;
  if (mode === 'follow') speed = follow(context, phase, drive);
  else if (mode === 'tow') speed = tow(context, phase);
  else if (mode === 'drive') speed = steer(context);
  watchRecovery(context, phase, mode);
  report(context, phase, speed);
}
