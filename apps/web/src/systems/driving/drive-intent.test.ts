import { describe, expect, it } from 'vitest';

import { loadRapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import type { MoveAxes } from '../input/input.ts';
import {
  BRAKE_BITE,
  BRAKE_RISE_SECONDS,
  ENGAGE_SECONDS,
  SHIFT_HOLD_SECONDS,
  STOP_SPEED,
  brakeDeceleration,
  createDriveIntent,
  intentCommand,
  stepDriveIntent,
  type DriveIntent,
} from './drive-intent.ts';
import { DIRECTION_CHANGE_SPEED, steerToward, throttleOf } from './handling.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  SURFACE_GRIP,
  createDrivetrain,
  drivetrainAt,
  stepDrivetrain,
  toKmh,
  type Drivetrain,
} from './powertrain.ts';
import { applyCommand, setUpWheels, type VehicleController } from './vehicle-controller.ts';
import {
  GRAVITY,
  VEHICLE_SPECS,
  hullMass,
  wheelPlacements,
  type VehicleSpec,
} from './vehicle-specs.ts';

/**
 * Brake, stop, then reverse (`drive-intent.ts`): the pure state machine, then all four vehicles
 * on Rapier's ray cast vehicle controller (ADR 0006) with the same calls as `vehicle-step.ts`.
 */

const STEP = 1 / 60;
const CAR = VEHICLE_SPECS[1];
const BACK = -1;
const ON = 1;

/** Steps the machine `seconds` long at a fixed speed; returns the steps' modes and gears. */
function hold(
  intent: DriveIntent,
  throttle: number,
  speed: number,
  seconds: number,
): DriveIntent[] {
  const trail: DriveIntent[] = [];
  for (let index = 0; index < Math.round(seconds / STEP); index += 1) {
    trail.push({ ...stepDriveIntent(intent, throttle, speed, STEP) });
  }
  return trail;
}

