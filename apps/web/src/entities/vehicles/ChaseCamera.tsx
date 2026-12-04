import { Quat, Vec3, type Entity } from 'playcanvas';
import { useRef, type RefObject } from 'react';

import { PerspectiveCamera } from '../../engine/host/PerspectiveCamera.tsx';
import { useFrame } from '../../engine/host/engine-context.ts';
import { damp } from '../../engine/math/scalar.ts';
import {
  CHASE_FOV,
  CHASE_HEADING_DAMPING,
  CHASE_MIN_CLEARANCE,
  CHASE_POSITION_DAMPING,
  chaseFov,
  chaseRigOf,
  dampAngle,
} from '../../systems/driving/chase-camera.ts';
import { groundHeight, headingOfRotation } from '../../systems/driving/route.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import type { VehicleSpec } from '../../systems/driving/vehicle-specs.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { forwardOf } from '../../systems/world-layout.ts';

// Scratch values of the frame loop: one chase camera exists, and nothing here allocates.
const VEHICLE = new Vec3();
const ROTATION = new Quat();
const GOAL = new Vec3();
const LOOK_GOAL = new Vec3();
const LOOK = new Vec3();
const AT = new Vec3();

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

  useFrame((_, delta) => {
    const view = camera.current;
    const target = anchor.current;
    const lens = view?.camera;
    if (view === null || target === null || lens === undefined) return;
    VEHICLE.copy(target.getPosition());
    ROTATION.copy(target.getRotation());
    const bodyHeading = headingOfRotation(ROTATION);
    heading.current = placed.current
      ? dampAngle(heading.current, bodyHeading, CHASE_HEADING_DAMPING, delta)
      : bodyHeading;
    const forward = forwardOf(heading.current);
    GOAL.set(
      VEHICLE.x - forward.x * rig.back,
      VEHICLE.y + rig.up,
      VEHICLE.z - forward.z * rig.back,
    );
    GOAL.y = Math.max(GOAL.y, groundHeight(GOAL.x, GOAL.z) + CHASE_MIN_CLEARANCE);
    LOOK_GOAL.set(
      VEHICLE.x + forward.x * rig.lookAhead,
      VEHICLE.y + rig.lookUp,
      VEHICLE.z + forward.z * rig.lookAhead,
    );
    if (!placed.current || reducedMotion) {
      AT.copy(GOAL);
      LOOK.copy(LOOK_GOAL);
      placed.current = true;
    } else {
      AT.copy(view.getPosition());
      AT.x = damp(AT.x, GOAL.x, CHASE_POSITION_DAMPING, delta);
      AT.y = damp(AT.y, GOAL.y, CHASE_POSITION_DAMPING, delta);
      AT.z = damp(AT.z, GOAL.z, CHASE_POSITION_DAMPING, delta);
      LOOK.x = damp(LOOK.x, LOOK_GOAL.x, CHASE_POSITION_DAMPING, delta);
      LOOK.y = damp(LOOK.y, LOOK_GOAL.y, CHASE_POSITION_DAMPING, delta);
      LOOK.z = damp(LOOK.z, LOOK_GOAL.z, CHASE_POSITION_DAMPING, delta);
    }
    view.setPosition(AT);
    view.lookAt(LOOK);
    const fov = chaseFov(vehicleTelemetry.speed, spec.topSpeed, reducedMotion);
    if (Math.abs(lens.fov - fov) > 0.05) lens.fov = fov;
  });

  return <PerspectiveCamera ref={camera} makeDefault fov={CHASE_FOV} near={0.3} far={1_200} />;
}
