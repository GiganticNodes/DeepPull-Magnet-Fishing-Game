import { describe, expect, it } from 'vitest';

import { forwardOf } from '../world-layout.ts';
import {
  CAB_LAYOUTS,
  EXIT_CLIP_SECONDS,
  boardingFrame,
  cameraHandoff,
  clearOfBody,
  createBoardingFrame,
  exitCameraHandoff,
  exitEnd,
  planExit,
  takeCameraHandoff,
  toVehicleFrame,
  toWorld,
} from './boarding.ts';
import { ON_FOOT_CAMERA, exitFeet, exitViewShare, onFootView } from './exit-camera.ts';
import { exitArrival, type ExitSpot } from './exit-placement.ts';

const PICKUP = CAB_LAYOUTS[2];
const PASSENGER = { x: -PICKUP.stand.x, z: PICKUP.stand.z };
/** Where the player stands up at each door: the clip's stand point, clear of the hull (bug 39). */
const DRIVER_OUT = clearOfBody(PICKUP, PICKUP.stand);
const PASSENGER_OUT = clearOfBody(PICKUP, PASSENGER);

describe('getting out never walks around the vehicle', () => {
  it('stands up at the driver door', () => {
    const plan = planExit(PICKUP, 'driver');
    expect(plan.walkSeconds).toBe(0);
    expect(plan.seconds).toBe(EXIT_CLIP_SECONDS);
    expect(exitEnd(plan)).toEqual({ x: DRIVER_OUT.x, z: DRIVER_OUT.z, heading: 0 });
    expect(DRIVER_OUT.x).toBeGreaterThan(PICKUP.stand.x);
    expect(exitEnd(planExit(PICKUP))).toEqual(exitEnd(plan));
  });

  it('stands up at the passenger door after the slide, the root never outside that door', () => {
    const plan = planExit(PICKUP, 'passenger');
    expect(exitEnd(plan)).toEqual({ x: PASSENGER_OUT.x, z: PASSENGER_OUT.z, heading: 0 });
    const frame = createBoardingFrame();
    for (let time = 0; time <= plan.seconds; time += 0.02) {
      boardingFrame(plan, time, frame);
      expect(frame.groundSpeed).toBe(0);
      expect(frame.clip).not.toBe('walk');
      // Inside the cab while sliding, then at the passenger door: never past the body's ends.
      expect(Math.abs(frame.z)).toBeLessThan(PICKUP.halfLength);
      expect(frame.z).toBeGreaterThanOrEqual(PICKUP.stand.z - 1e-9);
    }
  });
});

describe('where the player stands up', () => {
  const then = { x: 10, y: 2, z: -4, heading: 0.7, upright: 1 };

  it('is where the figure stopped, carried along with the vehicle', () => {
    const plan = planExit(PICKUP, 'passenger');
    const at = toWorld(then, PASSENGER.x, PASSENGER.z);
    const spot: ExitSpot = { x: at.x, y: 2.1, z: at.z, heading: then.heading, side: 'passenger' };
    const now = { ...then, x: 10.3, y: 2.05, heading: 0.72 };
    const end = exitEnd(plan);
    const arrival = exitArrival(spot, then, now, end);
    const local = toVehicleFrame(now, arrival.x, arrival.z);
    expect(local.x).toBeCloseTo(PASSENGER_OUT.x, 6);
    expect(local.z).toBeCloseTo(PASSENGER_OUT.z, 6);
    expect(arrival.y).toBeCloseTo(2.15, 6);
    expect(arrival.heading).toBeCloseTo(now.heading + end.heading, 6);
    expect(arrival.side).toBe('passenger');
  });

  it('stays on the roof over the middle of the vehicle', () => {
    const spot: ExitSpot = { x: then.x, y: 4, z: then.z, heading: then.heading, side: 'roof' };
    const plan = planExit(PICKUP, 'climb', { x: 0, z: 0 });
    const arrival = exitArrival(spot, then, then, exitEnd(plan));
    expect(arrival.x).toBeCloseTo(then.x, 6);
    expect(arrival.z).toBeCloseTo(then.z, 6);
    expect(arrival.y).toBe(4);
  });
});

describe('exit camera', () => {
  it('turns from the chase view into the on foot view over the whole sequence', () => {
    const plan = planExit(PICKUP, 'passenger');
    expect(exitViewShare(plan, -1)).toBe(0);
    expect(exitViewShare(plan, 0)).toBe(0);
    expect(exitViewShare(plan, plan.seconds / 2)).toBeCloseTo(0.5, 6);
    expect(exitViewShare(plan, plan.seconds)).toBe(1);
    expect(exitViewShare(plan, plan.seconds + 3)).toBe(1);
    let last = 0;
    for (let time = 0; time <= plan.seconds; time += 0.1) {
      const share = exitViewShare(plan, time);
      expect(share).toBeGreaterThanOrEqual(last);
      last = share;
    }
  });

  it('aims at the spot where the player stands up, from behind it at the on foot distance', () => {
    const plan = planExit(PICKUP, 'passenger', undefined, 0.1);
    const vehicle = { x: 3, y: 1, z: 7, heading: -0.4 };
    const feet = exitFeet(plan, vehicle);
    const local = toVehicleFrame(vehicle, feet.x, feet.z);
    expect(local.x).toBeCloseTo(PASSENGER_OUT.x, 6);
    expect(feet.y).toBeCloseTo(vehicle.y + 0.1, 9);
    const position = { x: 0, y: 0, z: 0 };
    const look = { x: 0, y: 0, z: 0 };
    onFootView(feet, vehicle.heading, position, look);
    expect(look.y).toBeCloseTo(feet.y + ON_FOOT_CAMERA.aimHeight, 6);
    const distance = Math.hypot(position.x - look.x, position.y - look.y, position.z - look.z);
    expect(distance).toBeCloseTo(ON_FOOT_CAMERA.distance, 6);
    // Behind the player, looking along the vehicle's heading.
    const forward = forwardOf(vehicle.heading);
    expect((look.x - position.x) * forward.x + (look.z - position.z) * forward.z).toBeGreaterThan(
      4,
    );
  });

  it('hands the chase view to the on foot camera apart from the view handed the other way', () => {
    Object.assign(cameraHandoff, { at: -Infinity });
    Object.assign(exitCameraHandoff, { at: 20, x: 1, y: 2, z: 3, lookX: 4, lookY: 5, lookZ: 6 });
    const position = { x: 0, y: 0, z: 0 };
    const look = { x: 0, y: 0, z: 0 };
    expect(takeCameraHandoff(20.1, position, look)).toBe(false);
    expect(takeCameraHandoff(20.1, position, look, exitCameraHandoff)).toBe(true);
    expect(position).toEqual({ x: 1, y: 2, z: 3 });
    expect(look).toEqual({ x: 4, y: 5, z: 6 });
    expect(takeCameraHandoff(20.1, position, look, exitCameraHandoff)).toBe(false);
  });
});
