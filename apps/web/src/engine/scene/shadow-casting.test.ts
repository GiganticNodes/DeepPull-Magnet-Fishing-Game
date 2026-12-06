import {
  AppBase,
  AppOptions,
  BoxGeometry,
  Entity,
  LAYERID_WORLD,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  StandardMaterial,
  type RenderComponent,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { setShadowCasting } from './shadow-casting.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

const world = () => {
  const layer = app.scene.layers.getLayerById(LAYERID_WORLD);
  if (layer === null) throw new Error('No world layer.');
  return layer;
};

/** A model with two levels under one root, as a glTF with LOD nodes loads. */
function levels(): { root: Entity; renders: RenderComponent[]; instances: MeshInstance[][] } {
  const mesh = Mesh.fromGeometry(device, new BoxGeometry());
  const root = new Entity('car', app);
  const renders: RenderComponent[] = [];
  const instances: MeshInstance[][] = [];
  for (const name of ['car_LOD0', 'car_LOD1']) {
    const level = new Entity(name, app);
    const made = [new MeshInstance(mesh, new StandardMaterial())];
    level.addComponent('render', { meshInstances: made, castShadows: false });
    root.addChild(level);
    const render = level.render;
    if (render === undefined) throw new Error('No render component.');
    renders.push(render);
    instances.push(made);
  }
  app.root.addChild(root);
  return { root, renders, instances };
}

/** The entry at `index`, which the test built. */
function at<T>(list: readonly T[], index: number): T {
  const entry = list[index];
  if (entry === undefined) throw new Error(`Nothing at ${String(index)}.`);
  return entry;
}

const casts = (made: readonly MeshInstance[]) =>
  made.every((instance) => world().shadowCastersSet.has(instance));
const castsNone = (made: readonly MeshInstance[]) =>
  made.every((instance) => !world().shadowCastersSet.has(instance));

describe('setShadowCasting', () => {
  it('makes a drawn component cast and stop casting', () => {
    const { root, renders, instances } = levels();
    setShadowCasting(at(renders, 0), true);
    expect(casts(at(instances, 0))).toBe(true);
    setShadowCasting(at(renders, 0), false);
    expect(castsNone(at(instances, 0))).toBe(true);
    root.destroy();
  });

  it('never lets a level switched off cast, as the plain setter does', () => {
    const { root, renders, instances } = levels();
    const hidden = at(renders, 1).entity;
    hidden.enabled = false;
    // The engine's own setter puts the hidden level in the shadow pass.
    at(renders, 1).castShadows = true;
    expect(casts(at(instances, 1))).toBe(true);
    at(renders, 1).castShadows = false;
    setShadowCasting(at(renders, 1), true);
    expect(at(renders, 1).castShadows).toBe(true);
    expect(castsNone(at(instances, 1))).toBe(true);
    // Shown again, it casts as it was told to.
    hidden.enabled = true;
    expect(casts(at(instances, 1))).toBe(true);
    root.destroy();
  });

  it('keeps a model put away out of the shadow pass', () => {
    const { root, renders, instances } = levels();
    root.enabled = false;
    for (const render of renders) setShadowCasting(render, true);
    expect(instances.every(castsNone)).toBe(true);
    root.enabled = true;
    expect(instances.every(casts)).toBe(true);
    root.destroy();
  });
});
