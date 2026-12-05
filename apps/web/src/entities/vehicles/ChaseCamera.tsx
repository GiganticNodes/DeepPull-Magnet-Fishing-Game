import { Quat, Vec3, type Entity } from 'playcanvas';
import { useRef, type RefObject } from 'react';

import { PerspectiveCamera } from '../../engine/host/PerspectiveCamera.tsx';
import { useFrame } from '../../engine/host/engine-context.ts';
import { damp } from '../../engine/math/scalar.ts';
import {
  CHASE_FOV,
  CHASE_HEADING_DAMPING,
  CHASE_MIN_CLEARANCE,
  CHASE_PULL_UP_SHARE,
  chaseDamping,
  chaseFov,
  chasePullBack,
  chaseRigOf,
  dampAngle,
} from '../../systems/driving/chase-camera.ts';
import { boarding, exitCameraHandoff, takeCameraHandoff } from '../../systems/driving/boarding.ts';
import { useDriveStore } from '../../systems/driving/drive-store.ts';
import { exitFeet, exitViewShare, onFootView } from '../../systems/driving/exit-camera.ts';
import { groundHeight, headingOfRotation } from '../../systems/driving/route.ts';
import { trussCeiling } from '../../systems/driving/truss-ceiling.ts';
import { bridgeCreekDeck } from '../../state/location-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { cameraFollows, drivePhase } from '../../systems/driving/trip-machine.ts';
import type { VehicleSpec } from '../../systems/driving/vehicle-specs.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { forwardOf } from '../../systems/world-layout.ts';
import { useCameraClearance } from '../../scenes/world/camera-clearance.ts';
import { cameraOverGround } from '../../systems/collision/camera-floor.ts';
import { placeWithCrashShake, removeCrashShake } from './crash-reaction.ts';

// Scratch values of the frame loop: one chase camera exists, and nothing here allocates.
const VEHICLE = new Vec3();
const ROTATION = new Quat();
const GOAL = new Vec3();
const LOOK_GOAL = new Vec3();
const LOOK = new Vec3();
const AT = new Vec3();
const AIM = new Vec3();
const FOOT_GOAL = new Vec3();
const FOOT_LOOK = new Vec3();

export interface ChaseCameraProps {
  /** An entity that rides on the vehicle: its world pose is the vehicle's, as drawn. */
  readonly anchor: RefObject<Entity | null>;
  readonly spec: VehicleSpec;
}

/**
 * The camera while the player is at the wheel or waiting to set off: behind and above the
 * vehicle, turning with it (`systems/driving/chase-camera.ts`). It is the default camera while
 * mounted (`PerspectiveCamera makeDefault`, which claims the engine's camera stack) and gives
 * the view back when it unmounts.
 */
