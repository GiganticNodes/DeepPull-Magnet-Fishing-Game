import {
  AppBase,
  AppOptions,
  BLEND_NORMAL,
  BoxGeometry,
  CULLFACE_NONE,
  Color,
  Entity,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  RenderComponentSystem,
  StandardMaterial,
  Texture,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { splitBlendPasses } from '../../engine/scene/blend-passes.ts';
import type { LoadedTextureSet } from './cosmetic-texture-cache.ts';
import { MaterialSwap, SKIN_GLOW_INTENSITY, textureRemap } from './material-swap.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function texture(name: string): Texture {
  return new Texture(device, { name, width: 4, height: 4 });
}

/** A model's own maps, packed as the pipeline packs them: one ORM for AO, gloss, and metal. */
function ownMaps() {
  return { albedo: texture('own-albedo'), normal: texture('own-normal'), orm: texture('own-orm') };
}

function hero(maps: ReturnType<typeof ownMaps>, name: string, blended = false): StandardMaterial {
  const material = new StandardMaterial();
  material.name = name;
  material.diffuseMap = maps.albedo;
  material.normalMap = maps.normal;
  material.aoMap = maps.orm;
  material.glossMap = maps.orm;
  material.metalnessMap = maps.orm;
  if (blended) {
    material.opacityMap = maps.albedo;
    material.blendType = BLEND_NORMAL;
    // Two sided glass, as the vehicle models carry it.
    material.cull = CULLFACE_NONE;
  }
  material.update();
  return material;
}

function cosmeticSet(emissive = false): LoadedTextureSet {
  return {
    albedo: texture('set-albedo'),
    normal: texture('set-normal'),
    orm: texture('set-orm'),
    emissive: emissive ? texture('set-emissive') : undefined,
  };
}

/** A placed vehicle: body with opaque and glass materials, and a lamp lens under `lamp_head`. */
function vehicle(maps: ReturnType<typeof ownMaps>) {
  const mesh = Mesh.fromGeometry(device, new BoxGeometry());
  const root = new Entity('model', app);
  const body = new Entity('body_LOD0', app);
  const opaque = hero(maps, 'car_hero_opaque');
  const glass = hero(maps, 'car_hero', true);
  body.addComponent('render', {
    meshInstances: [new MeshInstance(mesh, opaque), new MeshInstance(mesh, glass)],
  });
  root.addChild(body);
  const lamp = new Entity('lamp_head', app);
  const lens = new Entity('lamp_head_LOD0', app);
  const lensMaterial = hero(maps, 'car_hero-lamp_head');
  lens.addComponent('render', { meshInstances: [new MeshInstance(mesh, lensMaterial)] });
  lamp.addChild(lens);
  root.addChild(lamp);
  splitBlendPasses(root);
  return { root, body, lens, opaque, glass, lensMaterial };
}

function materialsOf(entity: Entity): StandardMaterial[] {
  const render = entity.render;
  if (render === undefined) return [];
  return render.meshInstances.map((instance) => instance.material as StandardMaterial);
}

const isLamp = (node: { name: string }) => node.name.startsWith('lamp_');

describe('material swap', () => {
  it("maps the model's own albedo, normal, and ORM to the cosmetic set", () => {
    const maps = ownMaps();
    const { root } = vehicle(maps);
    const set = cosmeticSet();
    const remap = textureRemap(root, set, isLamp);
    expect(remap?.get(maps.albedo)).toBe(set.albedo);
    expect(remap?.get(maps.normal)).toBe(set.normal);
    expect(remap?.get(maps.orm)).toBe(set.orm);
  });

  it('paints every pass of the body, keeps the lamps, and restores the model', () => {
    const maps = ownMaps();
    const { root, body, lens, lensMaterial } = vehicle(maps);
    const before = materialsOf(body);
    const set = cosmeticSet();
    const remap = textureRemap(root, set, isLamp);
    if (remap === undefined) throw new Error('No remap.');
    const swap = new MaterialSwap(root, remap, { skip: isLamp });
    const painted = materialsOf(body);
    // The opaque material, and the glass's solid, back, and front passes.
    expect(painted).toHaveLength(4);
    expect(swap.count).toBe(4);
    for (const material of painted) {
      expect(material.diffuseMap).toBe(set.albedo);
      expect(material.normalMap).toBe(set.normal);
      expect(material.aoMap).toBe(set.orm);
      expect(material.glossMap).toBe(set.orm);
      expect(material.metalnessMap).toBe(set.orm);
    }
    // The glass keeps its alpha, now read from the painted albedo.
    expect(painted.filter((material) => material.opacityMap === set.albedo)).toHaveLength(3);
    // The source materials are untouched: other placements of the model keep their look.
    for (const material of before) expect(material.diffuseMap).toBe(maps.albedo);
    expect(materialsOf(lens)).toEqual([lensMaterial]);
    swap.dispose();
    expect(materialsOf(body)).toEqual(before);
  });

  it('lights a glowing skin with its emissive map', () => {
    const maps = ownMaps();
    const mesh = Mesh.fromGeometry(device, new BoxGeometry());
    const root = new Entity('magnet', app);
    root.addComponent('render', {
      meshInstances: [new MeshInstance(mesh, hero(maps, 'magnet_hero'))],
    });
    const set = cosmeticSet(true);
    const remap = textureRemap(root, set);
    if (remap === undefined) throw new Error('No remap.');
    const swap = new MaterialSwap(root, remap, { emissive: set.emissive });
    const [skinned] = materialsOf(root);
    expect(skinned?.emissiveMap).toBe(set.emissive);
    expect(skinned?.emissive.equals(Color.WHITE)).toBe(true);
    expect(skinned?.emissiveIntensity).toBe(SKIN_GLOW_INTENSITY);
    swap.dispose();
    expect(materialsOf(root)[0]?.emissiveMap).toBeNull();
  });

  it('leaves a model without textures alone', () => {
    const mesh = Mesh.fromGeometry(device, new BoxGeometry());
    const root = new Entity('plain', app);
    root.addComponent('render', {
      meshInstances: [new MeshInstance(mesh, new StandardMaterial())],
    });
    expect(textureRemap(root, cosmeticSet())).toBeUndefined();
  });
});
