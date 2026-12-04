import zlib from 'node:zlib';

import {
  Document,
  NodeIO,
  type Material,
  type Mesh,
  type TypedArray,
  type vec3,
} from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

/** A valid RGBA PNG of the given size, filled with one color. */
export function makePng(
  width: number,
  height: number,
  rgba: readonly number[] = [128, 96, 64, 255],
): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      rows.set(rgba, y * (width * 4 + 1) + 1 + x * 4);
    }
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', zlib.deflateSync(rows)),
      chunk('IEND', new Uint8Array(0)),
    ]),
  );
}

const FACES: readonly { normal: vec3; u: vec3; v: vec3 }[] = [
  { normal: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { normal: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { normal: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
];

/**
 * A box mesh of the given size standing on y = 0, with every attribute a Blender export has:
 * float POSITION, NORMAL, TANGENT, TEXCOORD_0, and uint16 COLOR_0. When `duplicateFace` is set,
 * one face is stored twice so weld has vertices to merge (and the duplicate triangles stay).
 */
export function createBox(
  document: Document,
  name: string,
  size: vec3,
  material: Material,
  options: { readonly joints?: boolean; readonly duplicateFace?: boolean } = {},
): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const tangents: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  const faces = options.duplicateFace === true ? [...FACES, FACES[0] ?? FACES[1]] : FACES;
  for (const face of faces) {
    if (face === undefined) continue;
    const base = positions.length / 3;
    for (const [s, t] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      for (let axis = 0; axis < 3; axis += 1) {
        const unit = (face.normal[axis] ?? 0) + s * (face.u[axis] ?? 0) + t * (face.v[axis] ?? 0);
        const half = (size[axis] ?? 0) / 2;
        positions.push(axis === 1 ? (unit + 1) * half : unit * half);
      }
      normals.push(...face.normal);
      tangents.push(...face.u, 1);
      uvs.push((s + 1) / 2, (t + 1) / 2);
      colors.push(65535, 52428, 45875, 65535);
      const high = positions.at(-2) ?? 0;
      joints.push(high > size[1] / 2 ? 1 : 0, 0, 0, 0);
      weights.push(0.7, 0.3, 0, 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const accessor = (type: 'VEC2' | 'VEC3' | 'VEC4' | 'SCALAR', array: TypedArray) =>
    document
      .createAccessor()
      .setType(type)
      .setArray(array)
      .setBuffer(document.getRoot().listBuffers()[0] ?? null);
  const primitive = document
    .createPrimitive()
    .setMaterial(material)
    .setIndices(accessor('SCALAR', new Uint16Array(indices)))
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setAttribute('TANGENT', accessor('VEC4', new Float32Array(tangents)))
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(uvs)))
    .setAttribute('COLOR_0', accessor('VEC4', new Uint16Array(colors)).setNormalized(true));
  if (options.joints === true) {
    primitive
      .setAttribute('JOINTS_0', accessor('VEC4', new Uint8Array(joints)))
      .setAttribute('WEIGHTS_0', accessor('VEC4', new Float32Array(weights)));
  }
  return document.createMesh(name).addPrimitive(primitive);
}

export interface ModelOptions {
  /** Slot name used for the node and mesh names (`<slot>_LOD0`, ...). */
  readonly slot: string;
  readonly lods?: number;
  readonly size?: vec3;
  /** Node translation of the static LOD nodes. */
  readonly translation?: vec3;
  readonly skinned?: boolean;
  readonly animatedNode?: boolean;
  readonly texture?: boolean;
  readonly duplicateFace?: boolean;
}

/** A model document as the Blender kit exports it: one hero material and LOD mesh nodes. */
export function createModelDocument(options: ModelOptions): Document {
  const document = new Document();
  document.createBuffer();
  const material = document.createMaterial(`${options.slot}_hero`).setRoughnessFactor(0.8);
  if (options.texture !== false) {
    const albedo = document
      .createTexture(`${options.slot}_albedo`)
      .setImage(makePng(8, 8))
      .setMimeType('image/png');
    const normal = document
      .createTexture(`${options.slot}_normal`)
      .setImage(makePng(8, 8, [128, 128, 255, 255]))
      .setMimeType('image/png');
    const orm = document
      .createTexture(`${options.slot}_orm`)
      .setImage(makePng(8, 8, [255, 200, 0, 255]))
      .setMimeType('image/png');
    material
      .setBaseColorTexture(albedo)
      .setNormalTexture(normal)
      .setOcclusionTexture(orm)
      .setMetallicRoughnessTexture(orm);
  }
  const scene = document.createScene(options.slot);
  const root = document.createNode(options.slot);
  scene.addChild(root);
  const size = options.size ?? [1.6, 2.2, 6];

  let skin = null;
  if (options.skinned === true) {
    const hip = document.createNode('hip');
    const chest = document.createNode('chest').setTranslation([0, size[1] / 2, 0]);
    hip.addChild(chest);
    root.addChild(hip);
    // prettier-ignore
    const inverseBind = new Float32Array([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -size[1] / 2, 0, 1,
    ]);
    skin = document
      .createSkin('rig')
      .addJoint(hip)
      .addJoint(chest)
      .setSkeleton(hip)
      .setInverseBindMatrices(document.createAccessor().setType('MAT4').setArray(inverseBind));
    const times = document
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Float32Array([0, 0.5, 1]));
    const rotations = document
      .createAccessor()
      .setType('VEC4')
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0.3826834, 0, 0.9238795, 0, 0, 0, 1]));
    const sampler = document.createAnimationSampler().setInput(times).setOutput(rotations);
    const channel = document
      .createAnimationChannel()
      .setTargetNode(chest)
      .setTargetPath('rotation')
      .setSampler(sampler);
    document
      .createAnimation('walk')
      .addSampler(sampler)
      .addChannel(channel)
      .setExtras({ fps: 30, speed: 1.4 });
  }

  const lods = options.lods ?? 2;
  for (let lod = 0; lod < lods; lod += 1) {
    const mesh = createBox(document, `${options.slot}_LOD${lod}`, size, material, {
      joints: options.skinned === true,
      duplicateFace: options.duplicateFace === true && lod === 0,
    });
    const node = document.createNode(`${options.slot}_LOD${lod}`).setMesh(mesh);
    if (skin !== null) node.setSkin(skin);
    else if (options.translation !== undefined) node.setTranslation(options.translation);
    root.addChild(node);
    if (options.animatedNode === true && lod === 0) {
      const times = document
        .createAccessor()
        .setType('SCALAR')
        .setArray(new Float32Array([0, 1]));
      const offsets = document
        .createAccessor()
        .setType('VEC3')
        .setArray(new Float32Array([0, 0, 0, 0, 0.2, 0]));
      const sampler = document.createAnimationSampler().setInput(times).setOutput(offsets);
      const channel = document
        .createAnimationChannel()
        .setTargetNode(node)
        .setTargetPath('translation')
        .setSampler(sampler);
      document.createAnimation('open').addSampler(sampler).addChannel(channel);
    }
  }
  return document;
}

/** A plain GLB writer (no compression), as Blender would export. */
export function createWriterIO(): NodeIO {
  return new NodeIO().registerExtensions(ALL_EXTENSIONS);
}

export async function createModelGlb(options: ModelOptions): Promise<Uint8Array> {
  return createWriterIO().writeBinary(createModelDocument(options));
}
