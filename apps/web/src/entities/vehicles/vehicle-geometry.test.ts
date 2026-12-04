import { AppBase, AppOptions, NullGraphicsDevice, RenderComponentSystem } from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { linearColor } from '../../engine/math/color.ts';
import { WORLD_COLORS } from '../../scenes/shared/materials.ts';
import { TOW_TRUCK, VEHICLE_SPECS, wheelPlacements } from '../../systems/driving/vehicle-specs.ts';
import { meshFromArrays } from '../../engine/scene/mesh-data.ts';
import { createWheelSet, poseWheels } from './VehicleModel.tsx';
import { vehicleBodyData, wheelData, type MeshData } from './vehicle-geometry.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Wheel sets are entities: an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function vertex(values: Float32Array, index: number): readonly [number, number, number] {
  return [values[index * 3] ?? 0, values[index * 3 + 1] ?? 0, values[index * 3 + 2] ?? 0];
}

/** For every triangle: whether its winding (counter clockwise is the front) agrees with its normals. */
function windingAgrees(data: MeshData): boolean {
  for (let triangle = 0; triangle < data.indices.length; triangle += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => data.indices[triangle + corner] ?? 0);
    const pa = vertex(data.positions, a ?? 0);
    const pb = vertex(data.positions, b ?? 0);
    const pc = vertex(data.positions, c ?? 0);
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const cross = [
      (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
      (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
      (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
    ];
    const normal = vertex(data.normals, a ?? 0);
    const dot =
      (cross[0] ?? 0) * normal[0] + (cross[1] ?? 0) * normal[1] + (cross[2] ?? 0) * normal[2];
    // Degenerate triangles (none expected) would show as zero.
    if (!(dot > 0)) return false;
  }
  return true;
}

describe('placeholder vehicle meshes', () => {
  it('wind every triangle of every body and of the wheel toward its normal', () => {
    for (const kind of [1, 2, 3, 4, 'tow'] as const) {
      expect(windingAgrees(vehicleBodyData(kind)), String(kind)).toBe(true);
    }
    expect(windingAgrees(wheelData())).toBe(true);
  });

  it('color the vertices in linear light, opaque', () => {
    const data = vehicleBodyData(1);
    const [r, g, b] = linearColor(WORLD_COLORS.vehicles[0]);
    // The first part of the starter car is its body.
    expect(data.colors[0]).toBeCloseTo(r, 6);
    expect(data.colors[1]).toBeCloseTo(g, 6);
    expect(data.colors[2]).toBeCloseTo(b, 6);
    expect(data.colors[3]).toBe(1);
    expect(data.colors.length / 4).toBe(data.positions.length / 3);
  });

  it('build the wheel as a tire of radius 1 and a wider hub along X, normals pointing out', () => {
    const data = wheelData();
    let maxX = 0;
    for (let index = 0; index < data.positions.length / 3; index += 1) {
      const [x, y, z] = vertex(data.positions, index);
      const [nx, ny, nz] = vertex(data.normals, index);
      maxX = Math.max(maxX, Math.abs(x));
      expect(Math.hypot(y, z)).toBeLessThanOrEqual(1 + 1e-6);
      // The side faces away from the axle, a cap away from the middle.
      expect(nx * x + ny * y + nz * z).toBeGreaterThan(0);
    }
    expect(maxX).toBeCloseTo(0.53, 6);
  });

  it('turn into PlayCanvas meshes with bounds around the vehicle', () => {
    const mesh = meshFromArrays(device, vehicleBodyData(1));
    const { center, halfExtents } = mesh.aabb;
    expect(Math.abs(center.x)).toBeLessThan(1e-6);
    expect(halfExtents.z * 2).toBeGreaterThan(VEHICLE_SPECS[1].length * 0.9);
    expect(halfExtents.z * 2).toBeLessThan(VEHICLE_SPECS[1].length * 1.1);
  });
});

describe('wheel poses', () => {
  it('stand every wheel at its place, scaled to the wheel, the springs at rest', () => {
    const shape = VEHICLE_SPECS[2];
    const wheels = wheelPlacements(shape);
    const set = createWheelSet(app, wheels.length);
    poseWheels(set, shape, shape.suspension.restLength, undefined, 0);
    wheels.forEach((wheel, index) => {
      const m = set.matrices.subarray(index * 16, index * 16 + 16);
      // Column major, as three's and PlayCanvas's matrices are: the translation is the last column.
      expect(m[12]).toBeCloseTo(wheel.x, 6);
      expect(m[13]).toBeCloseTo(shape.wheelRadius, 6);
      expect(m[14]).toBeCloseTo(wheel.z, 6);
      expect(m[0]).toBeCloseTo(shape.wheelWidth, 6);
      expect(m[5]).toBeCloseTo(shape.wheelRadius, 6);
      expect(m[10]).toBeCloseTo(shape.wheelRadius, 6);
    });
  });

  it('take the spring length, the steering, and the roll from the controller', () => {
    const shape = TOW_TRUCK;
    const set = createWheelSet(app, wheelPlacements(shape).length);
    const source = {
      wheelSuspensionLength: () => 0.1,
      wheelSteering: () => Math.PI / 2,
      wheelRotation: () => 0,
    };
    poseWheels(set, shape, 0.3, source, 0);
    // Spring of 0.1 below a mount at radius + rest length.
    expect(set.matrices[13]).toBeCloseTo(shape.wheelRadius + 0.3 - 0.1, 6);
    // A quarter turn of steering about Y carries the axle (local X) onto -Z.
    expect(set.matrices[0]).toBeCloseTo(0, 6);
    expect(set.matrices[2]).toBeCloseTo(-shape.wheelWidth, 6);
  });
});
