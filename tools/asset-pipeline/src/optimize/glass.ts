import { Primitive, type Accessor, type Document, type Material } from '@gltf-transform/core';

import { decodePng, type RgbaImage } from '../impostor/png.ts';
import { indexArrayFor } from './weld.ts';

/**
 * Splits the glass out of blended materials (performance audit, ADR 0003 "Draw calls first").
 *
 * The Blender kit exports one hero material per model; where a model has glass, the glass alpha
 * is baked into the albedo and the whole material is `alphaMode: BLEND`. The game draws every
 * blended mesh in up to three passes (a solid cutout pass, then the back and the front faces of
 * the blend, `apps/web/src/engine/scene/blend-passes.ts`), and the sun's shadow pass draws each
 * of them again: a parked car cost three times its triangles, although only its windows are
 * glass. This step reads the alpha of the albedo under every triangle and moves the triangles
 * that never touch a texel below `SOLID_ALPHA` into a primitive of their own, drawn with an
 * opaque copy of the material. The game drew those triangles opaque already (its solid pass
 * draws every texel of at least `SOLID_ALPHA` with depth writes, and the blend passes only
 * repaint them with themselves), so the picture stays the same while the blend passes shrink to
 * the triangles that hold glass.
 */

/** Texels at least this opaque are solid: the game's `SOLID_ALPHA` (`blend-passes.ts`). */
export const SOLID_ALPHA = 0.95;

/**
 * Texels around a triangle that count as under it: bilinear filtering reads one texel beyond
 * the edge, and a coarser mip level a few more. A triangle within this reach of glass stays in
 * the blended primitive.
 */
export const GLASS_MARGIN_TEXELS = 2;

/**
 * Bump when the split changes the bytes it writes: the cache key of every file with a blended
 * material changes with it (`glassCacheTag`), and only those files are rebuilt.
 */
export const GLASS_SPLIT_VERSION = 1;

/** Suffix of the opaque copy of a blended material. */
export const OPAQUE_SUFFIX = '_opaque';

/** The alpha a texel has at (x, y), wrapped like the sampler. */
function alphaAt(image: RgbaImage, x: number, y: number, repeatS: boolean, repeatT: boolean) {
  const { width, height, data } = image;
  const tx = repeatS ? ((x % width) + width) % width : Math.min(width - 1, Math.max(0, x));
  const ty = repeatT ? ((y % height) + height) % height : Math.min(height - 1, Math.max(0, y));
  return (data[(ty * width + tx) * 4 + 3] ?? 255) / 255;
}

/** What decides the alpha of a blended primitive's texels. */
export interface AlphaSource {
  /** The albedo, decoded; undefined for a material without a texture (uniform alpha). */
  readonly image: RgbaImage | undefined;
  /** The base color factor's alpha. */
  readonly factor: number;
  readonly repeatS: boolean;
  readonly repeatT: boolean;
}

/**
 * True for each triangle that may show a texel below `SOLID_ALPHA`: any texel whose center lies
 * within `GLASS_MARGIN_TEXELS` of the triangle in texture space, or any vertex alpha below it.
 * Conservative: the edges are pushed out by the margin (a mitered offset, which holds the
 * rounded one), and a triangle without area in texture space takes its bounding box.
 */
export function glassMask(
  indices: ArrayLike<number>,
  uvs: ArrayLike<number> | undefined,
  vertexAlpha: ArrayLike<number> | undefined,
  source: AlphaSource,
): Uint8Array {
  const triangles = Math.floor(indices.length / 3);
  const mask = new Uint8Array(triangles);
  const { image, factor } = source;
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const a = indices[triangle * 3] ?? 0;
    const b = indices[triangle * 3 + 1] ?? 0;
    const c = indices[triangle * 3 + 2] ?? 0;
    if (vertexAlpha !== undefined) {
      const lowest = Math.min(vertexAlpha[a] ?? 1, vertexAlpha[b] ?? 1, vertexAlpha[c] ?? 1);
      if (lowest * factor < SOLID_ALPHA) {
        mask[triangle] = 1;
        continue;
      }
    }
    if (image === undefined || uvs === undefined) {
      if (factor < SOLID_ALPHA) mask[triangle] = 1;
      continue;
    }
    mask[triangle] = triangleSeesGlass(image, source, uvs, a, b, c) ? 1 : 0;
  }
  return mask;
}

