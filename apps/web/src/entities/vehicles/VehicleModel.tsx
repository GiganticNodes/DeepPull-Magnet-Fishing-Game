import type { ToolClass } from '@deeppull/game-data';
import { useParent } from '@playcanvas/react/hooks';
import {
  BUFFER_DYNAMIC,
  Entity,
  Mat4,
  MeshInstance,
  Quat,
  Vec3,
  VertexBuffer,
  VertexFormat,
  type GraphicsDevice,
} from 'playcanvas';
import { useLayoutEffect, type RefObject } from 'react';

import { ModelSlot } from '../../assets/ModelSlot.tsx';
import { useEngine } from '../../engine/host/engine-context.ts';
import { quatFromEuler } from '../../engine/math/euler.ts';
import { MeshEntity } from '../../engine/scene/Group.tsx';
import { VERTEX_COLOR_MATERIAL } from '../../scenes/shared/materials.ts';
import { wheelPlacements, type VehicleShape } from '../../systems/driving/vehicle-specs.ts';
import { shapeOf, vehicleBodyMesh, wheelMesh } from './vehicle-geometry.ts';

// Scratch values for the wheel matrices: nothing here allocates per frame.
const MATRIX = new Mat4();
const POSITION = new Vec3();
const ROTATION = new Quat();
const SCALE = new Vec3();

/** Floats of one wheel's matrix in the instance buffer. */
const MATRIX_FLOATS = 16;

/** What the vehicle controller knows about its wheels (Rapier's controller has this shape). */
export interface WheelSource {
  wheelSuspensionLength(index: number): number | null;
  wheelSteering(index: number): number | null;
  wheelRotation(index: number): number | null;
}

/**
 * The wheels of one vehicle, drawn as one instanced mesh (three's `InstancedMesh`, ADR 0010):
 * one 4x4 matrix per wheel in the vehicle's own space, uploaded after every change.
 */
export interface WheelSet {
  readonly matrices: Float32Array;
  readonly buffer: VertexBuffer;
}

/** A wheel set of `count` wheels on a graphics device, every matrix zero until posed. */
export function createWheelSet(device: GraphicsDevice, count: number): WheelSet {
  const matrices = new Float32Array(count * MATRIX_FLOATS);
  const buffer = new VertexBuffer(device, VertexFormat.getDefaultInstancingFormat(device), count, {
    usage: BUFFER_DYNAMIC,
    data: matrices,
  });
  return { matrices, buffer };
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
  for (let index = 0; index < placements.length; index += 1) {
    const wheel = placements[index];
    if (wheel === undefined) continue;
    const length = source?.wheelSuspensionLength(index) ?? restLength;
    POSITION.set(wheel.x, mount - length, wheel.z);
    const steering = source?.wheelSteering(index) ?? 0;
    const roll = source?.wheelRotation(index) ?? spin;
    quatFromEuler(ROTATION, roll, steering, 0, 'YXZ');
    MATRIX.setTRS(POSITION, ROTATION, SCALE);
    wheels.matrices.set(MATRIX.data, index * MATRIX_FLOATS);
  }
  wheels.buffer.setData(wheels.matrices);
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
    const device = app.graphicsDevice;
    const count = shape.axles.length * 2;
    const set = createWheelSet(device, count);
    const instance = new MeshInstance(wheelMesh().get(device), VERTEX_COLOR_MATERIAL);
    instance.setInstancing(set.buffer, false);
    instance.instancingCount = count;
    const entity = new Entity('vehicle-wheels', app);
    entity.addComponent('render', {
      meshInstances: [instance],
      castShadows: true,
      receiveShadows: false,
    });
    parent.addChild(entity);
    poseWheels(set, shape, 0, undefined, 0);
    wheels.current = set;
    return () => {
      if (wheels.current === set) wheels.current = null;
      parent.removeChild(entity);
      entity.destroy();
      set.buffer.destroy();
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
