import { PerspectiveCamera } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, type RefObject } from 'react';
import {
  MathUtils,
  Quaternion,
  Vector3,
  type Object3D,
  type PerspectiveCamera as Camera,
} from 'three';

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
const VEHICLE = new Vector3();
const ROTATION = new Quaternion();
const GOAL = new Vector3();
const LOOK_GOAL = new Vector3();
const LOOK = new Vector3();

export interface ChaseCameraProps {
  /** An object that rides on the vehicle: its world pose is the vehicle's, as rendered. */
  readonly anchor: RefObject<Object3D | null>;
  readonly spec: VehicleSpec;
}

/**
 * The camera while the player is at the wheel or waiting to set off: behind and above the
 * vehicle, turning with it (`systems/driving/chase-camera.ts`). It is the default camera while
 * mounted and gives the view back when it unmounts.
 */
export function ChaseCamera({ anchor, spec }: ChaseCameraProps) {
  const camera = useRef<Camera>(null);
  const reducedMotion = useReducedMotion();
  const placed = useRef(false);
  const heading = useRef(0);
  const rig = chaseRigOf(spec);

  useFrame((_, delta) => {
    const view = camera.current;
    const target = anchor.current;
    if (view === null || target === null) return;
    target.getWorldPosition(VEHICLE);
    target.getWorldQuaternion(ROTATION);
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
      view.position.copy(GOAL);
      LOOK.copy(LOOK_GOAL);
      placed.current = true;
    } else {
      view.position.x = MathUtils.damp(view.position.x, GOAL.x, CHASE_POSITION_DAMPING, delta);
      view.position.y = MathUtils.damp(view.position.y, GOAL.y, CHASE_POSITION_DAMPING, delta);
      view.position.z = MathUtils.damp(view.position.z, GOAL.z, CHASE_POSITION_DAMPING, delta);
      LOOK.x = MathUtils.damp(LOOK.x, LOOK_GOAL.x, CHASE_POSITION_DAMPING, delta);
      LOOK.y = MathUtils.damp(LOOK.y, LOOK_GOAL.y, CHASE_POSITION_DAMPING, delta);
      LOOK.z = MathUtils.damp(LOOK.z, LOOK_GOAL.z, CHASE_POSITION_DAMPING, delta);
    }
    view.lookAt(LOOK);
    const fov = chaseFov(vehicleTelemetry.speed, spec.topSpeed, reducedMotion);
    if (Math.abs(view.fov - fov) > 0.05) {
      view.fov = fov;
      view.updateProjectionMatrix();
    }
  });

  return <PerspectiveCamera ref={camera} makeDefault fov={CHASE_FOV} near={0.3} far={1_200} />;
}