describe('the foot and the gearbox (pure)', () => {
  it('brakes while rolling forward and never engages reverse above the stop speed', () => {
    const intent = createDriveIntent();
    const trail = hold(intent, BACK, 20, 3);
    expect(trail.every((state) => state.gear === 'drive' && state.mode === 'brake')).toBe(true);
    expect(trail.every((state) => state.braking)).toBe(true);
    // The pads bite at once, then the pressure builds to the full pedal.
    expect(trail[0]?.pressure).toBeCloseTo(BRAKE_BITE + STEP / BRAKE_RISE_SECONDS, 6);
    const full = trail.findIndex((state) => state.pressure >= 1);
    expect(full * STEP).toBeGreaterThan(BRAKE_RISE_SECONDS * (1 - BRAKE_BITE) - 2 * STEP);
    expect(full * STEP).toBeLessThan(BRAKE_RISE_SECONDS + STEP);
    // Just over the stop speed still brakes.
    expect(hold(intent, BACK, STOP_SPEED * 1.1, 2).some((state) => state.gear === 'reverse')).toBe(
      false,
    );
  });

  it('holds the stop for a moment, then engages reverse and takes it up gently', () => {
    const intent = createDriveIntent();
    hold(intent, BACK, 10, 1);
    const trail = hold(intent, BACK, 0, 1);
    const shift = trail.findIndex((state) => state.gear === 'reverse');
    expect(shift * STEP).toBeGreaterThanOrEqual(SHIFT_HOLD_SECONDS - STEP);
    expect(shift * STEP).toBeLessThan(SHIFT_HOLD_SECONDS + 2 * STEP);
    // Brake lamps on while held, then off with the reverse gear driving.
    expect(trail.slice(0, shift).every((state) => state.mode === 'brake' && state.braking)).toBe(
      true,
    );
    const engaged = trail[shift];
    expect(engaged?.mode).toBe('drive');
    expect(engaged?.engage).toBeLessThan(0.05);
    const later = trail[shift + Math.round(ENGAGE_SECONDS / STEP)];
    expect(later?.engage).toBeCloseTo(1, 6);
  });

  it('does the same the other way: W while reversing brakes, stops, then drives forward', () => {
    const intent = createDriveIntent();
    hold(intent, BACK, 0, 1);
    expect(intent.gear).toBe('reverse');
    const braking = hold(intent, ON, -6, 2);
    expect(braking.every((state) => state.gear === 'reverse' && state.mode === 'brake')).toBe(true);
    const stopped = hold(intent, ON, 0, 1);
    const shift = stopped.findIndex((state) => state.gear === 'drive');
    expect(shift * STEP).toBeGreaterThanOrEqual(SHIFT_HOLD_SECONDS - STEP);
    expect(stopped.at(-1)?.mode).toBe('drive');
  });

  it('coasts with nothing pressed and keeps its gear', () => {
    const intent = createDriveIntent();
    hold(intent, BACK, 0, 1);
    const trail = hold(intent, 0, -4, 1);
    expect(trail.every((state) => state.mode === 'coast' && state.gear === 'reverse')).toBe(true);
    expect(trail.at(-1)?.pressure).toBe(0);
    expect(trail.at(-1)?.braking).toBe(false);
  });

  it('brakes softer on gravel and grass than on asphalt, and a little softer at speed', () => {
    const on = (ground: keyof typeof SURFACE_GRIP): Drivetrain => ({
      ...createDrivetrain(),
      ...SURFACE_GRIP[ground],
    });
    const asphalt = brakeDeceleration(CAR, 1, 5, on('asphalt'));
    const gravel = brakeDeceleration(CAR, 1, 5, on('gravel'));
    const grass = brakeDeceleration(CAR, 1, 5, on('grass'));
    expect(asphalt).toBeGreaterThan(gravel);
    expect(gravel).toBeGreaterThan(grass);
    expect(asphalt).toBeGreaterThan(CAR.braking * 0.95);
    // The tires' grip fades a little at speed; the drag adds back some.
    const brakesOnly = (speed: number): number =>
      brakeDeceleration(CAR, 1, speed, on('asphalt')) -
      brakeDeceleration(CAR, 0, speed, on('asphalt'));
    expect(brakesOnly(35)).toBeLessThan(brakesOnly(5));
  });

  it('turns the pedals into wheel commands: no engine force while braking or held', () => {
    const intent = createDriveIntent();
    stepDriveIntent(intent, BACK, 15, STEP);
    const command = intentCommand(CAR, intent, { x: 0, y: BACK }, 15, STEP, drivetrainAt(CAR, 15));
    expect(command.engineForce).toBe(0);
    expect(command.brake).toBeGreaterThan(0);
    hold(intent, BACK, 0, 1);
    const reverse = intentCommand(CAR, intent, { x: 0, y: BACK }, 0, STEP, drivetrainAt(CAR, 0));
    expect(reverse.engineForce).toBeLessThan(0);
  });
});

// The rig of `driving-dynamics.test.ts`: hull, mass, damping, and wheels of `DrivenVehicle`.
const ANGULAR_DAMPING = 1.2;
const HULL_INSET = 0.05;
const RUNWAY = 1_500;

interface Rig {
  readonly world: RapierWorld;
  readonly chassis: ReturnType<RapierWorld['createRigidBody']>;
  readonly controller: VehicleController;
  readonly drivetrain: Drivetrain;
  readonly intent: DriveIntent;
  steering: number;
}

