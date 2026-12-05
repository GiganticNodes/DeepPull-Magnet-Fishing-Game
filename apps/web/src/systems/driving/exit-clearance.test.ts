import { describe, expect, it } from 'vitest';

import { loadRapier, type Rapier, type RapierWorld } from '../../engine/physics/rapier.ts';
import {
  CAPSULE_CENTER,
  CAPSULE_HALF_HEIGHT,
  CAPSULE_RADIUS,
  GRAVITY,
  WALK_SPEED,
} from '../../entities/player/on-foot.ts';
import { RUN_SPEED } from '../../entities/player/pace.ts';
import { STEP_METERS } from '../locations/location-data.ts';
import { WALK_OFFSET_METERS, WalkMover } from '../player/walk-move.ts';
import {
  CAB_LAYOUTS,
  EXIT_HULL_GAP_METERS,
  clearOfBody,
  exitEnd,
  planExit,
  toVehicleFrame,
} from './boarding.ts';
import { exitArrival, exitCandidates, placeExit, type ExitVehicle } from './exit-placement.ts';
import { createGroundProbe } from './exit-probe.ts';
import { HULL_INSET_METERS } from './vehicle-hull.ts';
import { VEHICLE_SPECS } from './vehicle-specs.ts';

/**
 * Getting out never leaves the player inside a solid, and the walk always leads away from the
 * vehicle (bug 39), for every drivable vehicle on every kind of ground: town paving (a box), the
 * region's terrain (a heightfield, flat and on a cross slope), and a location's ground (a mesh),
 * with a kerb beside the door.
 */

const STEP = 1 / 60;
const CLASSES = [1, 2, 3, 4] as const;
type Ground = 'paving' | 'terrain' | 'cross slope' | 'location mesh' | 'kerb';
const GROUNDS: readonly Ground[] = ['paving', 'terrain', 'cross slope', 'location mesh', 'kerb'];
/** The cross slope rises this much per meter toward the driver's side. */
const SLOPE = 0.08;
const HEADING = 0.7;

function groundHeight(ground: Ground, x: number): number {
  return ground === 'cross slope' ? x * SLOPE : 0;
}

/** The capsule's hull distance at a point of the vehicle's frame (the box of `DrivenVehicle`). */
function hullBox(toolClass: (typeof CLASSES)[number]) {
  const spec = VEHICLE_SPECS[toolClass];
  return {
    half: {
      x: spec.width / 2 - HULL_INSET_METERS,
      y: spec.hullHeight / 2,
      z: spec.length / 2 - HULL_INSET_METERS,
    },
    center: spec.clearance + spec.hullHeight / 2,
  };
}

interface Scene {
  readonly R: Rapier;
  readonly world: RapierWorld;
  readonly vehicle: ExitVehicle;
}

/** The ground, a kerb if asked for, and the parked vehicle (kinematic, as it holds). */
async function scene(toolClass: (typeof CLASSES)[number], ground: Ground): Promise<Scene> {
  const R = await loadRapier();
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  const vehicle: ExitVehicle = { x: 3, y: 0, z: -2, heading: HEADING, upright: 1 };
  const turn = { x: 0, y: Math.sin(HEADING / 2), z: 0, w: Math.cos(HEADING / 2) };
  if (ground === 'paving' || ground === 'kerb') {
    world.createCollider(R.ColliderDesc.cuboid(40, 0.5, 40).setTranslation(0, -0.5, 0));
  } else if (ground === 'location mesh') {
    const size = 40;
    world.createCollider(
      R.ColliderDesc.trimesh(
        new Float32Array([-size, 0, -size, size, 0, -size, size, 0, size, -size, 0, size]),
        new Uint32Array([0, 2, 1, 0, 3, 2]),
      ),
    );
  } else {
    // A heightfield 80 m square, rows along z, columns along x (Rapier's layout).
    const cells = 80;
    const heights = new Float32Array((cells + 1) * (cells + 1));
    for (let column = 0; column <= cells; column += 1) {
      for (let row = 0; row <= cells; row += 1) {
        const worldX = -40 + column;
        heights[column * (cells + 1) + row] = groundHeight(ground, worldX - vehicle.x);
      }
    }
    world.createCollider(R.ColliderDesc.heightfield(cells, cells, heights, { x: 80, y: 1, z: 80 }));
  }
  if (ground === 'kerb') {
    // A kerb 0.12 m high and 0.3 m wide, 0.4 m out from the driver's door, along the vehicle.
    const half = HEADING;
    const door = clearOfBody(CAB_LAYOUTS[toolClass], CAB_LAYOUTS[toolClass].stand);
    const out = door.x + CAPSULE_RADIUS + 0.4 + 0.15;
    world.createCollider(
      R.ColliderDesc.cuboid(0.15, 0.06, 6)
        .setTranslation(vehicle.x + out * Math.cos(half), 0.06, vehicle.z - out * Math.sin(half))
        .setRotation(turn),
    );
  }
  const car = world.createRigidBody(
    R.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(vehicle.x, vehicle.y, vehicle.z)
      .setRotation(turn),
  );
  const box = hullBox(toolClass);
  world.createCollider(
    R.ColliderDesc.cuboid(box.half.x, box.half.y, box.half.z).setTranslation(0, box.center, 0),
    car,
  );
  world.step();
  return { R, world, vehicle };
}

