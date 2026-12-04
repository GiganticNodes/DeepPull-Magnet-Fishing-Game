import {
  AppBase,
  AppOptions,
  BLEND_NONE,
  BLEND_NORMAL,
  BoxGeometry,
  CULLFACE_BACK,
  CULLFACE_FRONT,
  CULLFACE_NONE,
  Entity,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  StandardMaterial,
  Vec3,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import {
  BACK_PASS_SORT_OFFSET,
  SOLID_ALPHA,
  isBlended,
  needsTwoPasses,
  splitBlendPasses,
} from './blend-passes.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function material(blended: boolean, cull: number): StandardMaterial {
  const made = new StandardMaterial();
  made.blendType = blended ? BLEND_NORMAL : BLEND_NONE;
  made.cull = cull;
  made.update();
  return made;
}

function renderEntity(...materials: StandardMaterial[]): Entity {
  const mesh = Mesh.fromGeometry(device, new BoxGeometry());
  const entity = new Entity('model', app);
  entity.addComponent('render', {
    meshInstances: materials.map((each) => new MeshInstance(mesh, each)),
  });
  return entity;
}

describe('splitBlendPasses', () => {
  it('needs two passes only for blended two sided materials', () => {
    expect(needsTwoPasses(material(true, CULLFACE_NONE))).toBe(true);
    expect(needsTwoPasses(material(true, CULLFACE_BACK))).toBe(false);
    expect(needsTwoPasses(material(false, CULLFACE_NONE))).toBe(false);
    expect(needsTwoPasses(null)).toBe(false);
  });

  it('draws the solid texels first, then back faces, then front faces', () => {
    const glass = material(true, CULLFACE_NONE);
    const paint = material(false, CULLFACE_BACK);
    const root = renderEntity(paint, glass);
    splitBlendPasses(root);
    const instances = root.render?.meshInstances ?? [];
    expect(instances.map((instance) => instance.material?.cull)).toEqual([
      CULLFACE_BACK,
      CULLFACE_NONE,
      CULLFACE_FRONT,
      CULLFACE_BACK,
    ]);
    expect(instances[0]?.material).toBe(paint);
    const [, solid, back, front] = instances;
    if (solid?.material == null) throw new Error('No solid pass.');
    expect(solid.material.blendType).toBe(BLEND_NONE);
    expect(solid.material.depthWrite).toBe(true);
    expect(solid.material.alphaTest).toBe(SOLID_ALPHA);
    if (back === undefined || front === undefined) throw new Error('No passes.');
    expect(back.material?.blendType).toBe(BLEND_NORMAL);
    expect(front.material?.blendType).toBe(BLEND_NORMAL);

    // Back to front sorting draws the larger distance first: the back pass of the same mesh.
    const sort = back.calculateSortDistance;
    if (sort === null) throw new Error('The back pass has no sort distance.');
    const camera = new Vec3(0, 0, 10);
    const forward = new Vec3(0, 0, -1);
    const plain = back.aabb.center.clone().sub(camera).dot(forward);
    expect(sort(back, camera, forward)).toBeCloseTo(plain + BACK_PASS_SORT_OFFSET, 9);
    expect(front.calculateSortDistance).toBeNull();
  });

  it('shares the pass materials between placements of one model', () => {
    const glass = material(true, CULLFACE_NONE);
    const first = renderEntity(glass);
    const second = renderEntity(glass);
    splitBlendPasses(first);
    splitBlendPasses(second);
    const a = first.render?.meshInstances.map((instance) => instance.material) ?? [];
    const b = second.render?.meshInstances.map((instance) => instance.material) ?? [];
    expect(a).toHaveLength(3);
    expect(a).toEqual(b);
  });

  it('gives a one sided blended material a solid pass and keeps its blend', () => {
    const glass = material(true, CULLFACE_BACK);
    const root = renderEntity(glass);
    splitBlendPasses(root);
    const instances = root.render?.meshInstances ?? [];
    expect(instances).toHaveLength(2);
    expect(instances[0]?.material?.blendType).toBe(BLEND_NONE);
    expect(instances[0]?.material?.depthWrite).toBe(true);
    expect(instances[1]?.material).toBe(glass);
  });

  it('counts only blended materials as blended', () => {
    expect(isBlended(material(true, CULLFACE_BACK))).toBe(true);
    expect(isBlended(material(false, CULLFACE_NONE))).toBe(false);
    expect(isBlended(null)).toBe(false);
  });
});
