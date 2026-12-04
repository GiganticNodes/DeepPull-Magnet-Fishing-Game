import {
  AppBase,
  AppOptions,
  Entity,
  LAYERID_WORLD,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  SEMANTIC_POSITION,
  StandardMaterial,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { SHADOW_ONLY_LAYER_NAME, shadowOnlyLayer } from '../engine/scene/shadow-layer.ts';
import { LevelSwitch } from './model-levels.ts';
import { OWN_SHADOW_METERS, ShadowProxy, shadowLevelFor } from './shadow-proxy.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function triangle(): Mesh {
  const mesh = new Mesh(device);
  mesh.setVertexStream(SEMANTIC_POSITION, [1, 0, 0, 0, 1, 0, 0, 0, 1], 3);
  mesh.setIndices([0, 1, 2]);
  mesh.update();
  return mesh;
}

/** A car like the pipeline's: `<slot>_LOD0..2` meshes under one root, casting shadows. */
function threeLevelCar(layers?: number[]): Entity {
  const root = new Entity('car');
  const material = new StandardMaterial();
  for (const level of [0, 1, 2]) {
    const node = new Entity(`car_LOD${level}`);
    node.addComponent('render', {
      meshInstances: [new MeshInstance(triangle(), material)],
      castShadows: true,
      ...(layers === undefined ? {} : { layers }),
    });
    root.addChild(node);
  }
  return root;
}

const renders = (root: Entity) => root.findComponents('render');

describe('shadow level', () => {
  it('casts the next coarser level away from the camera', () => {
    expect(shadowLevelFor(0, 3, 30)).toBe(1);
    expect(shadowLevelFor(1, 3, 60)).toBe(2);
  });

  it('casts its own shadow near the camera, at the coarsest level, or when hidden', () => {
    expect(shadowLevelFor(0, 3, OWN_SHADOW_METERS - 0.1)).toBe(-1);
    expect(shadowLevelFor(2, 3, 200)).toBe(-1);
    expect(shadowLevelFor(0, 1, 200)).toBe(-1);
    expect(shadowLevelFor(-1, 3, 200)).toBe(-1);
  });
});

describe('shadow only layer', () => {
  it('is one layer of the composition that no camera draws by default', () => {
    const layer = shadowOnlyLayer(app);
    expect(shadowOnlyLayer(app)).toBe(layer);
    expect(layer.name).toBe(SHADOW_ONLY_LAYER_NAME);
    expect(app.scene.layers.layerList).toContain(layer);
    expect(layer.id).not.toBe(LAYERID_WORLD);
  });
});

describe('ShadowProxy', () => {
  it('hands the shadow to a coarser copy away from the camera and takes it back near', () => {
    const layer = shadowOnlyLayer(app);
    const model = threeLevelCar();
    const proxy = threeLevelCar([layer.id]);
    app.root.addChild(model);
    app.root.addChild(proxy);
    const levels = new LevelSwitch(model);
    const shadow = new ShadowProxy(model, proxy);
    const casting = () => renders(model).map((render) => render.castShadows);
    const proxyShown = () => proxy.children.map((child) => child.enabled);
    expect(proxy.enabled).toBe(false);

    // Far: the model shows its finest level and casts nothing; the proxy casts level 1.
    levels.show(0);
    shadow.update(levels.current, levels.count, 30);
    expect(shadow.current).toBe(1);
    expect(casting()).toEqual([false, false, false]);
    expect(proxy.enabled).toBe(true);
    expect(proxyShown()).toEqual([false, true, false]);
    expect(renders(proxy).every((render) => render.layers.includes(layer.id))).toBe(true);
    expect(layer.shadowCasters).toContain(renders(proxy)[1]?.meshInstances[0]);
    // Not on the world layer that the cameras draw.
    const world = app.scene.layers.getLayerById(LAYERID_WORLD);
    expect(world?.meshInstances).not.toContain(renders(proxy)[1]?.meshInstances[0]);
    expect(world?.shadowCasters).not.toContain(renders(model)[0]?.meshInstances[0]);

    // Near: the model casts its own shadow again.
    shadow.update(levels.current, levels.count, 5);
    expect(shadow.current).toBe(-1);
    expect(casting()).toEqual([true, true, true]);
    expect(proxy.enabled).toBe(false);

    // At its coarsest level the model casts its own shadow, however far.
    levels.show(2);
    shadow.update(levels.current, levels.count, 300);
    expect(shadow.current).toBe(-1);
    expect(casting()).toEqual([true, true, true]);

    shadow.destroy();
    model.destroy();
  });
});
