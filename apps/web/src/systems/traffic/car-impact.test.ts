import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  armCrash,
  createCrashState,
  stepCrash,
  type CrashState,
} from '../../entities/vehicles/crash-reaction.ts';
import {
  createWorld,
  loadRapier,
  type Rapier,
  type RapierRigidBody,
  type RapierWorld,
} from '../../engine/physics/rapier.ts';
import { takeVehicleImpacts } from '../audio/vehicle-feed.ts';
import { crashFeedback } from '../driving/crash.ts';
import {
  DIRECTION_CHANGE_SPEED,
  driveCommand,
  steerToward,
  throttleOf,
} from '../driving/handling.ts';
import {
  CHASSIS_LINEAR_DAMPING,
  SURFACE_GRIP,
  createDrivetrain,
  stepDrivetrain,
  type Drivetrain,
} from '../driving/powertrain.ts';
import { headingOfRotation } from '../driving/route.ts';
import {
  applyCommand,
  setGroundSlip,
  setUpWheels,
  type VehicleController,
} from '../driving/vehicle-controller.ts';
import {
  VEHICLE_SPECS,
  hullMass,
  wheelPlacements,
  type VehicleSpec,
} from '../driving/vehicle-specs.ts';
import { loosenCarBody } from './car-impact.ts';
import { TRAFFIC_CAR_SPECS, type TrafficCarSpec } from './car-models.ts';
import {
  RESTITUTION_FAST,
  RESTITUTION_SLOW,
  impactRestitution,
  ramClosing,
  ramSeverity,
  type MovingBox,
} from './traffic-physics.ts';

/**
 * A ram between the player's vehicle and a standing ambient car on Rapier, wired as the game
 * wires it: the vehicle on the ray cast controller with the hull, mass, and damping of
 * `DrivenVehicle` and the grip of `vehicle-step.ts` (scaled by `crashFeedback.tireGrip`); the car
 * as `AmbientTraffic` builds it (a kinematic box with its spec's mass and wheel balls) and knocks
 * it loose (`ramClosing`, `loosenCarBody`); the crash reaction of the driven body (`armCrash`,
 * `stepCrash`) between the steps. Head on and offset, at 40 and 80 km/h, with the car and the
 * pickup.
 */

const STEP = 1 / 60;
const KMH = 1 / 3.6;
/** `ANGULAR_DAMPING`, `HULL_FRICTION`, and `HULL_INSET` of `DrivenVehicle`. */
const ANGULAR_DAMPING = 1.2;
const HULL_FRICTION = 0.4;
const HULL_INSET = 0.05;
/** `BOX_FRICTION` of `AmbientTraffic`. */
const BOX_FRICTION = 0.6;
/** The car stands this far ahead of the vehicle when the vehicle reaches the speed. */
const GAP_METERS = 12;

interface Rig {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly chassis: RapierRigidBody;
  readonly controller: VehicleController;
  readonly drivetrain: Drivetrain;
  readonly car: RapierRigidBody;
  readonly crash: CrashState;
}

async function rigFor(spec: VehicleSpec, carSpec: TrafficCarSpec): Promise<Rig> {
  const R = await loadRapier();
  const world = createWorld(R);
  world.timestep = STEP;
  world.createCollider(R.ColliderDesc.cuboid(3_000, 0.5, 3_000).setTranslation(0, -0.5, 2_900));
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
      .setFriction(HULL_FRICTION)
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
  // The ambient car, parked far away until the vehicle is up to speed.
  const car = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -500, 0),
  );
  world.createCollider(
    R.ColliderDesc.cuboid(carSpec.halfWidth, carSpec.boxHeight / 2, carSpec.halfLength)
      .setTranslation(0, carSpec.clearance + carSpec.boxHeight / 2, 0)
      .setFriction(BOX_FRICTION)
      .setMass(carSpec.mass),
    car,
  );
  for (const axle of carSpec.axles) {
    for (let side = -1; side <= 1; side += 2) {
      world.createCollider(
        R.ColliderDesc.ball(carSpec.wheelRadius)
          .setTranslation((side * carSpec.track) / 2, carSpec.wheelRadius, axle)
          .setFriction(BOX_FRICTION)
          .setMass(0),
        car,
      );
    }
  }
  return {
    R,
    world,
    chassis,
    controller,
    drivetrain: createDrivetrain(),
    car,
    crash: createCrashState(),
  };
}

