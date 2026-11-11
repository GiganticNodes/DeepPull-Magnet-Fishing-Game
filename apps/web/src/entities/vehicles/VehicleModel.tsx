import type { ToolClass } from '@deeppull/game-data';
import { useLayoutEffect, type RefObject } from 'react';
import { Euler, Matrix4, Quaternion, Vector3, type InstancedMesh } from 'three';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { wheelPlacements, type VehicleShape } from '../../systems/driving/vehicle-specs.ts';
import { shapeOf, vehicleBodyGeometry, wheelGeometry } from './vehicle-geometry.ts';

// Scratch values for the wheel matrices: nothing here allocates per frame.
const MATRIX = new Matrix4();
const POSITION = new Vector3();
const ROTATION = new Quaternion();
const EULER = new Euler(0, 0, 0, 'YXZ');
const SCALE = new Vector3();

/** What the vehicle controller knows about its wheels (Rapier's controller has this shape). */
export interface WheelSource {
  wheelSuspensionLength(index: number): number | null;
  wheelSteering(index: number): number | null;
  wheelRotation(index: number): number | null;
}

/**
 * Writes the pose of every wheel into the instanced mesh of a vehicle: from the controller
 * while the player drives, or rolled by `spin` with the springs at rest otherwise.
 *
 * @param restLength Rest length of the springs, 0 for a vehicle without simulated springs.
 * @param spin How far the wheels have rolled, in radians, when there is no controller.
 */
export function poseWheels(
  mesh: InstancedMesh,
  shape: VehicleShape,
  restLength: number,
  source: WheelSource | undefined,
  spin: number,
): void {
  SCALE.set(shape.wheelWidth, shape.wheelRadius, shape.wheelRadius);
  const mount = shape.wheelRadius + restLength;
  const wheels = wheelPlacements(shape);
  for (let index = 0; index < wheels.length; index += 1) {
    const wheel = wheels[index];
    if (wheel === undefined) continue;
    const length = source?.wheelSuspensionLength(index) ?? restLength;
    POSITION.set(wheel.x, mount - length, wheel.z);
    const steering = source?.wheelSteering(index) ?? 0;
    const roll = source?.wheelRotation(index) ?? spin;
    ROTATION.setFromEuler(EULER.set(roll, steering, 0, 'YXZ'));
    mesh.setMatrixAt(index, MATRIX.compose(POSITION, ROTATION, SCALE));
  }
  mesh.instanceMatrix.needsUpdate = true;
}

export interface VehicleModelProps {
  readonly kind: ToolClass | 'tow';
  /** The wheels, for the frame loop that rolls and steers them. */
  readonly wheels: RefObject<InstancedMesh | null>;
}

/**
 * A vehicle as the world draws it: its model once the asset batch delivers the file
 * (`ModelSlot`), until then the placeholder body and its wheels, two draw calls in all.
 */
export function VehicleModel({ kind, wheels }: VehicleModelProps) {
  const shape = shapeOf(kind);
  const count = shape.axles.length * 2;

  useLayoutEffect(() => {
    const mesh = wheels.current;
    if (mesh !== null) poseWheels(mesh, shape, 0, undefined, 0);
  }, [shape, wheels]);

  return (
    <ModelSlot id={shape.slot}>
      <mesh geometry={vehicleBodyGeometry(kind)} material={VERTEX_COLOR_MATERIAL} castShadow />
      <instancedMesh
        ref={wheels}
        args={[wheelGeometry(), VERTEX_COLOR_MATERIAL, count]}
        castShadow
        frustumCulled={false}
      />
    </ModelSlot>
  );
}
