import { describe, expect, it } from 'vitest';

import { CRASH_MIN_SPEED } from '../driving/crash.ts';
import { roadEdgeDistance } from '../world-layout.ts';
import { createCar } from './car-brain.ts';
import { TRAFFIC_CAR_SPECS } from './car-models.ts';
import { TRAFFIC_SHOULDER_METERS, clearOfTraffic, onCarriageway } from './corridors.ts';
import { createEdgePoint, pointOnEdge, trafficNetwork } from './traffic-network.ts';
import {
  PLAYER_GROUP,
  VEHICLE_GROUP,
  addBox,
  addCars,
  addCircle,
  createObstacleList,
} from './traffic-obstacles.ts';
import {
  CRASH_MAX_SECONDS,
  SETTLE_AFTER_SECONDS,
  boxesOverlap,
  ramSeverity,
  restPose,
  settled,
  type MovingBox,
} from './traffic-physics.ts';

const SEDAN = TRAFFIC_CAR_SPECS['ambient-car-1'];

function box(x: number, z: number, heading: number, vx = 0, vz = 0): MovingBox {
  return { x, z, heading, halfWidth: 0.9, halfLength: 2.2, vx, vz };
}

describe('traffic physics', () => {
  it('rests a car level on flat ground and tilts it on a slope', () => {
    const pose = { y: 0, pitch: 0, roll: 0 };
    restPose(SEDAN, 3, 4, 0.7, () => 2, pose);
    expect(pose.y).toBeCloseTo(2);
    expect(pose.pitch).toBeCloseTo(0);
    expect(pose.roll).toBeCloseTo(0);
    // Ground rising toward +Z: a car facing +Z noses up (pitch negative, nose down positive).
    restPose(SEDAN, 0, 0, 0, (_x, z) => z * 0.1, pose);
    expect(pose.pitch).toBeCloseTo(-Math.atan(0.1), 3);
    expect(pose.roll).toBeCloseTo(0);
    // Ground rising toward +X, the car's left at heading 0: it rolls left side up.
    restPose(SEDAN, 0, 0, 0, (x) => x * 0.1, pose);
    expect(pose.roll).toBeCloseTo(Math.atan(0.1), 3);
    expect(pose.pitch).toBeCloseTo(0);
  });

  it('finds overlapping boxes, turned or not', () => {
    expect(boxesOverlap(box(0, 0, 0), box(1.5, 0, 0))).toBe(true);
    expect(boxesOverlap(box(0, 0, 0), box(2, 0, 0))).toBe(false);
    expect(boxesOverlap(box(0, 0, 0), box(2, 0, 0), 0.15)).toBe(true);
    // A box turned across the other's nose.
    expect(boxesOverlap(box(0, 0, 0), box(0, 3, Math.PI / 2))).toBe(true);
    expect(boxesOverlap(box(0, 0, 0), box(0, 3.4, Math.PI / 2))).toBe(false);
  });

  it('knocks a car loose only for a ram faster than a nudge', () => {
    const step = 1 / 60;
    const car = box(0, 0, Math.PI / 2);
    // The vehicle comes from -Z at 8 m/s, its nose about to touch the car's side.
    const fast = box(0, -0.9 - 2.2 - 0.05, 0, 0, 8);
    expect(ramSeverity(fast, car, step)).toBeGreaterThan(0);
    const nudge = box(0, -0.9 - 2.2 - 0.05, 0, 0, CRASH_MIN_SPEED * 0.8);
    expect(ramSeverity(nudge, car, step)).toBe(0);
    // Far away, or moving away: no ram.
    expect(ramSeverity(box(0, -20, 0, 0, 8), car, step)).toBe(0);
    expect(ramSeverity(box(0, -3.2, 0, 0, -8), car, step)).toBe(0);
    // A car driving away as fast as the vehicle follows is not rammed.
    const ahead = box(0, 0, 0, 0, 8);
    expect(ramSeverity(box(0, -4.5, 0, 0, 8), ahead, step)).toBe(0);
  });

  it('settles a knocked car once it is still, or after the longest crash', () => {
    expect(settled(0, 0, SETTLE_AFTER_SECONDS * 0.5)).toBe(false);
    expect(settled(0.1, 0.1, SETTLE_AFTER_SECONDS)).toBe(true);
    expect(settled(3, 0, SETTLE_AFTER_SECONDS + 1)).toBe(false);
    expect(settled(3, 2, CRASH_MAX_SECONDS)).toBe(true);
  });
});

describe('traffic obstacles', () => {
  it('lists cars as two circles and bodies as rows of circles in their groups', () => {
    const list = createObstacleList(16);
    const car = createCar(2, SEDAN);
    car.active = true;
    car.x = 10;
    car.z = 5;
    car.heading = 0;
    addCars(list, [car, createCar(3, SEDAN)]);
    expect(list.count).toBe(2);
    expect(list.items[0]?.group).toBe(2);
    expect(list.items[0]?.owner).toBe(2);
    expect(list.items[0]?.z).toBeCloseTo(5 + SEDAN.halfLength - SEDAN.halfWidth);
    addCircle(list, 0, 0, 0.5, 1, 'player', PLAYER_GROUP);
    addBox(list, 0, 0, 0, 0.85, 1.95, 0, 'vehicle', VEHICLE_GROUP);
    const vehicle = list.items.slice(3, list.count);
    expect(vehicle.length).toBeGreaterThanOrEqual(2);
    for (const circle of vehicle) {
      expect(circle.group).toBe(VEHICLE_GROUP);
      expect(Math.abs(circle.z) + circle.radius).toBeLessThanOrEqual(1.95 + 1e-9);
    }
    // A full list drops what does not fit.
    const small = createObstacleList(1);
    addBox(small, 0, 0, 0, 0.5, 3, 0, 'vehicle', VEHICLE_GROUP);
    expect(small.count).toBe(1);
  });
});

describe('traffic corridors', () => {
  it('keeps props off the carriageway and its shoulder', () => {
    // The junction lies on the road; a point well beside a road is clear.
    expect(onCarriageway(0, 0)).toBe(true);
    expect(clearOfTraffic(0, 0, 0.2)).toBe(false);
    expect(clearOfTraffic(200, 200, 0.5)).toBe(true);
    // Walking out to the right of a lane: inside the shoulder is not clear, past it is.
    const lane = trafficNetwork().edges[trafficNetwork().lanes[0]?.out ?? 0];
    expect(lane).toBeDefined();
    if (lane === undefined) return;
    const at = pointOnEdge(lane, 60, createEdgePoint());
    const rightX = -Math.cos(at.heading);
    const rightZ = Math.sin(at.heading);
    let meters = 0;
    const edge = () => roadEdgeDistance(at.x + rightX * meters, at.z + rightZ * meters);
    while (edge() < TRAFFIC_SHOULDER_METERS - 0.05) meters += 0.05;
    expect(clearOfTraffic(at.x + rightX * meters, at.z + rightZ * meters, 0.2)).toBe(false);
    while (edge() < TRAFFIC_SHOULDER_METERS + 0.25) meters += 0.05;
    expect(clearOfTraffic(at.x + rightX * meters, at.z + rightZ * meters, 0.2)).toBe(true);
  });
});
