import type { ToolClass } from '@deeppull/game-data';
import type { Entity } from 'playcanvas';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { useRetained } from '../../engine/host/retained.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { CuboidCollider } from '../../engine/physics/colliders.tsx';
import { addContactFilter } from '../../engine/physics/contact-filter.ts';
import { liveColliders } from '../../engine/physics/live-collider.ts';
import { useBeforePhysicsStep, usePhysics } from '../../engine/physics/physics-context.ts';
import type { RapierRigidBody } from '../../engine/physics/rapier.ts';
import { RigidBody } from '../../engine/physics/RigidBody.tsx';
import { Group } from '../../engine/scene/Group.tsx';

import { useLocationStore } from '../../state/location-store.ts';
import { useWorldStore, worldChainTime } from '../../state/world-store.ts';
import { isTerrainCollider, isTerrainHandle } from '../../systems/collision/terrain-colliders.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { CHASSIS_LINEAR_DAMPING } from '../../systems/driving/powertrain.ts';
import { onGround, parkingPose, type GroundPose } from '../../systems/driving/route.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { vehicleLeavesTerrain } from '../../systems/driving/vehicle-ground.ts';
import { drivePhase, placementFor } from '../../systems/driving/trip-machine.ts';
import { setUpWheels, type VehicleController } from '../../systems/driving/vehicle-controller.ts';
import {
  TOW_TRUCK,
  VEHICLE_SPECS,
  hullMass,
  restingSuspensionLength,
  type VehicleSpec,
} from '../../systems/driving/vehicle-specs.ts';
import {
  stepVehicle,
  type FilterFlags,
  type VehicleMachine,
} from '../../systems/driving/vehicle-step.ts';
import { HULL_INSET_METERS } from '../../systems/driving/vehicle-hull.ts';
import { useCrashReaction } from './crash-reaction.ts';
import { DriverFigure } from './DriverFigure.tsx';
import { useVehicleLamps } from './use-vehicle-lamps.ts';
import type { VehicleParts } from './vehicle-parts.ts';
import { VehicleModel } from './VehicleModel.tsx';

/** Slows a spin or a roll of the chassis: a vehicle leans in a bend but settles at once. */
const ANGULAR_DAMPING = 1.2;
/** A little loss besides the drag of the drivetrain model (`powertrain.ts`). */
const LINEAR_DAMPING = CHASSIS_LINEAR_DAMPING;
/** Friction of the hull against walls and props; the tires grip through the controller. */
const HULL_FRICTION = 0.4;
/** The hull box sits a little inside the outer size, so that it never pokes out of the model. */
const HULL_INSET = HULL_INSET_METERS;

/** Where a vehicle appears when the world opens: where its phase puts it. */
function startPose(spec: VehicleSpec): GroundPose {
  const { area, trip } = useWorldStore.getState();
  const phase = drivePhase(area, trip, useDriveStore.getState().departure);
  const placement = placementFor(undefined, phase, worldChainTime(), spec, TOW_TRUCK);
  return placement.kind === 'place' ? placement.pose : onGround(parkingPose(0));
}

/** The mass properties of the hull collider, with the center of mass at axle height, over the axles. */
function massPropertiesOf(spec: VehicleSpec) {
  const { mass, centerOfMassHeight, centerOfMassZ, inertia } = hullMass(spec);
  const hullCenter = spec.clearance + spec.hullHeight / 2;
  return {
    mass,
    centerOfMass: { x: 0, y: centerOfMassHeight - hullCenter, z: centerOfMassZ },
    principalAngularInertia: { x: inertia[0], y: inertia[1], z: inertia[2] },
    angularInertiaLocalFrame: { x: 0, y: 0, z: 0, w: 1 },
  };
}

export interface DrivenVehicleProps {
  readonly vehicleClass: ToolClass;
  /** What the vehicle remembers between steps; it outlives this component. */
  readonly machine: VehicleMachine;
  /** Rides on the chassis, for the chase camera. */
  readonly anchor: RefObject<Entity | null>;
  /** False on the low preset: the wheels stay still. */
  readonly animateWheels: boolean;
}

/**
 * The vehicle the player drives (ADR 0006): one rigid body with a box hull, switched between
 * kinematic (waiting, "Drive for me", the tow) and dynamic on Rapier's ray cast vehicle
 * controller (the player at the wheel). Every decision is made in `systems/driving`; this
 * component wires the body, the controller, and the wheels to the physics step and the frame.
 * Mounted once per vehicle class.
 */