interface Ram {
  /** The vehicle's ground velocity along its way just before the hit, m/s. */
  readonly before: number;
  /** The vehicle's and the car's velocities along that way 0.1 s after the hit, m/s. */
  readonly after: number;
  readonly carAfter: number;
  /** The closing speed the car was knocked loose at, m/s. */
  readonly closing: number;
  /** The turn of the vehicle's heading 1 s after the hit, radians. */
  readonly turn: number;
  /** The vehicle's largest spin about the vertical within 0.5 s of the hit, rad/s. */
  readonly yaw: number;
  /** Impact sounds and counted crashes over the whole run. */
  readonly sounds: number;
  readonly crashes: number;
  /** The lowest tire grip share after the hit. */
  readonly lowestGrip: number;
}

/**
 * Drives the vehicle up to `kmh` along +Z, stands the car `GAP_METERS` ahead facing it (`offset`
 * meters to the side, middle to middle), and rams it, coasting from the moment the car is
 * knocked loose (`hold` keeps the throttle on instead). Runs 2 s past the hit.
 */
function ram(
  rig: Rig,
  spec: VehicleSpec,
  carSpec: TrafficCarSpec,
  kmh: number,
  offset: number,
  hold = false,
): Ram {
  const { R, world, chassis, controller, drivetrain, car, crash } = rig;
  const wheels = wheelPlacements(spec);
  const vehicleBox: MovingBox = {
    x: 0,
    z: 0,
    heading: 0,
    halfWidth: spec.width / 2,
    halfLength: spec.length / 2,
    vx: 0,
    vz: 0,
  };
  const carBox: MovingBox = {
    x: offset,
    z: 0,
    heading: Math.PI,
    halfWidth: carSpec.halfWidth,
    halfLength: carSpec.halfLength,
    vx: 0,
    vz: 0,
  };
  // Crashes the audio hears (`vehicle-feed.ts`), read every step as the audio reads them.
  let sounds = 0;
  const countImpacts = (): void => {
    takeVehicleImpacts(() => {
      sounds += 1;
    });
  };
  takeVehicleImpacts(() => undefined);
  const crashesBefore = crashFeedback.crashes;
  let staged = false;
  let closing = 0;
  let hitStep = -1;
  let before = 0;
  let headingAtHit = 0;
  let after = 0;
  let carAfter = 0;
  let turn = 0;
  let yaw = 0;
  let lowestGrip = 1;
  let steering = 0;
  const limit = Math.round(60 / STEP);
  for (let index = 0; index < limit; index += 1) {
    const speed = controller.currentVehicleSpeed();
    const at = chassis.translation();
    const heading = headingOfRotation(chassis.rotation());
    if (!staged && speed >= kmh * KMH) {
      staged = true;
      carBox.z = at.z + GAP_METERS + spec.length / 2 + carSpec.halfLength;
      car.setTranslation({ x: offset, y: 0, z: carBox.z }, true);
      car.setRotation({ x: 0, y: 1, z: 0, w: 0 }, true);
    }
    // The ram check of `AmbientTraffic`, before the step.
    if (staged && closing === 0) {
      vehicleBox.x = at.x;
      vehicleBox.z = at.z;
      vehicleBox.heading = heading;
      vehicleBox.vx = Math.sin(heading) * speed;
      vehicleBox.vz = Math.cos(heading) * speed;
      closing = ramClosing(vehicleBox, carBox, STEP);
      if (closing > 0) loosenCarBody(R, car, closing);
    }
    // The vehicle's step (`vehicle-step.ts`): coasting straight once the car is loose.
    const axes = { x: 0, y: closing > 0 && !hold ? 0 : 1 };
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
    setGroundSlip(controller, spec, wheels.length, drivetrain.slip * crashFeedback.tireGrip);
    const command = driveCommand(spec, axes, speed, STEP, drivetrain);
    steering = steerToward(steering, command.steering, spec.steerRate, STEP);
    applyCommand(controller, wheels, command, steering);
    controller.updateVehicle(STEP);
    armCrash(crash, chassis, true);
    const velocity = chassis.linvel();
    const ground = velocity.z;
    world.step();
    const severity = stepCrash(crash, world, chassis, STEP);
    countImpacts();
    if (severity > 0 && hitStep < 0) {
      hitStep = index;
      before = ground;
      headingAtHit = heading;
    }
    if (hitStep >= 0) {
      const since = (index - hitStep) * STEP;
      lowestGrip = Math.min(lowestGrip, crashFeedback.tireGrip);
      if (since <= 0.5) yaw = Math.max(yaw, Math.abs(chassis.angvel().y));
      if (index - hitStep === Math.round(0.1 / STEP)) {
        after = chassis.linvel().z;
        carAfter = car.linvel().z;
      }
      if (index - hitStep === Math.round(1 / STEP)) {
        turn = headingOfRotation(chassis.rotation()) - headingAtHit;
      }
      if (since >= 2) break;
    }
  }
  return {
    before,
    after,
    carAfter,
    closing,
    turn,
    yaw,
    sounds,
    crashes: crashFeedback.crashes - crashesBefore,
    lowestGrip,
  };
}