async function rigFor(spec: VehicleSpec): Promise<Rig> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  world.createCollider(
    R.ColliderDesc.cuboid(RUNWAY, 0.5, RUNWAY).setTranslation(0, -0.5, RUNWAY - 50),
  );
  const mass = hullMass(spec);
  const hullCenter = spec.clearance + spec.hullHeight / 2;
  const chassis = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.02, 0)
      .setAngularDamping(ANGULAR_DAMPING)
      .setLinearDamping(CHASSIS_LINEAR_DAMPING)
      .setCanSleep(false),
  );
  world.createCollider(
    R.ColliderDesc.cuboid(
      spec.width / 2 - HULL_INSET,
      spec.hullHeight / 2,
      spec.length / 2 - HULL_INSET,
    )
      .setTranslation(0, hullCenter, 0)
      .setFriction(0.4)
      .setMassProperties(
        mass.mass,
        { x: 0, y: mass.centerOfMassHeight - hullCenter, z: mass.centerOfMassZ },
        { x: mass.inertia[0], y: mass.inertia[1], z: mass.inertia[2] },
        { x: 0, y: 0, z: 0, w: 1 },
      ),
    chassis,
  );
  const controller = world.createVehicleController(chassis);
  setUpWheels(controller, spec);
  return {
    world,
    chassis,
    controller,
    drivetrain: createDrivetrain(),
    intent: createDriveIntent(),
    steering: 0,
  };
}

interface Sample {
  readonly time: number;
  /** Forward speed, m/s. */
  readonly speed: number;
  readonly z: number;
  /** The x of the chassis rotation: positive while the nose dips. */
  readonly pitch: number;
  readonly gear: DriveIntent['gear'];
  readonly braking: boolean;
}

/** Drives the rig with the calls of `vehicle-step.ts` on asphalt; one sample per step. */
function run(
  rig: Rig,
  spec: VehicleSpec,
  seconds: number,
  input: (time: number, speed: number) => MoveAxes,
): Sample[] {
  const { world, chassis, controller, drivetrain, intent } = rig;
  const wheels = wheelPlacements(spec);
  const samples: Sample[] = [];
  for (let index = 0; index < Math.round(seconds / STEP); index += 1) {
    const time = index * STEP;
    const speed = controller.currentVehicleSpeed();
    const axes = input(time, speed);
    const throttle = throttleOf(axes);
    stepDrivetrain(
      drivetrain,
      spec,
      speed,
      throttle,
      SURFACE_GRIP.asphalt,
      DIRECTION_CHANGE_SPEED,
      STEP,
    );
    stepDriveIntent(intent, throttle, speed, STEP);
    drivetrain.reverse = intent.gear === 'reverse';
    const command = intentCommand(spec, intent, axes, speed, STEP, drivetrain);
    rig.steering = steerToward(rig.steering, command.steering, spec.steerRate, STEP);
    applyCommand(controller, wheels, command, rig.steering);
    controller.updateVehicle(STEP);
    world.step();
    samples.push({
      time,
      speed,
      z: chassis.translation().z,
      pitch: chassis.rotation().x,
      gear: intent.gear,
      braking: intent.braking,
    });
  }
  return samples;
}

/** How fast the body may rock back on its springs as it comes to a stop, m/s. */
const ROCK_BACK = 0.15;
const FORWARD: MoveAxes = { x: 0, y: ON };
const REVERSE: MoveAxes = { x: 0, y: BACK };
const CLASSES = [1, 2, 3, 4] as const;