function triangleSeesGlass(
  image: RgbaImage,
  source: AlphaSource,
  uvs: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
): boolean {
  const { width, height } = image;
  // Texel space: texel (x, y) has its center at (x + 0.5, y + 0.5).
  const ax = (uvs[a * 2] ?? 0) * width;
  const ay = (uvs[a * 2 + 1] ?? 0) * height;
  const bx = (uvs[b * 2] ?? 0) * width;
  const by = (uvs[b * 2 + 1] ?? 0) * height;
  const cx = (uvs[c * 2] ?? 0) * width;
  const cy = (uvs[c * 2 + 1] ?? 0) * height;
  const margin = GLASS_MARGIN_TEXELS;
  const minX = Math.floor(Math.min(ax, bx, cx) - margin - 0.5);
  const maxX = Math.ceil(Math.max(ax, bx, cx) + margin - 0.5);
  const minY = Math.floor(Math.min(ay, by, cy) - margin - 0.5);
  const maxY = Math.ceil(Math.max(ay, by, cy) + margin - 0.5);
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const sign = area >= 0 ? 1 : -1;
  // Each edge as a line with a unit normal pointing inside; a texel is under the triangle when
  // its center is no farther than the margin outside any edge.
  const edges: (readonly [number, number, number, number])[] = [];
  const degenerate = Math.abs(area) < 1e-9;
  if (!degenerate) {
    for (const [px, py, qx, qy] of [
      [ax, ay, bx, by],
      [bx, by, cx, cy],
      [cx, cy, ax, ay],
    ] as const) {
      const length = Math.hypot(qx - px, qy - py);
      if (length < 1e-12) continue;
      // Inside normal of edge p->q for a counterclockwise triangle is (-(qy - py), qx - px).
      edges.push([px, py, (-(qy - py) / length) * sign, ((qx - px) / length) * sign]);
    }
  }
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (!degenerate) {
        const sx = x + 0.5;
        const sy = y + 0.5;
        let inside = true;
        for (const [px, py, nx, ny] of edges) {
          if ((sx - px) * nx + (sy - py) * ny < -margin) {
            inside = false;
            break;
          }
        }
        if (!inside) continue;
      }
      if (alphaAt(image, x, y, source.repeatS, source.repeatT) * source.factor < SOLID_ALPHA) {
        return true;
      }
    }
  }
  return false;
}

const REPEAT = 10497;

/** How the albedo of a blended material decides its alpha, or undefined when it cannot be read. */
function alphaSourceOf(material: Material): AlphaSource | undefined | 'unknown' {
  const factor = material.getBaseColorFactor()[3];
  const texture = material.getBaseColorTexture();
  if (texture === null) return { image: undefined, factor, repeatS: true, repeatT: true };
  const info = material.getBaseColorTextureInfo();
  // Only the first UV set without a texture transform is read; anything else stays blended.
  if (info?.getTexCoord() !== 0) return 'unknown';
  if (info.listExtensions().length > 0) return 'unknown';
  if (texture.getMimeType() !== 'image/png') return 'unknown';
  const bytes = texture.getImage();
  if (bytes === null) return 'unknown';
  return {
    image: decodePng(bytes),
    factor,
    repeatS: info.getWrapS() === REPEAT,
    repeatT: info.getWrapT() === REPEAT,
  };
}

/** The alpha of each vertex from a four component COLOR_0, or undefined. */
function vertexAlphaOf(primitive: Primitive): Float32Array | undefined {
  const color = primitive.getAttribute('COLOR_0');
  if (color?.getElementSize() !== 4) return undefined;
  const alpha = new Float32Array(color.getCount());
  const element: number[] = [];
  for (let vertex = 0; vertex < alpha.length; vertex += 1) {
    color.getElement(vertex, element);
    alpha[vertex] = element[3] ?? 1;
  }
  return alpha;
}