/**
 * The vehicle's velocity along its way right after hitting a standing car of `carMass` head on
 * at `speed`: momentum is kept, and the two part at the restitution of that closing speed.
 */
function expectedAfter(mass: number, carMass: number, speed: number): number {
  const e = impactRestitution(speed);
  return ((mass - e * carMass) * speed) / (mass + carMass);
}

const SEDAN = TRAFFIC_CAR_SPECS['ambient-car-1'];
const CASES = [
  { name: 'car', kind: 1 },
  { name: 'pickup', kind: 2 },
] as const;
const SPEEDS = [40, 80] as const;

let rig: Rig | undefined;

beforeEach(() => {
  crashFeedback.tireGrip = 1;
});

afterEach(() => {
  rig?.world.free();
  rig = undefined;
});

describe('ramming an ambient car on Rapier', () => {
  for (const { name, kind } of CASES) {
    for (const kmh of SPEEDS) {
      it(`the ${name} loses its share of the momentum in a head on hit at ${String(kmh)} km/h`, async () => {
        const spec = VEHICLE_SPECS[kind];
        rig = await rigFor(spec, SEDAN);
        const hit = ram(rig, spec, SEDAN, kmh, 0);
        expect(hit.closing).toBeGreaterThan(kmh * KMH * 0.9);
        expect(hit.before).toBeGreaterThan(kmh * KMH * 0.9);
        // Momentum along the way is kept within the losses of a tenth of a second (tires, ground).
        const momentumBefore = spec.mass * hit.before;
        const momentumAfter = spec.mass * hit.after + SEDAN.mass * hit.carAfter;
        expect(momentumAfter / momentumBefore).toBeGreaterThan(0.9);
        expect(momentumAfter / momentumBefore).toBeLessThan(1.02);
        // The vehicle keeps about what a plastic hit with a little bounce leaves it.
        const expected = expectedAfter(spec.mass, SEDAN.mass, hit.before);
        expect(Math.abs(hit.after - expected)).toBeLessThan(hit.before * 0.1);
        expect(hit.after).toBeLessThan(hit.before * (kind === 1 ? 0.55 : 0.7));
        // The bounce: the car leaves faster than the vehicle follows.
        expect(hit.carAfter).toBeGreaterThan(hit.after + 0.5);
        // Head on, the vehicle stays on its line.
        expect(Math.abs(hit.turn)).toBeLessThan(0.05);
        // One hit, one sound, one counted crash; the tires slide for a moment.
        expect(hit.sounds).toBe(1);
        expect(hit.crashes).toBe(1);
        expect(hit.lowestGrip).toBeLessThan(0.75);
      }, 60_000);

      it(`the ${name} turns aside in an offset hit at ${String(kmh)} km/h`, async () => {
        const spec = VEHICLE_SPECS[kind];
        rig = await rigFor(spec, SEDAN);
        // About a quarter of the vehicle's width overlaps the car's front corner.
        const offset = -(spec.width / 2 + SEDAN.halfWidth - spec.width / 4);
        const hit = ram(rig, spec, SEDAN, kmh, offset);
        expect(hit.closing).toBeGreaterThan(0);
        expect(hit.after).toBeLessThan(hit.before * 0.85);
        // The hit on one front corner spins the vehicle and turns its heading.
        expect(hit.yaw).toBeGreaterThan(kind === 1 ? 0.8 : 0.4);
        expect(Math.abs(hit.turn)).toBeGreaterThan(kmh === 80 ? 0.08 : 0.03);
        expect(hit.sounds).toBe(1);
        expect(hit.crashes).toBe(1);
      }, 60_000);
    }
  }

  it('fires the crash feedback once while the throttle keeps pushing the car', async () => {
    const spec = VEHICLE_SPECS[1];
    rig = await rigFor(spec, SEDAN);
    const hit = ram(rig, spec, SEDAN, 50, 0, true);
    expect(hit.closing).toBeGreaterThan(0);
    expect(hit.sounds).toBe(1);
    expect(hit.crashes).toBe(1);
  }, 60_000);

  it('makes a heavy truck that barely slows still hear the bang', async () => {
    const spec = VEHICLE_SPECS[3];
    const city = TRAFFIC_CAR_SPECS['ambient-car-3'];
    rig = await rigFor(spec, city);
    const hit = ram(rig, spec, city, 40, 0);
    expect(hit.closing).toBeGreaterThan(0);
    // The 8.5 t truck keeps most of its speed against the 700 kg city car ...
    expect(hit.after).toBeGreaterThan(hit.before * 0.8);
    // ... yet the hit counts once.
    expect(hit.sounds).toBe(1);
    expect(hit.crashes).toBe(1);
  }, 60_000);
});

