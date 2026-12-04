import {
  AppBase,
  AppOptions,
  BLEND_NONE,
  BLEND_NORMAL,
  BoxGeometry,
  CULLFACE_BACK,
  CULLFACE_FRONT,
  CULLFACE_NONE,
  Texture,
  Mat4,
  Mesh,
  NullGraphicsDevice,
  Quat,
  RenderComponentSystem,
  StandardMaterial,
  Vec3,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { SOLID_ALPHA, backPassDistance } from './blend-passes.ts';
import { InstanceBatch } from './instance-batch.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function unitBox(): Mesh {
  const mesh = Mesh.fromGeometry(device, new BoxGeometry());
  mesh.incRefCount();
  return mesh;
}

describe('instance batches', () => {
  it('draw the copies pushed since the last begin, and grow when they do not fit', () => {
    const mesh = unitBox();
    const batch = InstanceBatch.of(app, mesh, new StandardMaterial(), {
      cast: true,
      receive: false,
      capacity: 2,
    });
    expect(batch.entity.render?.castShadows).toBe(true);
    expect(batch.entity.render?.receiveShadows).toBe(false);
    batch.begin();
    for (let index = 0; index < 5; index += 1) batch.push(index, 0, 0, 0, 1, 1, 1);
    batch.end();
    expect(batch.size).toBe(5);
    const instance = batch.entity.render?.meshInstances[0];
    expect(instance?.instancingCount).toBe(5);
    expect(instance?.cull).toBe(false);
    batch.begin();
    batch.end();
    expect(batch.size).toBe(0);
    batch.dispose();
    // The batch never destroys the mesh it draws.
    expect(mesh.vertexBuffer).not.toBeNull();
  });

  it('bound every copy, so a light with shadow bounds keeps them as casters', () => {
    const batch = InstanceBatch.of(app, unitBox(), new StandardMaterial(), {
      cast: true,
      receive: false,
    });
    batch.begin();
    batch.push(100, 0, -40, 0, 1, 1, 1);
    batch.push(140, 2, -20, 0.5, 2, 2, 2);
    batch.end();
    const aabb = batch.entity.render?.meshInstances[0]?.aabb;
    // The unit cube reaches its corner, sqrt(3) / 2, around each copy, times its scale.
    const reach = Math.sqrt(3) / 2;
    expect(aabb?.getMin().x).toBeCloseTo(100 - reach);
    expect(aabb?.getMax().x).toBeCloseTo(140 + 2 * reach);
    expect(aabb?.getMin().y).toBeCloseTo(-reach);
    expect(aabb?.getMax().y).toBeCloseTo(2 + 2 * reach);
    expect(aabb?.getMin().z).toBeCloseTo(-40 - reach);
    expect(aabb?.getMax().z).toBeCloseTo(-20 + 2 * reach);
    batch.dispose();
  });

  it('draw every part with the same copies, bounded by their transformed boxes, and cull', () => {
    const batch = new InstanceBatch(
      app,
      [
        { mesh: unitBox(), material: new StandardMaterial() },
        { mesh: unitBox(), material: new StandardMaterial() },
      ],
      { cast: false, receive: true, cull: true },
    );
    const matrix = new Mat4().setTRS(new Vec3(10, 0, 0), new Quat(), new Vec3(2, 1, 1));
    batch.begin();
    batch.pushMatrix(matrix);
    batch.end();
    const instances = batch.entity.render?.meshInstances ?? [];
    expect(instances).toHaveLength(2);
    for (const instance of instances) {
      expect(instance.instancingCount).toBe(1);
      expect(instance.cull).toBe(true);
      expect(instance.aabb.getMin().x).toBeCloseTo(9);
      expect(instance.aabb.getMax().x).toBeCloseTo(11);
      expect(instance.aabb.halfExtents.y).toBeCloseTo(0.5);
    }
    expect(Array.from(batch.matrices.subarray(0, 16))).toEqual(Array.from(matrix.data));
    batch.dispose();
  });

  it('draw a blended two sided part (a parked car) solid first, then back and front faces', () => {
    // The pipeline's hero material as the glTF parser makes it: glass alpha in the albedo.
    const hero = new StandardMaterial();
    hero.blendType = BLEND_NORMAL;
    hero.depthWrite = false;
    hero.cull = CULLFACE_NONE;
    hero.opacityMap = new Texture(device, { width: 1, height: 1 });
    hero.update();
    const batch = InstanceBatch.of(app, unitBox(), hero, { cast: true, receive: true, cull: true });
    batch.begin();
    batch.push(3, 0, 0, 0, 1, 1, 1);
    batch.end();
    const instances = batch.entity.render?.meshInstances ?? [];
    expect(instances).toHaveLength(3);
    const [solid, back, front] = instances;
    if (solid === undefined || back === undefined || front === undefined) {
      throw new Error('Missing passes.');
    }
    expect(solid.material?.blendType).toBe(BLEND_NONE);
    expect(solid.material?.depthWrite).toBe(true);
    expect(solid.material?.alphaTest).toBe(SOLID_ALPHA);
    expect(back.material?.cull).toBe(CULLFACE_FRONT);
    expect(back.calculateSortDistance).toBe(backPassDistance);
    expect(front.material?.cull).toBe(CULLFACE_BACK);
    expect(front.calculateSortDistance).toBeNull();
    for (const instance of instances) {
      expect(instance.instancingCount).toBe(1);
      expect(instance.aabb.center.x).toBeCloseTo(3);
    }
    batch.dispose();
  });

  it('keep an opaque part and a plain glass pane of one opacity in one pass', () => {
    const pane = new StandardMaterial();
    pane.blendType = BLEND_NORMAL;
    pane.opacity = 0.4;
    pane.update();
    const batch = new InstanceBatch(
      app,
      [
        { mesh: unitBox(), material: new StandardMaterial() },
        { mesh: unitBox(), material: pane },
      ],
      { cast: false, receive: false },
    );
    const materials = batch.entity.render?.meshInstances.map((instance) => instance.material);
    expect(materials).toHaveLength(2);
    expect(materials?.[1]).toBe(pane);
    batch.dispose();
  });
});
