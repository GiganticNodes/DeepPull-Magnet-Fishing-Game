import { describe, expect, it } from 'vitest';

import {
  TOW_TRUCK,
  VEHICLE_SPECS,
  restingSuspensionLength,
  staticSag,
  wheelMountHeight,
  wheelPlacements,
} from './vehicle-specs.ts';
import { WHEEL_MATCH_METERS, matchWheelNodes, wheelPose, type WheelPose } from './wheel-pose.ts';

const pose = (): WheelPose => ({ lift: 0, steering: 0, roll: 0 });

describe('wheel poses', () => {
  it('stand at the modeled hub at rest and roll by the given spin without a controller', () => {
    expect(wheelPose(0, 0.25, undefined, 1.5, pose())).toEqual({ lift: 0, steering: 0, roll: 1.5 });
  });

  it('follow the controller: a compressed spring lifts the wheel, a long one drops it', () => {
    const source = {
      wheelSuspensionLength: (index: number) => (index === 0 ? 0.15 : 0.3),
      wheelSteering: () => 0.2,
      wheelRotation: () => 3,
    };
    expect(wheelPose(0, 0.22, source, 0, pose()).lift).toBeCloseTo(0.07, 9);
    expect(wheelPose(1, 0.22, source, 0, pose()).lift).toBeCloseTo(-0.08, 9);
    expect(wheelPose(1, 0.22, source, 0, pose())).toMatchObject({ steering: 0.2, roll: 3 });
  });

  it('fall back to the resting spring when the controller does not know a wheel', () => {
    const source = {
      wheelSuspensionLength: () => null,
      wheelSteering: () => null,
      wheelRotation: () => null,
    };
    expect(wheelPose(7, 0.3, source, 0.4, pose())).toEqual({ lift: 0, steering: 0, roll: 0.4 });
  });
});

describe('ride height', () => {
  it('puts the hubs at the wheel radius when every spring carries its share of the weight', () => {
    for (const spec of Object.values(VEHICLE_SPECS)) {
      const sag = staticSag(spec);
      // Rapier's spring force per wheel is stiffness * compression * chassis mass.
      const wheels = spec.axles.length * 2;
      expect(wheels * spec.suspension.stiffness * sag).toBeCloseTo(9.81, 9);
      // At rest the hub hangs one resting spring below the mount: exactly at the radius.
      expect(wheelMountHeight(spec) - restingSuspensionLength(spec)).toBeCloseTo(spec.wheelRadius);
      expect(restingSuspensionLength(spec)).toBeGreaterThan(spec.suspension.travel / 2);
    }
  });
});

describe('wheel nodes', () => {
  it('match the wheel nodes of a model to the controller wheels by place', () => {
    const placements = wheelPlacements(VEHICLE_SPECS[1]);
    // The starter car model's nodes, in the order the file lists them (front L, front R, rear L, rear R).
    const nodes = [
      { x: 0.688, z: 0.965 },
      { x: -0.688, z: 0.965 },
      { x: 0.688, z: -0.908 },
      { x: -0.688, z: -0.908 },
    ];
    expect(matchWheelNodes(nodes, placements)).toEqual([0, 1, 2, 3]);
    expect(matchWheelNodes([...nodes].reverse(), placements)).toEqual([3, 2, 1, 0]);
  });

  it('leave out nodes that stand at no wheel, and give each wheel one node', () => {
    const placements = wheelPlacements(TOW_TRUCK);
    const front = placements[0];
    if (front === undefined) throw new Error('The tow truck has wheels.');
    const nodes = [
      { x: front.x, z: front.z + WHEEL_MATCH_METERS * 2 },
      { x: front.x, z: front.z + 0.01 },
      { x: front.x, z: front.z },
    ];
    expect(matchWheelNodes(nodes, placements)).toEqual([undefined, undefined, 0]);
  });
});
