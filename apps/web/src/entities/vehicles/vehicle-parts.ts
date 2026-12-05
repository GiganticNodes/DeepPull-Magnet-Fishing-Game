import { Quat, type Entity, type GraphNode } from 'playcanvas';

import { quatFromEuler } from '../../engine/math/euler.ts';
import { wheelPlacements, type VehicleShape } from '../../systems/driving/vehicle-specs.ts';
import {
  matchWheelNodes,
  wheelPose,
  type WheelPose,
  type WheelSource,
} from '../../systems/driving/wheel-pose.ts';
import type { VehicleLamps } from './vehicle-lamps.ts';

// Scratch values of the frame loop.
const POSE: WheelPose = { lift: 0, steering: 0, roll: 0 };
const TURN = new Quat();
const ROTATION = new Quat();

/**
 * The moving parts of a drawn vehicle: its wheels, and on a loaded model the nodes the model
 * names for them. The frame loop of the vehicle poses them; nothing here allocates per frame.
 */

/** Wheels that roll, steer, and ride their springs. */
export interface WheelRig {
  /**
   * Poses every wheel: from the controller while the player drives, or rolled by `spin` with the
   * springs at rest otherwise.
   *
   * @param resting Spring length the vehicle rests on, 0 for a vehicle without springs.
   */
  pose(shape: VehicleShape, resting: number, source: WheelSource | undefined, spin: number): void;
}

/** What a vehicle's frame loop moves. */
export interface VehicleParts {
  readonly wheels: WheelRig;
  /** The driver's door of a loaded model, turned on its hinge; undefined without one. */
  readonly door?: NodeHinge | undefined;
  /** The steering wheel of a loaded model, turned about its column; undefined without one. */
  readonly steeringWheel?: NodeHinge | undefined;
  /** The lamps of a loaded model with lamp nodes (`vehicle-lamps.ts`); undefined without them. */
  readonly lamps?: VehicleLamps | undefined;
}

/** The driver's door opens this far, in radians (about 66 degrees). */
export const DOOR_OPEN_RADIANS = 1.15;
/** The steering wheel turns this many times as far as the front wheels steer. */
export const STEERING_WHEEL_RATIO = 1.6;

/**
 * A node of a loaded model that turns about its own local up axis (glTF +Y): the driver's door
 * on its hinge line (`door_driver`), the steering wheel about its column (`steering_wheel`, whose
 * local up axis points at the driver). Positive turns counterclockwise seen from the tip of the
 * axis.
 */
export class NodeHinge {
  private readonly node: GraphNode;
  private readonly rest: Quat;
  private angle = 0;

  constructor(node: GraphNode) {
    this.node = node;
    this.rest = node.getLocalRotation().clone();
  }

  /** The node named `name` under `root`, as a hinge, or undefined when the model lacks it. */
  static find(root: Entity, name: string): NodeHinge | undefined {
    const node = root.findByName(name);
    return node === null ? undefined : new NodeHinge(node);
  }

  /** Turns the node to `angle` radians from its modeled pose. */
  turn(angle: number): void {
    if (angle === this.angle) return;
    this.angle = angle;
    quatFromEuler(TURN, 0, angle, 0, 'YXZ');
    ROTATION.mul2(this.rest, TURN);
    this.node.setLocalRotation(ROTATION);
  }
}

/** A wheel node of a loaded model and the place it was modeled at. */
interface WheelNode {
  readonly node: GraphNode;
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotation: Quat;
}

/** Node names of a model's wheels: `wheel_front_L`, `wheel_middle_R`, and so on. */
const WHEEL_NODE = /^wheel_[a-z]+_[LR]$/;

/**
 * The wheel nodes of a loaded vehicle model (`wheel_<axle>_<L|R>`, pivots on the hubs): each is
 * matched by its place to a wheel of the spec and posed about its own hub.
 */
export class ModelWheels implements WheelRig {
  private readonly nodes: readonly WheelNode[];

  constructor(root: Entity, shape: VehicleShape) {
    const found: GraphNode[] = [];
    root.forEach((node) => {
      if (WHEEL_NODE.test(node.name)) found.push(node);
    });
    const places = found.map((node) => node.getLocalPosition());
    const matched = matchWheelNodes(places, wheelPlacements(shape));
    const nodes: WheelNode[] = [];
    found.forEach((node, at) => {
      const index = matched[at];
      const place = places[at];
      if (index === undefined || place === undefined) return;
      nodes.push({
        node,
        index,
        x: place.x,
        y: place.y,
        z: place.z,
        rotation: node.getLocalRotation().clone(),
      });
    });
    this.nodes = nodes;
  }

  /** How many wheel nodes the model has that stand at a wheel of the spec. */
  get count(): number {
    return this.nodes.length;
  }

  pose(_shape: VehicleShape, resting: number, source: WheelSource | undefined, spin: number): void {
    for (const wheel of this.nodes) {
      wheelPose(wheel.index, resting, source, spin, POSE);
      wheel.node.setLocalPosition(wheel.x, wheel.y + POSE.lift, wheel.z);
      // Steered about the vehicle's up axis, then rolled about the axle (local X).
      quatFromEuler(TURN, POSE.roll, POSE.steering, 0, 'YXZ');
      ROTATION.mul2(wheel.rotation, TURN);
      wheel.node.setLocalRotation(ROTATION);
    }
  }
}