export function ChaseCamera({ anchor, spec }: ChaseCameraProps) {
  const camera = useRef<Entity | null>(null);
  const reducedMotion = useReducedMotion();
  const placed = useRef(false);
  const heading = useRef(0);
  const rig = chaseRigOf(spec);
  const clearView = useCameraClearance();

  useFrame((_, delta) => {
    const view = camera.current;
    const target = anchor.current;
    const lens = view?.camera;
    if (view === null || target === null || lens === undefined) return;
    // Out of the vehicle, the on foot camera takes over from this view as this one unmounts.
    const world = useWorldStore.getState();
    const phase = drivePhase(world.area, world.trip, useDriveStore.getState().departure);
    if (!cameraFollows(phase, world.mode)) return;
    VEHICLE.copy(target.getPosition());
    ROTATION.copy(target.getRotation());
    const bodyHeading = headingOfRotation(ROTATION);
    heading.current = placed.current
      ? dampAngle(heading.current, bodyHeading, CHASE_HEADING_DAMPING, delta)
      : bodyHeading;
    const forward = forwardOf(heading.current);
    // Farther back and a little higher at speed (`chasePullBack`).
    const pull = chasePullBack(vehicleTelemetry.speed, spec.topSpeed, reducedMotion);
    GOAL.set(
      VEHICLE.x - forward.x * (rig.back + pull),
      VEHICLE.y + rig.up + pull * CHASE_PULL_UP_SHARE,
      VEHICLE.z - forward.z * (rig.back + pull),
    );
    GOAL.y = Math.max(GOAL.y, groundHeight(GOAL.x, GOAL.z) + CHASE_MIN_CLEARANCE);
    // Inside the Bridge Creek truss: under its bracing, never riding on top of it.
    const deck = bridgeCreekDeck();
    GOAL.y = Math.min(GOAL.y, trussCeiling(deck, GOAL.x, GOAL.z));
    // In front of a building or a rock that stands between the vehicle and the camera.
    clearView(AIM.set(VEHICLE.x, VEHICLE.y + rig.lookUp, VEHICLE.z), GOAL);
    LOOK_GOAL.set(
      VEHICLE.x + forward.x * rig.lookAhead,
      VEHICLE.y + rig.lookUp,
      VEHICLE.z + forward.z * rig.lookAhead,
    );
    // Getting out: the view turns into the on foot camera's behind where the player stands up.
    const plan = boarding.plan;
    const now = performance.now() / 1_000;
    const exiting = plan?.kind === 'exit' && !reducedMotion;
    if (exiting) {
      const feet = exitFeet(plan, {
        x: VEHICLE.x,
        y: VEHICLE.y,
        z: VEHICLE.z,
        heading: bodyHeading,
      });
      onFootView(feet, bodyHeading, FOOT_GOAL, FOOT_LOOK);
      clearView(FOOT_LOOK, FOOT_GOAL);
      const share = exitViewShare(plan, now - boarding.startedAt);
      GOAL.lerp(GOAL, FOOT_GOAL, share);
      LOOK_GOAL.lerp(LOOK_GOAL, FOOT_LOOK, share);
    }
    if (!placed.current && !reducedMotion && takeCameraHandoff(now, AT, LOOK)) {
      // Taking over from the on foot camera as the player gets in: from its view, eased here.
      placed.current = true;
    } else if (!placed.current || reducedMotion) {
      AT.copy(GOAL);
      LOOK.copy(LOOK_GOAL);
      placed.current = true;
    } else {
      removeCrashShake(AT.copy(view.getPosition()));
      // Stiffer at speed, so that the camera keeps up (`chaseDamping`).
      const ease = chaseDamping(vehicleTelemetry.speed);
      AT.x = damp(AT.x, GOAL.x, ease, delta);
      AT.y = damp(AT.y, GOAL.y, ease, delta);
      AT.z = damp(AT.z, GOAL.z, ease, delta);
      LOOK.x = damp(LOOK.x, LOOK_GOAL.x, ease, delta);
      LOOK.y = damp(LOOK.y, LOOK_GOAL.y, ease, delta);
      LOOK.z = damp(LOOK.z, LOOK_GOAL.z, ease, delta);
    }
    // The eased camera keeps over the ground (easing over a crest runs under it) and under the
    // truss while it catches up with its goal.
    AT.y = cameraOverGround(AT.y, groundHeight(AT.x, AT.z));
    AT.y = Math.min(AT.y, trussCeiling(deck, AT.x, AT.z));
    // A crash shakes the camera (`crash-reaction.ts`); never with reduced motion.
    placeWithCrashShake(view, AT, delta, reducedMotion);
    view.lookAt(LOOK);
    if (exiting) {
      Object.assign(exitCameraHandoff, {
        at: now,
        x: AT.x,
        y: AT.y,
        z: AT.z,
        lookX: LOOK.x,
        lookY: LOOK.y,
        lookZ: LOOK.z,
      });
    }
    const fov = chaseFov(vehicleTelemetry.speed, spec.topSpeed, reducedMotion);
    if (Math.abs(lens.fov - fov) > 0.05) lens.fov = fov;
  });

  return <PerspectiveCamera ref={camera} makeDefault fov={CHASE_FOV} near={0.3} far={1_200} />;
}
