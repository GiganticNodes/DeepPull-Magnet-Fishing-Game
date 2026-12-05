import {
  AppBase,
  AppOptions,
  Entity,
  Mesh,
  NullGraphicsDevice,
  RenderComponentSystem,
  SHADERLANGUAGE_GLSL,
  SPECOCC_AO,
  ShaderChunks,
  StandardMaterial,
  Texture,
  type Material,
  type MeshInstance,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import type { LoadedImpostor } from '../../assets/impostors.ts';
import { QUALITY_PRESETS } from '../../systems/quality.ts';
import { SCATTER_STRIDE } from '../../systems/terrain/scatter.ts';
import { TREE_FADE_SECONDS } from '../../systems/terrain/tree-tiers.ts';
import { TREE_DOOR_ALPHA_TEST_PS, createTreeDoorMaterial } from './tree-door.ts';
import { TreeLayer, TreeStateStore } from './tree-layer.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

const MEDIUM = QUALITY_PRESETS.medium;

function quad(): Mesh {
  const mesh = new Mesh(device);
  mesh.setPositions(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 2, 0]));
  mesh.setIndices(new Uint16Array([0, 1, 2]));
  mesh.update();
  return mesh;
}

function impostor(): LoadedImpostor {
  const texture = () => new Texture(device, { width: 1, height: 1 });
  return {
    data: {
      slot: 'tree-broadleaf',
      azimuths: 12,
      elevations: [0, 25, 50],
      frame: 256,
      width: 3072,
      height: 768,
      center: [0, 4, 0],
      radius: 4.8,
      min: [-4, 0, -4],
      max: [4, 8, 4],
      roughness: 0.8,
      alphaCutoff: 0.5,
      albedo: 'a.ktx2',
      normal: 'n.ktx2',
    },
    albedo: texture(),
    normal: texture(),
  };
}

function cutout(): StandardMaterial {
  const material = new StandardMaterial();
  material.alphaTest = 0.5;
  return material;
}

function layer(store = new TreeStateStore()): TreeLayer {
  return new TreeLayer(
    app,
    'broadleaf',
    { levels: [quad(), quad()], material: cutout(), impostor: impostor() },
    MEDIUM,
    store,
    new Entity('trees', app),
  );
}

/** One tree at the origin, rank 0. */
const ONE_TREE = new Float32Array([0, 0, 0, 0.3, 1, 0]);

/** Which batches hold the tree, as `name:count` pairs that are not zero. */
function held(trees: TreeLayer): string {
  return Object.entries(trees.batchSizes)
    .filter(([name, count]) => count > 0 && name !== 'farPictures')
    .map(([name]) => name)
    .join('+');
}

