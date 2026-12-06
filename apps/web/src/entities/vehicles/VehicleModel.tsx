import type { ToolClass } from '@deeppull/game-data';
import { useParent } from '@playcanvas/react/hooks';
import { Mat4, Quat, Vec3, type AppBase, type Entity } from 'playcanvas';
import { useCallback, useLayoutEffect, type RefObject } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { InstanceBatch } from '../../engine/scene/instance-batch.ts';
import { useVehicleDressing } from '../cosmetics/use-cosmetics.ts';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { wheelPlacements, type VehicleShape } from '../../systems/driving/vehicle-specs.ts';
import { wheelPose, type WheelPose, type WheelSource } from '../../systems/driving/wheel-pose.ts';
import { shapeOf, vehicleBodyMesh, wheelMesh } from './vehicle-geometry.ts';
import { VehicleLamps } from './vehicle-lamps.ts';
import { ModelWheels, NodeHinge, type VehicleParts, type WheelRig } from './vehicle-parts.ts';

// Scratch values for the wheel matrices: nothing here allocates per frame.
const MATRIX = new Mat4();
const POSITION = new Vec3();
const ROTATION = new Quat();
const SCALE = new Vec3();
const POSE: WheelPose = { lift: 0, steering: 0, roll: 0 };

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
 * Writes the pose of every wheel into the instanced mesh of a placeholder vehicle: from the
 * controller while the player drives, or rolled by `spin` with the springs at rest otherwise
 * (`wheelPose`). The hubs stand at the wheel radius with the springs at `resting`.
 *
 * @param resting Spring length the vehicle rests on, 0 for a vehicle without simulated springs.
 * @param spin How far the wheels have rolled, in radians, when there is no controller.
 */
export function poseWheels(
  wheels: WheelSet,
  shape: VehicleShape,
  resting: number,
  source: WheelSource | undefined,
  spin: number,
): void {
  SCALE.set(shape.wheelWidth, shape.wheelRadius, shape.wheelRadius);
  const placements = wheelPlacements(shape);
  wheels.begin();
  for (let index = 0; index < placements.length; index += 1) {
    const wheel = placements[index];
    if (wheel === undefined) continue;
    wheelPose(index, resting, source, spin, POSE);
    POSITION.set(wheel.x, shape.wheelRadius + POSE.lift, wheel.z);
    quatFromEuler(ROTATION, POSE.roll, POSE.steering, 0, 'YXZ');
    MATRIX.setTRS(POSITION, ROTATION, SCALE);
    wheels.pushMatrix(MATRIX);
  }
  wheels.end();
}

/** The instanced wheels of a placeholder vehicle as a wheel rig. */
class PlaceholderWheels implements WheelRig {
  private readonly set: WheelSet;

  constructor(set: WheelSet) {
    this.set = set;
  }

  pose(shape: VehicleShape, resting: number, source: WheelSource | undefined, spin: number): void {
    poseWheels(this.set, shape, resting, source, spin);
  }
}

interface WheelsProps {
  readonly shape: VehicleShape;
  readonly parts: RefObject<VehicleParts | null>;
}

/**
 * The wheels of a placeholder vehicle under the parent entity: one instanced draw call that
 * casts shadows and is never frustum culled, as the three version was.
 */
function Wheels({ shape, parts }: WheelsProps) {
  const { app } = useEngine();
  const parent = useParent();

  useLayoutEffect(() => {
    const set = createWheelSet(app, shape.axles.length * 2);
    parent.addChild(set.entity);
    poseWheels(set, shape, 0, undefined, 0);
    const placeholder: VehicleParts = { wheels: new PlaceholderWheels(set) };
    parts.current = placeholder;
    return () => {
      if (parts.current === placeholder) parts.current = null;
      set.dispose();
    };
  }, [app, parent, shape, parts]);

  return null;
}

export interface VehicleModelProps {
  readonly kind: ToolClass | 'tow';
  /** The moving parts (wheels, door, steering wheel), for the frame loop that moves them. */
  readonly parts: RefObject<VehicleParts | null>;
}

/**
 * A vehicle as the world draws it: its model once the asset batch delivers the file
 * (`ModelSlot`), with the model's own wheel nodes rolled and steered, until then the
 * placeholder body and its instanced wheels, two draw calls in all.
 */
export function VehicleModel({ kind, parts }: VehicleModelProps) {
  const shape = shapeOf(kind);
  const { app } = useEngine();
  // The player's paint and sticker (PRD 8.18); the tow truck wears none.
  const dress = useVehicleDressing(kind === 'tow' ? undefined : kind);
  const place = useCallback(
    (root: Entity) => {
      const undress = dress(root);
      const placed: VehicleParts = {
        wheels: new ModelWheels(root, shape),
        door: NodeHinge.find(root, 'door_driver'),
        steeringWheel: NodeHinge.find(root, 'steering_wheel'),
        lamps: VehicleLamps.find(app, root),
      };
      parts.current = placed;
      return () => {
        if (parts.current === placed) parts.current = null;
        placed.lamps?.dispose();
        undress();
      };
    },
    [app, shape, parts, dress],
  );

  return (
    // The model casts its shadow like the placeholder body: without it the seated driver's
    // figure cast the only shadow, a person on the ground beside the car.
    <ModelSlot id={shape.slot} castShadows coarseShadows onPlace={place}>
      <MeshEntity
        name="vehicle-body"
        mesh={vehicleBodyMesh(kind)}
        material={VERTEX_COLOR_MATERIAL}
        castShadows
      />
      <Wheels shape={shape} parts={parts} />
    </ModelSlot>
  );
}