export function DrivenVehicle({
  vehicleClass,
  machine,
  anchor,
  animateWheels,
}: DrivenVehicleProps) {
  const spec = VEHICLE_SPECS[vehicleClass];
  const { world, rapier, alive } = usePhysics();
  const body = useRef<RapierRigidBody | null>(null);
  const controller = useRef<VehicleController | undefined>(undefined);
  const parts = useRef<VehicleParts | null>(null);
  // The first pose only: the physics step moves the body from then on.
  const [start] = useState(() => {
    const pose = machine.pose ?? startPose(spec);
    const position: [number, number, number] = [pose.x, pose.y, pose.z];
    const rotation = quatFromEuler({ x: 0, y: 0, z: 0, w: 1 }, -pose.pitch, pose.heading, 0, 'YXZ');
    return { position, rotation };
  });
  const massProperties = useMemo(() => massPropertiesOf(spec), [spec]);
  const bodyTypes = useMemo(
    () => ({
      dynamic: rapier.RigidBodyType.Dynamic,
      kinematic: rapier.RigidBodyType.KinematicPositionBased,
    }),
    [rapier],
  );
  // The wheel rays hit the ground and the props, never the vehicle itself or a sensor. A
  // bitwise or of two flags is typed as a plain number, so the flag type is named.
  const filterFlags = (rapier.QueryFilterFlags.EXCLUDE_DYNAMIC |
    rapier.QueryFilterFlags.EXCLUDE_SENSORS) as FilterFlags;
  // Nor a disabled body: the player's walking capsule waits at the driver's door. Nor the
  // region's heightfield where a location or a channel brings its own ground under the whole
  // vehicle (`vehicle-ground.ts`): there the hull leaves it out too, through the contact filter.
  const ground = useRef({ terrainOff: false, hull: new Set<number>(), body: -1 });
  const wheelFilter = useMemo(() => {
    const live = liveColliders(world);
    const state = ground.current;
    return (collider: Parameters<typeof live>[0]) =>
      live(collider) && !(state.terrainOff && isTerrainCollider(world, collider));
  }, [world]);
  useEffect(() => {
    const state = ground.current;
    return addContactFilter(world, (a, b) => {
      if (!state.terrainOff) return true;
      const hullAndTerrain =
        (state.hull.has(a) && isTerrainHandle(world, b)) ||
        (state.hull.has(b) && isTerrainHandle(world, a));
      return !hullAndTerrain;
    });
  }, [world]);

  // Kept through Suspense hides like the body it drives (`useRetained`, ADR 0010), removed on
  // unmount while the world still exists.
  useRetained(
    () => {
      const chassis = body.current;
      if (chassis === null) return undefined;
      // A new body starts kinematic: the next step sets the type its mode needs.
      machine.bodyMode = undefined;
      const created = world.createVehicleController(chassis);
      setUpWheels(created, spec);
      controller.current = created;
      return created;
    },
    (created) => {
      if (created === undefined) return;
      if (controller.current === created) controller.current = undefined;
      if (alive()) world.removeVehicleController(created);
    },
    [world, spec, machine],
  );

  useBeforePhysicsStep((stepWorld) => {
    const chassis = body.current;
    if (chassis === null) return;
    const state = ground.current;
    if (state.body !== chassis.handle || chassis.numColliders() !== state.hull.size) {
      // The hull's colliders ask the contact filter (outside the step, where Rapier may be asked);
      // looked at again when the hull's collider mounts after the body.
      state.body = chassis.handle;
      state.hull.clear();
      for (let index = 0; index < chassis.numColliders(); index += 1) {
        const collider = chassis.collider(index);
        collider.setActiveHooks(rapier.ActiveHooks.FILTER_CONTACT_PAIRS);
        state.hull.add(collider.handle);
      }
    }
    const at = chassis.translation();
    state.terrainOff = vehicleLeavesTerrain(
      useLocationStore.getState().loaded,
      { x: at.x, z: at.z },
      spec.length / 2,
    );
    stepVehicle({
      chassis,
      controller: controller.current,
      bodyTypes,
      filterFlags,
      wheelFilter,
      spec,
      machine,
      step: stepWorld.timestep,
      now: performance.now() / 1_000,
      chainNow: worldChainTime(),
    });
  });
  // Crashes into trees, walls, and posts: the jolt, the camera shake, the sound, the scrape.
  useCrashReaction(body, machine);
  // Head, tail, brake, and reverse lamps.
  useVehicleLamps(parts, machine);

  const resting = restingSuspensionLength(spec);
  useFrame((_, delta) => {
    const drawn = parts.current;
    if (!animateWheels || drawn === null) return;
    const driven = machine.bodyMode === 'drive' ? controller.current : undefined;
    if (driven === undefined) {
      machine.spin += (vehicleTelemetry.speed * delta) / spec.wheelRadius;
    }
    drawn.wheels.pose(spec, resting, driven, machine.spin);
  });

  return (
    <RigidBody
      ref={body}
      type="kinematicPosition"
      canSleep={false}
      position={start.position}
      quaternion={start.rotation}
      angularDamping={ANGULAR_DAMPING}
      linearDamping={LINEAR_DAMPING}
    >
      <CuboidCollider
        args={[spec.width / 2 - HULL_INSET, spec.hullHeight / 2, spec.length / 2 - HULL_INSET]}
        position={[0, spec.clearance + spec.hullHeight / 2, 0]}
        massProperties={massProperties}
        friction={HULL_FRICTION}
      />
      <Group ref={anchor} name="vehicle-anchor" />
      <VehicleModel kind={vehicleClass} parts={parts} />
      <DriverFigure vehicleClass={vehicleClass} machine={machine} parts={parts} />
    </RigidBody>
  );
}
