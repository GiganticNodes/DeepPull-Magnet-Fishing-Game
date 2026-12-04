import type { ToolClass } from '@deeppull/game-data';
import type { Entity } from 'playcanvas';
import { useRef, useState, type RefObject } from 'react';

import { useFrame } from '../../engine/host/engine-context.ts';
import { Group } from '../../engine/scene/Group.tsx';
import { useWorldStore } from '../../state/world-store.ts';
import {
  CAB_LAYOUTS,
  boarding,
  boardingFrame,
  createBoardingFrame,
  doorRelease,
  releasedDoor,
  seatedFrame,
} from '../../systems/driving/boarding.ts';
import type { VehicleMachine } from '../../systems/driving/vehicle-step.ts';
import { PlayerModel, type FigureDirection } from '../player/PlayerModel.tsx';
import { DOOR_OPEN_RADIANS, STEERING_WHEEL_RATIO, type VehicleParts } from './vehicle-parts.ts';

// The frame of the sequence, written each frame: one driver exists.
const FRAME = createBoardingFrame();

export interface DriverFigureProps {
  readonly vehicleClass: ToolClass;
  readonly machine: VehicleMachine;
  /** The vehicle's moving parts: the driver's door and the steering wheel. */
  readonly parts: RefObject<VehicleParts | null>;
}

/**
 * The player in the vehicle, in its own frame: walking to the driver's door, getting in while
 * the door swings open and shut, seated at the wheel with the steering wheel turning, and getting
 * out (`systems/driving/boarding.ts`). The on foot figure is hidden meanwhile: the player's
 * mode is `driving` from the moment the player asks to get in until the figure stands outside
 * again. Presentation only.
 */
export function DriverFigure({ vehicleClass, machine, parts }: DriverFigureProps) {
  const figure = useRef<Entity | null>(null);
  // One mutable direction for the figure's frame loop, made once.
  const [direction] = useState<FigureDirection>(() => ({
    active: false,
    clip: 'drive',
    groundSpeed: 0,
    clipTime: -1,
    fade: undefined,
  }));

  useFrame(() => {
    const node = figure.current;
    const plan = boarding.plan;
    const driving = useWorldStore.getState().mode === 'driving';
    const layout = CAB_LAYOUTS[vehicleClass];
    const now = performance.now() / 1_000;
    if (plan !== undefined) {
      boardingFrame(plan, now - boarding.startedAt, FRAME);
    } else {
      seatedFrame(layout, FRAME);
    }
    const shown = driving && FRAME.visible;
    direction.active = shown;
    direction.clip = FRAME.clip;
    direction.groundSpeed = FRAME.groundSpeed;
    direction.clipTime = FRAME.clipTime;
    direction.fade = FRAME.fade;
    if (node !== null) {
      if (node.enabled !== shown) node.enabled = shown;
      node.setLocalPosition(FRAME.x, FRAME.y, FRAME.z);
      node.setLocalEulerAngles(0, (FRAME.heading * 180) / Math.PI, 0);
      // Getting out on the passenger side plays the exit clip mirrored left to right.
      const sign = FRAME.mirrored ? -1 : 1;
      if (node.getLocalScale().x !== sign) node.setLocalScale(sign, 1, 1);
    }
    // The door the sequence moves; a door let go of swings shut on its own.
    const door = plan !== undefined ? FRAME.door : releasedDoor(doorRelease.driver, now);
    const drawn = parts.current;
    drawn?.door?.turn(-door * DOOR_OPEN_RADIANS);
    drawn?.steeringWheel?.turn(machine.steering * STEERING_WHEEL_RATIO);
  });

  return (
    <Group ref={figure} name="driver" visible={false}>
      <PlayerModel fallback={null} direction={direction} />
    </Group>
  );
}
