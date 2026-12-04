import { existsSync, readFileSync } from 'node:fs';

import {
  AppBase,
  AppOptions,
  Entity,
  Mat4,
  Mesh,
  MeshInstance,
  NullGraphicsDevice,
  Quat,
  RenderComponentSystem,
  SEMANTIC_BLENDINDICES,
  SEMANTIC_BLENDWEIGHT,
  SEMANTIC_POSITION,
  Skin,
  StandardMaterial,
  TYPE_UINT8,
  Vec3,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { floatStream } from '../../assets/model-levels.ts';

import {
  BOOT_TUCKS,
  disposeTucks,
  ellipseAt,
  fromSpec,
  invertMatrix,
  marginAt,
  matrixOf,
  multiplyMatrices,
  parseBootTuck,
  partOfBone,
  restSkinMatrices,
  toSpec,
  tuckPoint,
  tuckableSkins,
  transformPoint,
  tuckedGeometry,
  wearTuck,
  type BootTuck,
  type Matrix,
  type TuckPart,
} from './boot-tuck.ts';
import rubberBoots from './rubber-boots-tuck.json' with { type: 'json' };

const device = new NullGraphicsDevice({ width: 1, height: 1 });

// Entities need an application with the render component system; nothing is drawn.
const app = new AppBase(document.createElement('canvas'));
const options = new AppOptions();
options.graphicsDevice = device;
options.componentSystems = [RenderComponentSystem];
app.init(options);

function rubberBootsTuck(): BootTuck {
  const tuck = BOOT_TUCKS.get(6);
  if (tuck === undefined) throw new Error('The Rubber Boots have no tuck.');
  return tuck;
}

const TUCK = rubberBootsTuck();

function part(side: 'L' | 'R', name: string): TuckPart {
  const found = TUCK.parts.find((candidate) => candidate.side === side && candidate.part === name);
  if (found === undefined) throw new Error(`No part ${side} ${name}.`);
  return found;
}

const LEFT_TROUSERS = part('L', 'trouser leg');
const LEFT_SNEAKER = part('L', 'sneaker (sole lift only)');

/** Where a point lies against an ellipse: 1 on it, below 1 inside. */
function reach(
  point: { readonly x: number; readonly y: number },
  ellipse: { cx: number; cy: number; ax: number; ay: number },
): number {
  return ((point.x - ellipse.cx) / ellipse.ax) ** 2 + ((point.y - ellipse.cy) / ellipse.ay) ** 2;
}

describe('boot tuck data', () => {
  it('reads the rubber boots tuck: two parts per boot', () => {
    expect(TUCK.margin).toBe(0.011);
    expect(TUCK.marginAnkle).toBe(0.03);
    expect(TUCK.floor).toBe(0.035);
    expect(TUCK.rimClear).toBe(0.03);
    expect(TUCK.parts.map((entry) => `${entry.side} ${entry.part}`)).toEqual([
      'L trouser leg',
      'L sneaker (sole lift only)',
      'R trouser leg',
      'R sneaker (sole lift only)',
    ]);
    expect(LEFT_TROUSERS.bones).toEqual(['mixamorig:LeftUpLeg', 'mixamorig:LeftLeg']);
  });

  it('matches the worn fit of the boots it was copied from', () => {
    const source = new URL(
      '../../../../../assets-src/asset for game/cosmetics/rubber-boots/worn-fit.json',
      import.meta.url,
    );
    // The copy is checked wherever the asset sources are checked out.
    if (!existsSync(source)) return;
    const fit = JSON.parse(readFileSync(source, 'utf8')) as {
      valid: boolean;
      player_sha256: string;
      tuck: unknown;
    };
    expect(fit.valid).toBe(true);
    expect(rubberBoots.player_sha256).toBe(fit.player_sha256);
    expect(rubberBoots.tuck).toEqual(fit.tuck);
  });

  it('refuses a tuck of another shape', () => {
    expect(() => parseBootTuck(undefined)).toThrow(TypeError);
    expect(() => parseBootTuck({ ...rubberBoots.tuck, boots: [] })).toThrow(TypeError);
    expect(() => parseBootTuck({ ...rubberBoots.tuck, floor: 'low' })).toThrow(TypeError);
    const [first] = rubberBoots.tuck.boots;
    expect(() =>
      parseBootTuck({ ...rubberBoots.tuck, boots: [{ ...first, levels: [[0, 0, 0, 1]] }] }),
    ).toThrow(TypeError);
    expect(() =>
      parseBootTuck({
        ...rubberBoots.tuck,
        boots: [
          {
            ...first,
            levels: [
              [0.2, 0, 0, 1, 1],
              [0.1, 0, 0, 1, 1],
            ],
          },
        ],
      }),
    ).toThrow(TypeError);
    expect(() =>
      parseBootTuck({
        ...rubberBoots.tuck,
        boots: [
          {
            ...first,
            levels: [
              [0, 0, 0, 0, 1],
              [0.1, 0, 0, 1, 1],
            ],
          },
        ],
      }),
    ).toThrow(TypeError);
  });
});

describe('ellipse and margin', () => {
  it('interpolates the levels and holds the first and last', () => {
    const [low, next] = LEFT_TROUSERS.levels;
    const last = LEFT_TROUSERS.levels.at(-1);
    if (low === undefined || next === undefined || last === undefined) throw new Error('levels');
    expect(ellipseAt(LEFT_TROUSERS, -1)).toEqual({
      cx: low[1],
      cy: low[2],
      ax: low[3],
      ay: low[4],
    });
    expect(ellipseAt(LEFT_TROUSERS, 2)).toEqual({
      cx: last[1],
      cy: last[2],
      ax: last[3],
      ay: last[4],
    });
    const middle = ellipseAt(LEFT_TROUSERS, (low[0] + next[0]) / 2);
    expect(middle.ax).toBeCloseTo((low[3] + next[3]) / 2, 10);
    expect(middle.cy).toBeCloseTo((low[2] + next[2]) / 2, 10);
  });

  it('keeps 11 mm in the shaft and grows to 3 cm at the ankle', () => {
    expect(marginAt(TUCK, 0.4)).toBe(0.011);
    expect(marginAt(TUCK, TUCK.ankleTop)).toBe(0.011);
    expect(marginAt(TUCK, TUCK.ankleTop - TUCK.blendHeight)).toBeCloseTo(0.03, 10);
    expect(marginAt(TUCK, 0.05)).toBe(0.03);
    expect(marginAt(TUCK, TUCK.ankleTop - TUCK.blendHeight / 2)).toBeCloseTo(0.0205, 10);
  });
});

describe('tuck point', () => {
  it('pulls a trouser point outside the shaft onto the ellipse less the margin', () => {
    const z = 0.35;
    const ellipse = ellipseAt(LEFT_TROUSERS, z);
    const outside = { x: ellipse.cx + ellipse.ax + 0.05, y: ellipse.cy + 0.02, z };
    const tucked = tuckPoint(TUCK, LEFT_TROUSERS, outside);
    const inner = { ...ellipse, ax: ellipse.ax - 0.011, ay: ellipse.ay - 0.011 };
    expect(reach(tucked, inner)).toBeCloseTo(1, 9);
    expect(tucked.z).toBe(z);
    // Straight back toward the centre: the direction from the centre is kept.
    expect((tucked.y - ellipse.cy) / (tucked.x - ellipse.cx)).toBeCloseTo(
      (outside.y - ellipse.cy) / (outside.x - ellipse.cx),
      9,
    );
  });

  it('pulls harder at the ankle', () => {
    const z = 0.1;
    const ellipse = ellipseAt(LEFT_TROUSERS, z);
    const tucked = tuckPoint(TUCK, LEFT_TROUSERS, { x: ellipse.cx + 1, y: ellipse.cy, z });
    expect(tucked.x - ellipse.cx).toBeCloseTo(ellipse.ax - 0.03, 9);
  });

  it('leaves a point inside the boot where it is', () => {
    const ellipse = ellipseAt(LEFT_TROUSERS, 0.3);
    const inside = { x: ellipse.cx + 0.01, y: ellipse.cy - 0.01, z: 0.3 };
    expect(tuckPoint(TUCK, LEFT_TROUSERS, inside)).toEqual(inside);
  });

  it('blouses the trousers from 3 cm above the rim and lets go above the blend', () => {
    const rim = LEFT_TROUSERS.rimZ;
    const ellipse = ellipseAt(LEFT_TROUSERS, rim);
    const at = (z: number) =>
      tuckPoint(TUCK, LEFT_TROUSERS, { x: ellipse.cx + ellipse.ax + 0.04, y: ellipse.cy, z });
    // Up to 3 cm above the rim the rim's ellipse less the margin holds.
    expect(at(rim + 0.02).x - ellipse.cx).toBeCloseTo(ellipse.ax - 0.011, 9);
    // Above, it widens by the flare: 1.1 times the height past the 3 cm.
    expect(at(rim + 0.07).x - ellipse.cx).toBeCloseTo(ellipse.ax - 0.011 + 0.04 * 1.1, 9);
    // From the rim plus the blend height up, nothing moves.
    const free = { x: ellipse.cx + 0.5, y: ellipse.cy, z: rim + TUCK.blendHeight };
    expect(tuckPoint(TUCK, LEFT_TROUSERS, free)).toBe(free);
  });

  it('lifts the sneaker sole onto the boot sole without squeezing it', () => {
    const sole = { x: 0.24, y: -0.18, z: 0.004 };
    expect(tuckPoint(TUCK, LEFT_SNEAKER, sole)).toEqual({ x: 0.24, y: -0.18, z: 0.035 });
    const toe = { x: 0.2, y: -0.2, z: 0.06 };
    expect(tuckPoint(TUCK, LEFT_SNEAKER, toe)).toEqual(toe);
  });

  it('lifts the trouser cuffs onto the boot sole too', () => {
    const ellipse = ellipseAt(LEFT_TROUSERS, 0.01);
    expect(tuckPoint(TUCK, LEFT_TROUSERS, { x: ellipse.cx, y: ellipse.cy, z: 0.01 }).z).toBe(0.035);
  });
});

describe('bones and axes', () => {
  it('finds the part of a bone by its glTF or three name', () => {
    expect(partOfBone(TUCK, 'mixamorig:LeftLeg')).toBe(LEFT_TROUSERS);
    expect(partOfBone(TUCK, 'mixamorigLeftUpLeg')).toBe(LEFT_TROUSERS);
    expect(partOfBone(TUCK, 'mixamorigLeftToeBase')).toBe(LEFT_SNEAKER);
    expect(partOfBone(TUCK, 'mixamorig:RightFoot')?.side).toBe('R');
    expect(partOfBone(TUCK, 'mixamorig:Hips')).toBeUndefined();
  });

  it('reads glTF axes as the spec axes: x right, y back, z up', () => {
    // A point in front of the player (+Z in glTF) lies at -y (toward the front) in the spec.
    expect(toSpec(new Vec3(0.1, 0.3, 0.05))).toEqual({ x: 0.1, y: -0.05, z: 0.3 });
    const back = fromSpec({ x: 0.1, y: -0.05, z: 0.3 });
    expect([back.x, back.y, back.z]).toEqual([0.1, 0.3, 0.05]);
  });
});

/**
 * A left leg like the player's, skinned with inverse bind matrices that halve positions, as a
 * quantized mesh's are: the tuck must work in the model frame, not the mesh's own.
 */
function leg(): {
  readonly root: Entity;
  readonly instance: MeshInstance;
  readonly mesh: Mesh;
} {
  const root = new Entity('Scene', app);
  const hips = new Entity('mixamorig:Hips', app);
  hips.setLocalPosition(0, 0.92, 0);
  const thigh = new Entity('mixamorig:LeftUpLeg', app);
  thigh.setLocalPosition(0.09, -0.05, 0);
  const shin = new Entity('mixamorig:LeftLeg', app);
  shin.setLocalPosition(0, -0.4, 0);
  hips.addChild(thigh);
  thigh.addChild(shin);
  root.addChild(hips);
  // Model points: a shin point far outside the boot, a hip point, a cuff point under the floor.
  const model = [
    [0.4, 0.3, 0.0],
    [0, 0.95, 0.1],
    [0.176, 0.01, 0.0],
  ];
  const mesh = new Mesh(device);
  mesh.setVertexStream(
    SEMANTIC_POSITION,
    model.flat().map((value) => value * 2),
    3,
  );
  mesh.setVertexStream(
    SEMANTIC_BLENDINDICES,
    [2, 0, 0, 0, 0, 0, 0, 0, 2, 1, 0, 0],
    4,
    3,
    TYPE_UINT8,
  );
  mesh.setVertexStream(SEMANTIC_BLENDWEIGHT, [1, 0, 0, 0, 1, 0, 0, 0, 0.7, 0.3, 0, 0], 4);
  mesh.setIndices([0, 1, 2]);
  mesh.update();
  const halve = new Mat4().setScale(0.5, 0.5, 0.5);
  const bones = [hips, thigh, shin];
  mesh.skin = new Skin(
    device,
    bones.map((bone) => new Mat4().copy(bone.getWorldTransform()).invert().mul(halve)),
    bones.map((bone) => bone.name),
  );
  const instance = new MeshInstance(mesh, new StandardMaterial());
  const holder = new Entity('leg_LOD0', app);
  holder.addComponent('render', { meshInstances: [instance] });
  root.addChild(holder);
  const render = holder.render;
  if (render !== undefined) render.rootBone = root;
  return { root, instance, mesh };
}

/** The inverse of the root's world matrix, in double precision. */
function rootInverse(root: Entity): Matrix {
  return invertMatrix(matrixOf(root.getWorldTransform()));
}

/** Where a vertex of a mesh sits in the model frame in the rest pose. */
function restPoint(mesh: Mesh, rest: readonly Matrix[], vertex: number): Vec3 {
  const positions = floatStream(mesh, SEMANTIC_POSITION);
  const indices = floatStream(mesh, SEMANTIC_BLENDINDICES);
  const weights = floatStream(mesh, SEMANTIC_BLENDWEIGHT);
  if (positions === undefined || indices === undefined || weights === undefined) {
    throw new Error('The mesh is not skinned.');
  }
  const at = vertex * positions.components;
  const point = new Vec3(
    positions.data[at] ?? 0,
    positions.data[at + 1] ?? 0,
    positions.data[at + 2] ?? 0,
  );
  const blend = new Float64Array(16);
  for (let item = 0; item < 4; item += 1) {
    const weight = weights.data[vertex * 4 + item] ?? 0;
    const matrix = rest[indices.data[vertex * 4 + item] ?? 0];
    if (weight === 0 || matrix === undefined) continue;
    for (let cell = 0; cell < 16; cell += 1) {
      blend[cell] = (blend[cell] ?? 0) + (matrix[cell] ?? 0) * weight;
    }
  }
  return transformPoint(blend, point);
}

describe('tucked geometry', () => {
  it('moves the trouser vertices in the model frame and leaves the rest', () => {
    const { root, instance, mesh: source } = leg();
    const rest = restSkinMatrices(instance, root, rootInverse(root));
    const before = [0, 1, 2].map((vertex) => restPoint(source, rest, vertex));
    expect(
      [before[0]?.x, before[0]?.y, before[0]?.z].map((value) => Number(value?.toFixed(6))),
    ).toEqual([0.4, 0.3, 0]);

    const tucked = tuckedGeometry(instance, rest, TUCK);
    if (tucked === undefined) throw new Error('The tuck moved nothing.');
    expect(tucked.skin).toBe(source.skin);
    for (const [vertex, point] of before.entries()) {
      const expected =
        vertex === 1 ? point : fromSpec(tuckPoint(TUCK, LEFT_TROUSERS, toSpec(point)));
      const after = restPoint(tucked, rest, vertex);
      expect(after.distance(expected), `vertex ${vertex}`).toBeLessThan(1e-6);
    }
    // The shin point was pulled in; the cuff point lifted; the source is untouched.
    expect(restPoint(tucked, rest, 0).x).toBeLessThan(0.3);
    expect(restPoint(tucked, rest, 2).y).toBeCloseTo(0.035, 6);
    expect(restPoint(source, rest, 0).x).toBeCloseTo(0.4, 6);
    // The other streams and the indices are copied.
    expect(floatStream(tucked, SEMANTIC_BLENDWEIGHT)?.data).toEqual(
      floatStream(source, SEMANTIC_BLENDWEIGHT)?.data,
    );
    const indices: number[] = [];
    tucked.getIndices(indices);
    expect(indices).toEqual([0, 1, 2]);
  });

  it('makes nothing for a mesh no tuck part moves', () => {
    const { root, instance, mesh } = leg();
    const skin = mesh.skin;
    if (skin === null) throw new Error('No skin.');
    skin.boneNames = skin.boneNames.map((name) => `other${name}`);
    const rest = restSkinMatrices(instance, root, rootInverse(root));
    expect(tuckedGeometry(instance, rest, TUCK)).toBeUndefined();
  });

  it('puts the tucked mesh on while the boots are worn, and takes it off again', () => {
    const { root, instance, mesh: original } = leg();
    const skins = tuckableSkins(root);
    expect(skins).toHaveLength(1);
    const untuck = wearTuck(skins, TUCK);
    const tucked = skins[0]?.tucked.get(TUCK);
    if (tucked === undefined) throw new Error('The tuck moved nothing.');
    expect(instance.mesh).toBe(tucked);
    expect(tucked).not.toBe(original);
    untuck();
    expect(instance.mesh).toBe(original);
    // Made once per tuck.
    wearTuck(skins, TUCK)();
    expect(skins[0]?.tucked.get(TUCK)).toBe(tucked);
    disposeTucks(skins);
    expect(skins[0]?.tucked.size).toBe(0);
    // Nothing draws the tucked mesh any more: it is freed.
    expect(tucked.vertexBuffer).toBeNull();
  });
});

describe('double precision matrices', () => {
  it('inverts and multiplies as PlayCanvas does, in double precision', () => {
    const turn = new Quat().setFromAxisAngle(new Vec3(0.2, 0.9, -0.4).normalize(), 47);
    const source = new Mat4().setTRS(new Vec3(0.3, -1.2, 2), turn, new Vec3(0.5, 2, 1));
    const matrix = matrixOf(source);
    const inverse = invertMatrix(matrix);
    const engine = new Mat4().copy(source).invert();
    for (const [index, value] of inverse.entries()) {
      expect(value).toBeCloseTo(engine.data[index] ?? Number.NaN, 5);
    }
    const product = multiplyMatrices(matrix, inverse);
    for (const [index, value] of product.entries()) {
      expect(value).toBeCloseTo(index % 5 === 0 ? 1 : 0, 12);
    }
    expect([...invertMatrix(new Float64Array(16))]).toEqual(new Array<number>(16).fill(0));
    const point = transformPoint(matrix, new Vec3(1, 2, 3));
    const expected = source.transformPoint(new Vec3(1, 2, 3), new Vec3());
    expect(point.distance(expected)).toBeLessThan(1e-6);
  });
});