describe('tree layer', () => {
  it('walks a tree from its picture to its finest level, a short dissolve at the swap', () => {
    const trees = layer();
    trees.fillFar([ONE_TREE], MEDIUM.propDensity);
    expect(trees.batchSizes.farPictures).toBe(1);
    const seen: string[] = [];
    // Walking in from 120 m at 1.5 m/s, 60 frames a second.
    let now = 0;
    for (let distance = 120; distance > 2; distance -= 1.5 / 60) {
      trees.update([ONE_TREE], distance, 0, now, MEDIUM.propDensity, false);
      const state = held(trees);
      if (seen.at(-1) !== state) seen.push(state);
      now += 1 / 60;
    }
    expect(seen).toEqual([
      // Beyond the managed radius only the far pictures draw it.
      '',
      'nearPictures',
      // On medium the shadow reach (40 m and the refill margin) takes in the swap.
      'modelCast+nearPictures',
      // The finest level from there on: the coarser card level is never drawn.
      'modelCast',
    ]);
  });

  it('draws the finest level, the one the pictures are baked from, never the card level', () => {
    const finest = quad();
    const cards = quad();
    const trees = new TreeLayer(
      app,
      'conifer',
      { levels: [finest, cards], material: cutout(), impostor: impostor() },
      MEDIUM,
      new TreeStateStore(),
      new Entity('trees', app),
    );
    const meshOf = (name: string) =>
      (trees as unknown as Record<string, { instances: readonly MeshInstance[] }>)[name]
        ?.instances[0]?.mesh;
    expect(meshOf('modelCast')).toBe(finest);
    expect(meshOf('model')).toBe(finest);
    // The pictures dim the sky's reflection by their occlusion, as the model's glTF material does.
    const materials = (trees as unknown as { materials: readonly StandardMaterial[] }).materials;
    for (const material of materials.slice(1)) expect(material.occludeSpecular).toBe(SPECOCC_AO);
    trees.dispose();
  });

  it('dissolves for half a second, the two sides on complementary doors', () => {
    const trees = layer();
    let now = 10;
    trees.update([ONE_TREE], 30, 0, now, MEDIUM.propDensity, false);
    now += 1 / 60;
    trees.update([ONE_TREE], 27, 0, now, MEDIUM.propDensity, false);
    const start = Math.fround(now);
    expect(held(trees)).toBe('modelCast+nearPictures');
    // The model comes in (side 1) and the picture goes out (side -1), from the same start.
    const model = (trees as unknown as { modelCast: { matrices: Float32Array } }).modelCast
      .matrices;
    expect(model[3]).toBe(start);
    expect(model[7]).toBe(1);
    const pictures = (trees as unknown as { near: { matrices: Float32Array } }).near.matrices;
    expect(pictures[3]).toBe(start);
    expect(pictures[7]).toBe(-1);
    let frames = 0;
    while (held(trees) === 'modelCast+nearPictures' && frames < 120) {
      now += 1 / 60;
      frames += 1;
      trees.update([ONE_TREE], 27, 0, now, MEDIUM.propDensity, false);
    }
    expect(held(trees)).toBe('modelCast');
    expect(frames / 60).toBeCloseTo(TREE_FADE_SECONDS, 1);
    // Steady again: the whole tree.
    expect(model[7]).toBe(0);
  });

  it('does not flip a tree while the camera swings around the player', () => {
    for (const middle of [31, 34]) {
      const trees = layer();
      let now = 0;
      trees.update([ONE_TREE], middle, 0, now, MEDIUM.propDensity, false);
      const first = held(trees);
      for (let frame = 0; frame < 600; frame += 1) {
        now += 1 / 60;
        // An orbit camera 3 m behind the player, turning: up to 2.3 m nearer or farther.
        const distance = middle + 2.3 * Math.sin(frame * 0.05);
        trees.update([ONE_TREE], distance, 0, now, MEDIUM.propDensity, false);
        expect(held(trees), `${middle} m, frame ${frame}`).toBe(first);
      }
    }
  });

  it('keeps the states across presets, so a new preset dissolves instead of swapping', () => {
    const store = new TreeStateStore();
    const medium = layer(store);
    medium.update([ONE_TREE], 31, 0, 0, MEDIUM.propDensity, false);
    expect(held(medium)).toBe('nearPictures');
    medium.dispose();
    const high = new TreeLayer(
      app,
      'broadleaf',
      { levels: [quad(), quad()], material: cutout(), impostor: impostor() },
      QUALITY_PRESETS.high,
      store,
      new Entity('trees', app),
    );
    high.update([ONE_TREE], 31, 0, 0.1, QUALITY_PRESETS.high.propDensity, true);
    // High takes the model from 34 m: the picture dissolves into it.
    expect(held(high)).toBe('modelCast+nearPictures');
  });

  it('cuts the far pictures in exactly at the managed radius, and grows the extra trees in', () => {
    const trees = layer();
    const props = new Float32Array([0, 0, 0, 0, 1, 0, 10, 0, 0, 0, 1, 0.9]);
    trees.fillFar([props], MEDIUM.propDensity);
    const far = (trees as unknown as { far: { matrices: Float32Array } }).far.matrices;
    expect(far[3]).toBeCloseTo(trees.tierBounds.managed);
    expect(far[7]).toBe(0);
    // The second tree is one of the fuller forest's extras (rank above the density).
    expect(far[SCATTER_STRIDE * 0 + 16 + 3]).toBe(MEDIUM.fogNear);
    expect(far[16 + 7]).toBeLessThan(0);
  });
});

describe('tree door material', () => {
  it('rebuilds the model matrix without the spare row and tests the timed door', () => {
    const base = cutout();
    const material: Material = createTreeDoorMaterial(device, base, TREE_FADE_SECONDS);
    const chunks = material.getShaderChunks(SHADERLANGUAGE_GLSL);
    const core = String(chunks.get('transformCoreVS'));
    // The engine's instancing chunk stays (PlayCanvas binds the instance attributes only then);
    // the core chunk builds the matrix without the spare row in its place.
    expect(chunks.get('transformInstancingVS')).toBeUndefined();
    expect(ShaderChunks.get(device, SHADERLANGUAGE_GLSL).get('transformInstancingVS')).toContain(
      'attribute vec4 instance_line1;',
    );
    expect(core).not.toContain('#include "transformInstancingVS"');
    expect(core).toContain('vec4(instance_line1.xyz, 0.0)');
    expect(core).toContain('(uImpostorTime.x - instance_line1.w) / max(uTreeFade, 1e-3)');
    expect(core.indexOf('vTreeDoor = vec2(')).toBeLessThan(core.indexOf('return localPos;'));
    expect(chunks.get('alphaTestPS')).toBe(TREE_DOOR_ALPHA_TEST_PS);
    // Incoming keeps the noise below the progress, outgoing the rest.
    expect(TREE_DOOR_ALPHA_TEST_PS).toContain(
      'if (vTreeDoor.y > 0.5 && noise >= vTreeDoor.x) discard;',
    );
    expect(TREE_DOOR_ALPHA_TEST_PS).toContain(
      'if (vTreeDoor.y < -0.5 && noise < vTreeDoor.x) discard;',
    );
    material.destroy();
  });
});
