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

import { BACK_PASS_SORT_OFFSET, needsTwoPasses, splitTwoSidedBlend } from './blend-passes.ts';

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

describe('splitTwoSidedBlend', () => {
  it('needs two passes only for blended two sided materials', () => {
    expect(needsTwoPasses(material(true, CULLFACE_NONE))).toBe(true);
    expect(needsTwoPasses(material(true, CULLFACE_BACK))).toBe(false);
    expect(needsTwoPasses(material(false, CULLFACE_NONE))).toBe(false);
    expect(needsTwoPasses(null)).toBe(false);
  });

  it('draws back faces first, then front faces, and keeps other parts as they were', () => {
    const glass = material(true, CULLFACE_NONE);
    const paint = material(false, CULLFACE_BACK);
    const root = renderEntity(paint, glass);
    splitTwoSidedBlend(root);
    const instances = root.render?.meshInstances ?? [];
    expect(instances.map((instance) => instance.material?.cull)).toEqual([
      CULLFACE_BACK,
      CULLFACE_FRONT,
      CULLFACE_BACK,
    ]);
    expect(instances[0]?.material).toBe(paint);
    const [, back, front] = instances;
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
    splitTwoSidedBlend(first);
    splitTwoSidedBlend(second);
    const a = first.render?.meshInstances.map((instance) => instance.material) ?? [];
    const b = second.render?.meshInstances.map((instance) => instance.material) ?? [];
    expect(a).toHaveLength(2);
    expect(a).toEqual(b);
  });
});