describe('the ram and its bounce', () => {
  it('reports the closing speed of a ram, and 0 for none', () => {
    const car: MovingBox = {
      x: 0,
      z: 0,
      heading: Math.PI / 2,
      halfWidth: 0.9,
      halfLength: 2.2,
      vx: 0,
      vz: 0,
    };
    const vehicle: MovingBox = {
      x: 0,
      z: -3.15,
      heading: 0,
      halfWidth: 0.9,
      halfLength: 2.2,
      vx: 0,
      vz: 11,
    };
    expect(ramClosing(vehicle, car, STEP)).toBeCloseTo(11, 6);
    expect(ramSeverity(vehicle, car, STEP)).toBeGreaterThan(0);
    expect(ramClosing({ ...vehicle, z: -30 }, car, STEP)).toBe(0);
    expect(ramClosing({ ...vehicle, vz: -11 }, car, STEP)).toBe(0);
  });

  it('bounces a parking knock and soaks up a fast hit', () => {
    expect(impactRestitution(0)).toBeCloseTo(RESTITUTION_SLOW, 6);
    expect(impactRestitution(2)).toBeGreaterThan(0.25);
    expect(impactRestitution(11)).toBeLessThan(0.15);
    expect(impactRestitution(25)).toBeGreaterThanOrEqual(RESTITUTION_FAST);
    expect(impactRestitution(25)).toBeLessThan(RESTITUTION_FAST + 0.01);
    for (let speed = 0; speed < 30; speed += 1) {
      expect(impactRestitution(speed + 1)).toBeLessThanOrEqual(impactRestitution(speed));
    }
  });
});