describe('the spot beside the door', () => {
  it.each(CLASSES)('of vehicle %i clears its hull on both sides', (toolClass) => {
    const layout = CAB_LAYOUTS[toolClass];
    const box = hullBox(toolClass);
    for (const route of ['driver', 'passenger'] as const) {
      const end = exitEnd(planExit(layout, route));
      // The capsule's side to the hull's side, in the vehicle's frame.
      const gap = Math.abs(end.x) - CAPSULE_RADIUS - box.half.x;
      expect(gap).toBeGreaterThanOrEqual(EXIT_HULL_GAP_METERS - 1e-9);
      // Never farther out than needed: the figure stands where its clip left it.
      expect(Math.abs(end.x) - Math.abs(layout.stand.x)).toBeLessThan(0.08);
      expect(end.z).toBe(layout.stand.z);
    }
    expect(exitCandidates(layout, 1)[0]).toMatchObject({ x: exitEnd(planExit(layout)).x });
    // The cab layout's body is never narrower than the hull it stands clear of.
    expect(layout.halfWidth).toBeGreaterThanOrEqual(VEHICLE_SPECS[toolClass].width / 2);
  });

  it('moves a point only by the nearest way out of the body', () => {
    const car = CAB_LAYOUTS[1];
    expect(clearOfBody(car, { x: 3, z: 0 })).toEqual({ x: 3, z: 0 });
    expect(clearOfBody(car, { x: 0.2, z: -1.85 }).z).toBeLessThan(-car.halfLength);
    expect(clearOfBody(car, { x: -1, z: 0.3 }).x).toBeLessThan(-car.halfWidth);
  });
});

describe('out of every vehicle on every ground (bug 39)', () => {
  it.each(CLASSES.flatMap((toolClass) => GROUNDS.map((ground) => [toolClass, ground] as const)))(
    'vehicle %i on %s: out free of every solid, then walking away',
    async (toolClass, ground) => {
      const layout = CAB_LAYOUTS[toolClass];
      for (const way of [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI]) {
        for (const speed of [WALK_SPEED, RUN_SPEED]) {
          const { R, world, vehicle } = await scene(toolClass, ground);
          const probe = createGroundProbe(world, R).exit(vehicle);
          if (ground === 'cross slope') {
            // The slope rises across the vehicle (world +X), not along it.
            const rise = probe.ground(vehicle.x + 2, vehicle.z, 5)?.y ?? Number.NaN;
            expect(rise).toBeCloseTo(2 * SLOPE, 2);
          }
          const spot = placeExit(layout, vehicle, probe);
          expect(spot.side, ground).toBe('driver');
          const plan = planExit(layout, 'driver', toVehicleFrame(vehicle, spot.x, spot.z));
          const arrival = exitArrival(spot, vehicle, vehicle, exitEnd(plan));
          const body = world.createRigidBody(
            R.RigidBodyDesc.kinematicPositionBased().setTranslation(
              arrival.x,
              arrival.y,
              arrival.z,
            ),
          );
          const capsule = world.createCollider(
            R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS).setTranslation(
              0,
              CAPSULE_CENTER,
              0,
            ),
            body,
          );
          world.step();
          // Free of every solid (lifted by the controller's offset off the ground under it).
          const overlap = world.intersectionWithShape(
            { x: arrival.x, y: arrival.y + CAPSULE_CENTER + WALK_OFFSET_METERS, z: arrival.z },
            { x: 0, y: 0, z: 0, w: 1 },
            new R.Capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS),
            undefined,
            undefined,
            capsule,
          );
          expect(overlap, `${ground} overlaps`).toBeNull();

          const controller = world.createCharacterController(WALK_OFFSET_METERS);
          controller.enableAutostep(STEP_METERS, 0.15, false);
          controller.enableSnapToGround(0.4);
          controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
          controller.setSlideEnabled(true);
          const mover = new WalkMover(world);
          // `way` in the vehicle's frame: 0 forward along it, PI / 2 straight out of the door.
          const left = Math.sin(way);
          const ahead = Math.cos(way);
          const dirX = left * Math.cos(vehicle.heading) + ahead * Math.sin(vehicle.heading);
          const dirZ = -left * Math.sin(vehicle.heading) + ahead * Math.cos(vehicle.heading);
          let fall = 0;
          const steps = 30;
          for (let index = 0; index < steps; index += 1) {
            fall += GRAVITY * STEP;
            const step = mover.move(
              controller,
              capsule,
              { x: dirX * speed * STEP, y: -fall * STEP, z: dirZ * speed * STEP },
              STEP,
              () => true,
            );
            if (step.grounded) fall = 0;
            const from = body.translation();
            body.setNextKinematicTranslation({
              x: from.x + step.x,
              y: from.y + step.y,
              z: from.z + step.z,
            });
            world.step();
          }
          const end = body.translation();
          const net = Math.hypot(end.x - arrival.x, end.z - arrival.z);
          expect(net, `${ground}, way ${way.toFixed(2)}, ${speed} m/s`).toBeGreaterThan(
            speed * steps * STEP * 0.8,
          );
          world.free();
        }
      }
    },
    60_000,
  );
});
