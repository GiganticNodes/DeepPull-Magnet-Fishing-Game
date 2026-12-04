import type { ToolClass } from '@deeppull/game-data';
import { useParent } from '@playcanvas/react/hooks';
import { Mat4, Quat, Vec3, type AppBase } from 'playcanvas';
import { useLayoutEffect, type RefObject } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { wheelPlacements, type VehicleShape } from '../../systems/driving/vehicle-specs.ts';
import { shapeOf, vehicleBodyMesh, wheelMesh } from './vehicle-geometry.ts';

// Scratch values for the wheel matrices: nothing here allocates per frame.
const MATRIX = new Mat4();
const POSITION = new Vec3();
const ROTATION = new Quat();
const SCALE = new Vec3();

/** What the vehicle controller knows about its wheels (Rapier's controller has this shape). */
export interface WheelSource {
  wheelSuspensionLength(index: number): number | null;
  wheelSteering(index: number): number | null;
  wheelRotation(index: number): number | null;
}

/**
 * The wheels of one vehicle, drawn as one instanced batch (three's `InstancedMesh`, ADR 0010):
 * one 4x4 matrix per wheel in the vehicle's own space, uploaded after every change, bounded by
 * the box around every wheel so the sun's shadow pass keeps them.
 */
export type WheelSet = InstanceBatch;

/**
 * The wheel set of `count` wheels on an application: never frustum culled and casting shadows,
 * as the three version was. Hang its `entity` under the vehicle; `dispose` frees it.
 */
export function createWheelSet(app: AppBase, count: number): WheelSet {
  const device = app.graphicsDevice;
  return InstanceBatch.of(app, wheelMesh().get(device), VERTEX_COLOR_MATERIAL.get(device), {
    name: 'vehicle-wheels',
    cast: true,
    receive: false,
    capacity: count,
  });
}

/**
 * Writes the pose of every wheel into the instanced mesh of a vehicle: from the controller
 * while the player drives, or rolled by `spin` with the springs at rest otherwise.
 *
 * @param restLength Rest length of the springs, 0 for a vehicle without simulated springs.
 * @param spin How far the wheels have rolled, in radians, when there is no controller.
 */
export function poseWheels(
  wheels: WheelSet,
  shape: VehicleShape,
  restLength: number,
  source: WheelSource | undefined,
  spin: number,
): void {
  SCALE.set(shape.wheelWidth, shape.wheelRadius, shape.wheelRadius);
  const mount = shape.wheelRadius + restLength;
  const placements = wheelPlacements(shape);
  wheels.begin();
  for (let index = 0; index < placements.length; index += 1) {
    const wheel = placements[index];
    if (wheel === undefined) continue;
    const length = source?.wheelSuspensionLength(index) ?? restLength;
    POSITION.set(wheel.x, mount - length, wheel.z);
    const steering = source?.wheelSteering(index) ?? 0;
    const roll = source?.wheelRotation(index) ?? spin;
    quatFromEuler(ROTATION, roll, steering, 0, 'YXZ');
    MATRIX.setTRS(POSITION, ROTATION, SCALE);
    wheels.pushMatrix(MATRIX);
  }
  wheels.end();
}

interface WheelsProps {
  readonly shape: VehicleShape;
  readonly wheels: RefObject<WheelSet | null>;
}

/**
 * The wheels of a placeholder vehicle under the parent entity: one instanced draw call that
 * casts shadows and is never frustum culled, as the three version was.
 */
function Wheels({ shape, wheels }: WheelsProps) {
  const { app } = useEngine();
  const parent = useParent();

  useLayoutEffect(() => {
    const set = createWheelSet(app, shape.axles.length * 2);
    parent.addChild(set.entity);
    poseWheels(set, shape, 0, undefined, 0);
    wheels.current = set;
    return () => {
      if (wheels.current === set) wheels.current = null;
      set.dispose();
    };
  }, [app, parent, shape, wheels]);

  return null;
}

export interface VehicleModelProps {
  readonly kind: ToolClass | 'tow';
  /** The wheels, for the frame loop that rolls and steers them. */
  readonly wheels: RefObject<WheelSet | null>;
}

/**
 * A vehicle as the world draws it: its model once the asset batch delivers the file
 * (`ModelSlot`), until then the placeholder body and its wheels, two draw calls in all.
 */
export function VehicleModel({ kind, wheels }: VehicleModelProps) {
  const shape = shapeOf(kind);

  return (
    <ModelSlot id={shape.slot}>
      <MeshEntity
        name="vehicle-body"
        mesh={vehicleBodyMesh(kind)}
        material={VERTEX_COLOR_MATERIAL}
        castShadows
      />
      <Wheels shape={shape} wheels={wheels} />
    </ModelSlot>
  );
}