/** A copy of `indices` with the triangles whose mask equals `keep`. */
function triangleSubset(
  indices: Accessor,
  mask: Uint8Array,
  keep: 0 | 1,
  vertexCount: number,
): Accessor {
  const source = indices.getArray();
  if (source === null) throw new TypeError(`Accessor ${indices.getName()} has no data.`);
  let count = 0;
  for (const value of mask) if (value === keep) count += 1;
  const target = indexArrayFor(vertexCount, count * 3);
  let at = 0;
  for (let triangle = 0; triangle < mask.length; triangle += 1) {
    if (mask[triangle] !== keep) continue;
    target[at] = source[triangle * 3] ?? 0;
    target[at + 1] = source[triangle * 3 + 1] ?? 0;
    target[at + 2] = source[triangle * 3 + 2] ?? 0;
    at += 3;
  }
  return indices.clone().setArray(target);
}

export interface GlassSplit {
  /** Primitives whose solid triangles moved to an opaque primitive (or that became opaque). */
  readonly primitives: number;
  /** Triangles now drawn opaque. */
  readonly solidTriangles: number;
  /** Triangles left in the blended primitives. */
  readonly glassTriangles: number;
}

/**
 * Splits every indexed triangle primitive of a blended material into its solid triangles, drawn
 * with an opaque copy of the material (`<name>_opaque`), and its glass triangles, left with the
 * blended material. A primitive without glass takes the opaque copy whole; one that is all glass
 * stays as it is. Primitives with morph targets, other UV sets, texture transforms, or textures
 * that are not PNG are left blended. The opaque primitive shares the vertex data; it is added to
 * the same mesh just before its glass, so node names and levels of detail are unchanged.
 */
export function splitGlass(document: Document): GlassSplit {
  const opaque = new Map<Material, Material>();
  const sources = new Map<Material, AlphaSource | undefined | 'unknown'>();
  const opaqueOf = (material: Material): Material => {
    let copy = opaque.get(material);
    if (copy === undefined) {
      copy = material
        .clone()
        .setName(`${material.getName()}${OPAQUE_SUFFIX}`)
        .setAlphaMode('OPAQUE');
      opaque.set(material, copy);
    }
    return copy;
  };
  let primitives = 0;
  let solidTriangles = 0;
  let glassTriangles = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const material = primitive.getMaterial();
      if (material?.getAlphaMode() !== 'BLEND') continue;
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES) continue;
      if (primitive.listTargets().length > 0) continue;
      const indices = primitive.getIndices();
      const indexArray = indices?.getArray() ?? null;
      if (indices === null || indexArray === null) continue;
      let source = sources.get(material);
      if (!sources.has(material)) {
        source = alphaSourceOf(material);
        sources.set(material, source);
      }
      if (source === undefined || source === 'unknown') continue;
      const uvs = primitive.getAttribute('TEXCOORD_0')?.getArray() ?? undefined;
      const mask = glassMask(indexArray, uvs, vertexAlphaOf(primitive), source);
      let glass = 0;
      for (const value of mask) glass += value;
      const solid = mask.length - glass;
      glassTriangles += glass;
      if (solid === 0) continue;
      solidTriangles += solid;
      primitives += 1;
      if (glass === 0) {
        primitive.setMaterial(opaqueOf(material));
        continue;
      }
      const vertexCount = primitive.getAttribute('POSITION')?.getCount() ?? 0;
      const solidPart = primitive
        .clone()
        .setMaterial(opaqueOf(material))
        .setIndices(triangleSubset(indices, mask, 0, vertexCount));
      primitive.setIndices(triangleSubset(indices, mask, 1, vertexCount));
      // Opaque first, glass after it: the order the game's passes draw them in anyway.
      const rest = mesh.listPrimitives();
      for (const each of rest) mesh.removePrimitive(each);
      for (const each of rest) {
        if (each === primitive) mesh.addPrimitive(solidPart);
        mesh.addPrimitive(each);
      }
    }
  }
  return { primitives, solidTriangles, glassTriangles };
}

/**
 * The part of a file's cache key that belongs to the glass split: the split's version for a GLB
 * whose JSON has a blended material, empty for every other file. Reads only the JSON chunk.
 */
export function glassCacheTag(glb: Uint8Array): string {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (glb.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) return '';
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) return '';
  const json = new TextDecoder().decode(glb.subarray(20, 20 + length));
  return /"alphaMode"\s*:\s*"BLEND"/.test(json) ? `glass${GLASS_SPLIT_VERSION}` : '';
}