describe('brake, stop, then reverse on Rapier', () => {
  it.each(CLASSES)(
    'class %i brakes from speed in a plausible distance before it reverses',
    async (kind) => {
      const spec = VEHICLE_SPECS[kind];
      const rig = await rigFor(spec);
      // 100 km/h, or near the top speed of the slower trucks.
      const from = Math.min(100 / 3.6, spec.topSpeed * 0.93);
      // Up to the speed, a second at a time, so the runway never runs out.
      for (
        let second = 0;
        second < 90 && rig.controller.currentVehicleSpeed() < from;
        second += 1
      ) {
        run(rig, spec, 1, () => FORWARD);
      }
      const start = rig.controller.currentVehicleSpeed();
      expect(start).toBeGreaterThan(from * 0.97);

      const trace = run(rig, spec, 12, () => REVERSE);
      const stop = trace.findIndex((sample) => sample.speed < STOP_SPEED);
      expect(stop).toBeGreaterThan(0);
      const seconds = stop * STEP;
      const meters = (trace[stop]?.z ?? 0) - (trace[0]?.z ?? 0);
      // Between the full brake from the first instant and a brake 20 % weaker with the build up.
      const ideal = (start * start) / (2 * spec.braking);
      expect(meters).toBeGreaterThan(ideal * 0.9);
      expect(meters).toBeLessThan(ideal / 0.8 + start * BRAKE_RISE_SECONDS);
      expect(seconds).toBeGreaterThan(start / (spec.braking * 1.1));
      expect(seconds).toBeLessThan(start / (spec.braking * 0.8) + BRAKE_RISE_SECONDS);

      // No reverse gear, no backward roll, and the brake lamps lit until the stop has held.
      const shift = trace.findIndex((sample) => sample.gear === 'reverse');
      expect((shift - stop) * STEP).toBeGreaterThanOrEqual(SHIFT_HOLD_SECONDS - 2 * STEP);
      // (The springs rock the body back a few centimeters per second as it stops, no more.)
      expect(trace.slice(0, shift).every((sample) => sample.speed > -ROCK_BACK)).toBe(true);
      expect(trace.slice(0, shift).every((sample) => sample.braking)).toBe(true);
      // The nose dips under the brakes.
      const dive = Math.max(...trace.slice(0, stop).map((sample) => sample.pitch));
      expect(dive).toBeGreaterThan(0.001);

      // No step changes the speed by more than the brakes or the reverse pull can.
      const most = Math.max(spec.braking * 1.25, GRAVITY) * STEP;
      for (let index = 1; index < trace.length; index += 1) {
        const change = Math.abs((trace[index]?.speed ?? 0) - (trace[index - 1]?.speed ?? 0));
        expect(change).toBeLessThan(most);
      }
      // Then it backs up, to a modest reverse top speed and no faster.
      const backward = Math.min(...trace.map((sample) => sample.speed));
      expect(backward).toBeLessThan(-spec.reverseSpeed * 0.8);
      expect(backward).toBeGreaterThan(-spec.reverseSpeed * 1.05);
      rig.world.free();
    },
    60_000,
  );

  it('W while reversing brakes the car, stops, then drives forward', async () => {
    const spec = CAR;
    const rig = await rigFor(spec);
    run(rig, spec, 8, () => REVERSE);
    const start = rig.controller.currentVehicleSpeed();
    expect(start).toBeLessThan(-spec.reverseSpeed * 0.8);
    const trace = run(rig, spec, 4, () => FORWARD);
    const stop = trace.findIndex((sample) => sample.speed > -STOP_SPEED);
    const shift = trace.findIndex((sample) => sample.gear === 'drive');
    expect(stop).toBeGreaterThan(0);
    expect((shift - stop) * STEP).toBeGreaterThanOrEqual(SHIFT_HOLD_SECONDS - 2 * STEP);
    expect(trace.slice(0, shift).every((sample) => sample.speed < ROCK_BACK)).toBe(true);
    expect(trace.at(-1)?.speed ?? 0).toBeGreaterThan(5);
    rig.world.free();
  }, 60_000);

  it('coasts with nothing pressed instead of stopping at once', async () => {
    const spec = CAR;
    const rig = await rigFor(spec);
    run(rig, spec, 30, (_, speed) => (toKmh(speed) < 60 ? FORWARD : { x: 0, y: 0 }));
    const start = rig.controller.currentVehicleSpeed();
    const trace = run(rig, spec, 2, () => ({ x: 0, y: 0 }));
    const end = trace.at(-1)?.speed ?? 0;
    // Engine braking, tires, and air: well under a brake's deceleration.
    expect(start - end).toBeGreaterThan(0.3);
    expect(start - end).toBeLessThan(2 * 2);
    expect(trace.every((sample) => !sample.braking)).toBe(true);
    rig.world.free();
  }, 60_000);
});
