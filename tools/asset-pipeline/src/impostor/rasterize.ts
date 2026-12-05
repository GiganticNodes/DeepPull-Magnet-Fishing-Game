import {
  Primitive,
  type Document,
  type Material,
  type Node,
  type Texture,
} from '@gltf-transform/core';

import { lodOf } from '../optimize/stats.ts';
import { projectToView, type Vec3, type ViewBasis } from './layout.ts';
import { decodePng, type RgbaImage } from './png.ts';

/**
 * The software renderer of the impostor bake: the finest level of a model, drawn from one view
 * of the layout into a supersampled buffer, the way the game's material draws it (alpha cutout
 * of the base color, the normal map in the tangent frame, normals turned toward the eye on the
 * back of double-sided cards). It writes surface properties, not lit colors: the albedo with
 * the vertex colors multiplied in (the game multiplies diffuse by `COLOR_0`), the normal in the
 * model's frame, the occlusion and the roughness of the ORM map, and the light it emits (the
 * night windows of a building). The game lights them with its own sun, sky, and fog, so the
 * bake holds no lighting and no view transform. Pure.
 */

/** One material as the bake samples it. */
export interface BakeMaterial {
  readonly baseColor: readonly [number, number, number, number];
  /** Linear RGB and alpha per texel, or undefined without a base color texture. */
  readonly albedo: SampledTexture | undefined;
  /** Tangent-space normal per texel (-1 to 1), or undefined. */
  readonly normal: SampledTexture | undefined;
  /** The occlusion texture (R), or undefined. */
  readonly occlusion: SampledTexture | undefined;
  /** The metallic-roughness texture (roughness in G), or undefined. */
  readonly metalRough: SampledTexture | undefined;
  readonly roughness: number;
  /** Emissive factor (linear RGB): zero for a material that gives no light. */
  readonly emissive: readonly [number, number, number];
  /** The emissive texture (linear RGB), or undefined. */
  readonly emission: SampledTexture | undefined;
  /** `alphaCutoff` for MASK materials; 0 for OPAQUE ones (BLEND is drawn as a cutout at 0.5). */
  readonly cutoff: number;
  readonly doubleSided: boolean;
}

/** A texture as floats, four per texel, rows from the top. */
export interface SampledTexture {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

/** Triangles of the finest level in the model's frame, with every attribute the bake reads. */
export interface BakeMesh {
  /** Three vertices per triangle, three numbers each. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Four numbers per vertex; w is the handedness. Zero when the file has none. */
  readonly tangents: Float32Array;
  readonly uvs: Float32Array;
  /** Linear RGB per vertex; 1 without `COLOR_0`. */
  readonly colors: Float32Array;
  /** The material index of each triangle. */
  readonly materialOf: Uint16Array;
  readonly materials: readonly BakeMaterial[];
}

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, index) => {
  const value = index / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

/** A decoded image as floats: color textures go to linear light, data textures stay as stored. */
export function sampledTexture(
  image: RgbaImage,
  kind: 'color' | 'normal' | 'data',
): SampledTexture {
  const data = new Float32Array(image.width * image.height * 4);
  for (let index = 0; index < image.width * image.height; index += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      const byte = image.data[index * 4 + channel] ?? 0;
      let value: number;
      if (channel === 3) value = byte / 255;
      else if (kind === 'color') value = SRGB_TO_LINEAR[byte] ?? 0;
      else if (kind === 'normal') value = (byte / 255) * 2 - 1;
      else value = byte / 255;
      data[index * 4 + channel] = value;
    }
  }
  return { width: image.width, height: image.height, data };
}

/** Bilinear sample with repeat wrapping, as the game's samplers do. Writes four floats. */
export function sampleBilinear(
  texture: SampledTexture,
  u: number,
  v: number,
  out: Float32Array,
): void {
  const { width, height, data } = texture;
  const x = u * width - 0.5;
  const y = v * height - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const wrapX = (value: number) => ((value % width) + width) % width;
  const wrapY = (value: number) => ((value % height) + height) % height;
  const a = (wrapY(y0) * width + wrapX(x0)) * 4;
  const b = (wrapY(y0) * width + wrapX(x0 + 1)) * 4;
  const c = (wrapY(y0 + 1) * width + wrapX(x0)) * 4;
  const d = (wrapY(y0 + 1) * width + wrapX(x0 + 1)) * 4;
  for (let channel = 0; channel < 4; channel += 1) {
    const top = (data[a + channel] ?? 0) * (1 - fx) + (data[b + channel] ?? 0) * fx;
    const bottom = (data[c + channel] ?? 0) * (1 - fx) + (data[d + channel] ?? 0) * fx;
    out[channel] = top * (1 - fy) + bottom * fy;
  }
}

function textureImage(texture: Texture | null): RgbaImage | undefined {
  const image = texture?.getImage();
  if (texture === null || image === null || image === undefined) return undefined;
  if (texture.getMimeType() !== 'image/png') {
    throw new TypeError(
      `Texture ${texture.getName()} is ${texture.getMimeType()}; the impostor bake reads PNG.`,
    );
  }
  return decodePng(image);
}

function bakeMaterial(material: Material | null): BakeMaterial {
  if (material === null) {
    return {
      baseColor: [1, 1, 1, 1],
      albedo: undefined,
      normal: undefined,
      occlusion: undefined,
      metalRough: undefined,
      roughness: 1,
      emissive: [0, 0, 0],
      emission: undefined,
      cutoff: 0,
      doubleSided: false,
    };
  }
  const albedo = textureImage(material.getBaseColorTexture());
  const normal = textureImage(material.getNormalTexture());
  const occlusion = textureImage(material.getOcclusionTexture());
  const metalRough = textureImage(material.getMetallicRoughnessTexture());
  const [er, eg, eb] = material.getEmissiveFactor();
  // A texture without a factor gives no light (glTF multiplies them): it is not even decoded.
  const lit = er > 0 || eg > 0 || eb > 0;
  const emission = lit ? textureImage(material.getEmissiveTexture()) : undefined;
  const [r, g, b, a] = material.getBaseColorFactor();
  const mode = material.getAlphaMode();
  return {
    baseColor: [r, g, b, a],
    albedo: albedo === undefined ? undefined : sampledTexture(albedo, 'color'),
    normal: normal === undefined ? undefined : sampledTexture(normal, 'normal'),
    occlusion: occlusion === undefined ? undefined : sampledTexture(occlusion, 'data'),
    metalRough: metalRough === undefined ? undefined : sampledTexture(metalRough, 'data'),
    roughness: material.getRoughnessFactor(),
    emissive: [er, eg, eb],
    emission: emission === undefined ? undefined : sampledTexture(emission, 'color'),
    cutoff: mode === 'MASK' ? material.getAlphaCutoff() : mode === 'BLEND' ? 0.5 : 0,
    doubleSided: material.getDoubleSided(),
  };
}

/** The mesh nodes of the finest level: `_LOD0` when the file names levels, else every one. */
function finestNodes(document: Document): Node[] {
  const withMesh = document
    .getRoot()
    .listNodes()
    .filter((node) => node.getMesh() !== null);
  const finest = withMesh.filter((node) => lodOf(node) === 'LOD0');
  return finest.length > 0 ? finest : withMesh.filter((node) => lodOf(node) === 'other');
}

/** Gathers the triangles of the finest level with their attributes, in the model's frame. */
export function bakeMeshOf(document: Document): BakeMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const tangents: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const materialOf: number[] = [];
  const materials: Material[] = [];
  const element: number[] = [];
  for (const node of finestNodes(document)) {
    const m = node.getWorldMatrix();
    const mesh = node.getMesh();
    if (mesh === null) continue;
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES) continue;
      const position = primitive.getAttribute('POSITION');
      if (position === null) continue;
      const normal = primitive.getAttribute('NORMAL');
      const tangent = primitive.getAttribute('TANGENT');
      const uv = primitive.getAttribute('TEXCOORD_0');
      const color = primitive.getAttribute('COLOR_0');
      const material = primitive.getMaterial();
      let materialIndex = material === null ? -1 : materials.indexOf(material);
      if (material !== null && materialIndex < 0) {
        materials.push(material);
        materialIndex = materials.length - 1;
      }
      const indices = primitive.getIndices();
      const count = indices?.getCount() ?? position.getCount();
      for (let corner = 0; corner + 2 < count; corner += 3) {
        for (let k = 0; k < 3; k += 1) {
          const vertex = indices === null ? corner + k : indices.getScalar(corner + k);
          position.getElement(vertex, element);
          const [x = 0, y = 0, z = 0] = element;
          positions.push(
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14],
          );
          // Directions through the linear part; normalized where they are used.
          const direction = (accessor: typeof normal, fallback: readonly number[]) => {
            if (accessor === null) return fallback;
            accessor.getElement(vertex, element);
            const [dx = 0, dy = 0, dz = 0, dw = 1] = element;
            return [
              m[0] * dx + m[4] * dy + m[8] * dz,
              m[1] * dx + m[5] * dy + m[9] * dz,
              m[2] * dx + m[6] * dy + m[10] * dz,
              dw,
            ];
          };
          const [nx = 0, ny = 1, nz = 0] = direction(normal, [0, 1, 0]);
          normals.push(nx, ny, nz);
          const [tx = 0, ty = 0, tz = 0, tw = 1] = direction(tangent, [0, 0, 0, 1]);
          tangents.push(tx, ty, tz, tw);
          if (uv === null) uvs.push(0, 0);
          else {
            uv.getElement(vertex, element);
            uvs.push(element[0] ?? 0, element[1] ?? 0);
          }
          if (color === null) colors.push(1, 1, 1);
          else {
            color.getElement(vertex, element);
            colors.push(element[0] ?? 1, element[1] ?? 1, element[2] ?? 1);
          }
        }
        materialOf.push(material === null ? 0xffff : materialIndex);
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    tangents: Float32Array.from(tangents),
    uvs: Float32Array.from(uvs),
    colors: Float32Array.from(colors),
    materialOf: Uint16Array.from(
      materialOf.map((index) => (index === 0xffff ? materials.length : index)),
    ),
    materials: [...materials.map(bakeMaterial), bakeMaterial(null)],
  };
}

/** The bounding sphere the views frame: the center of the box around the mesh and the farthest vertex. */
export function boundsOf(mesh: BakeMesh): {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly center: Vec3;
  readonly radius: number;
} {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const { positions } = mesh;
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[index + axis] ?? 0;
      min[axis] = Math.min(min[axis] ?? 0, value);
      max[axis] = Math.max(max[axis] ?? 0, value);
    }
  }
  if (positions.length === 0) throw new RangeError('The model has no triangles to bake.');
  const center: Vec3 = [
    ((min[0] ?? 0) + (max[0] ?? 0)) / 2,
    ((min[1] ?? 0) + (max[1] ?? 0)) / 2,
    ((min[2] ?? 0) + (max[2] ?? 0)) / 2,
  ];
  let radius = 0;
  for (let index = 0; index < positions.length; index += 3) {
    radius = Math.max(
      radius,
      Math.hypot(
        (positions[index] ?? 0) - center[0],
        (positions[index + 1] ?? 0) - center[1],
        (positions[index + 2] ?? 0) - center[2],
      ),
    );
  }
  return {
    min: [min[0] ?? 0, min[1] ?? 0, min[2] ?? 0],
    max: [max[0] ?? 0, max[1] ?? 0, max[2] ?? 0],
    center,
    radius,
  };
}

/** What one view holds per pixel after the samples of a pixel are averaged. */
export interface ViewPixels {
  readonly size: number;
  /** Linear albedo RGB and coverage (0 to 1) per pixel. */
  readonly albedo: Float32Array;
  /** Normal in the model's frame (unit, or zero where nothing covers) and occlusion per pixel. */
  readonly normal: Float32Array;
  /**
   * Emitted light (linear RGB, the material's emissive factor times its emissive texture) and
   * coverage per pixel: the windows that light up at night.
   */
  readonly emissive: Float32Array;
  /** Sum of the roughness and the number of samples it was taken from. */
  readonly roughness: { readonly sum: number; readonly samples: number };
}

function normalize3(out: number[], x: number, y: number, z: number): void {
  const length = Math.hypot(x, y, z) || 1;
  out[0] = x / length;
  out[1] = y / length;
  out[2] = z / length;
}

/**
 * Draws the mesh from one view into `size` pixels square, `samples` by `samples` per pixel, and
 * averages them. The sphere of `center` and `radius` fills the picture.
 */
export function renderView(
  mesh: BakeMesh,
  basis: ViewBasis,
  center: Vec3,
  radius: number,
  size: number,
  samples: number,
): ViewPixels {
  const side = size * samples;
  const depth = new Float32Array(side * side).fill(-Infinity);
  const albedo = new Float32Array(side * side * 3);
  const normal = new Float32Array(side * side * 3);
  const occlusion = new Float32Array(side * side);
  const rough = new Float32Array(side * side);
  const glow = new Float32Array(side * side * 3);
  const { positions, normals, tangents, uvs, colors, materialOf, materials } = mesh;
  const triangles = positions.length / 9;
  const sx = new Float64Array(3);
  const sy = new Float64Array(3);
  const sz = new Float64Array(3);
  const texel = new Float32Array(4);
  const n: number[] = [0, 0, 0];
  const t: number[] = [0, 0, 0];
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const material = materials[materialOf[triangle] ?? 0];
    if (material === undefined) continue;
    for (let k = 0; k < 3; k += 1) {
      const at = (triangle * 3 + k) * 3;
      const projected = projectToView(
        [positions[at] ?? 0, positions[at + 1] ?? 0, positions[at + 2] ?? 0],
        basis,
        center,
        radius,
      );
      sx[k] = projected.u * side;
      sy[k] = projected.v * side;
      sz[k] = projected.depth;
    }
    const x0 = sx[0] ?? 0;
    const y0 = sy[0] ?? 0;
    const x1 = sx[1] ?? 0;
    const y1 = sy[1] ?? 0;
    const x2 = sx[2] ?? 0;
    const y2 = sy[2] ?? 0;
    // Signed area in picture rows (v down): negative for a triangle that faces the eye.
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-12) continue;
    const front = area < 0;
    if (!front && !material.doubleSided) continue;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(side - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(side - 1, Math.ceil(Math.max(y0, y1, y2)));
    const base = triangle * 3;
    for (let py = minY; py <= maxY; py += 1) {
      const y = py + 0.5;
      for (let px = minX; px <= maxX; px += 1) {
        const x = px + 0.5;
        const w0 = ((x1 - x) * (y2 - y) - (x2 - x) * (y1 - y)) / area;
        const w1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * (sz[0] ?? 0) + w1 * (sz[1] ?? 0) + w2 * (sz[2] ?? 0);
        const pixel = py * side + px;
        if (z <= (depth[pixel] ?? Infinity)) continue;
        const attribute = (array: Float32Array, stride: number, channel: number) =>
          w0 * (array[base * stride + channel] ?? 0) +
          w1 * (array[(base + 1) * stride + channel] ?? 0) +
          w2 * (array[(base + 2) * stride + channel] ?? 0);
        const u = attribute(uvs, 2, 0);
        const v = attribute(uvs, 2, 1);
        let r = material.baseColor[0];
        let g = material.baseColor[1];
        let b = material.baseColor[2];
        let alpha = material.baseColor[3];
        if (material.albedo !== undefined) {
          sampleBilinear(material.albedo, u, v, texel);
          r *= texel[0] ?? 1;
          g *= texel[1] ?? 1;
          b *= texel[2] ?? 1;
          alpha *= texel[3] ?? 1;
        }
        if (material.cutoff > 0 && alpha < material.cutoff) continue;
        depth[pixel] = z;
        albedo[pixel * 3] = r * attribute(colors, 3, 0);
        albedo[pixel * 3 + 1] = g * attribute(colors, 3, 1);
        albedo[pixel * 3 + 2] = b * attribute(colors, 3, 2);
        normalize3(n, attribute(normals, 3, 0), attribute(normals, 3, 1), attribute(normals, 3, 2));
        let nx = n[0] ?? 0;
        let ny = n[1] ?? 1;
        let nz = n[2] ?? 0;
        const handedness = (tangents[base * 4 + 3] ?? 1) < 0 ? -1 : 1;
        const tx0 = attribute(tangents, 4, 0);
        const ty0 = attribute(tangents, 4, 1);
        const tz0 = attribute(tangents, 4, 2);
        if (material.normal !== undefined && Math.hypot(tx0, ty0, tz0) > 1e-6) {
          // Gram-Schmidt: the tangent made perpendicular to the normal.
          const along = tx0 * nx + ty0 * ny + tz0 * nz;
          normalize3(t, tx0 - nx * along, ty0 - ny * along, tz0 - nz * along);
          const tx = t[0] ?? 1;
          const ty = t[1] ?? 0;
          const tz = t[2] ?? 0;
          const bx = (ny * tz - nz * ty) * handedness;
          const by = (nz * tx - nx * tz) * handedness;
          const bz = (nx * ty - ny * tx) * handedness;
          sampleBilinear(material.normal, u, v, texel);
          const mx = texel[0] ?? 0;
          const my = texel[1] ?? 0;
          const mz = texel[2] ?? 1;
          normalize3(
            n,
            tx * mx + bx * my + nx * mz,
            ty * mx + by * my + ny * mz,
            tz * mx + bz * my + nz * mz,
          );
          nx = n[0] ?? 0;
          ny = n[1] ?? 1;
          nz = n[2] ?? 0;
        }
        // The back of a double-sided card is lit as its front turned around.
        const sign = front ? 1 : -1;
        normal[pixel * 3] = nx * sign;
        normal[pixel * 3 + 1] = ny * sign;
        normal[pixel * 3 + 2] = nz * sign;
        occlusion[pixel] = 1;
        rough[pixel] = material.roughness;
        let gr = material.emissive[0];
        let gg = material.emissive[1];
        let gb = material.emissive[2];
        if (material.emission !== undefined && gr + gg + gb > 0) {
          sampleBilinear(material.emission, u, v, texel);
          gr *= texel[0] ?? 0;
          gg *= texel[1] ?? 0;
          gb *= texel[2] ?? 0;
        }
        glow[pixel * 3] = gr;
        glow[pixel * 3 + 1] = gg;
        glow[pixel * 3 + 2] = gb;
        if (material.occlusion !== undefined) {
          sampleBilinear(material.occlusion, u, v, texel);
          occlusion[pixel] = texel[0] ?? 1;
        }
        if (material.metalRough !== undefined) {
          sampleBilinear(material.metalRough, u, v, texel);
          rough[pixel] = (texel[1] ?? 1) * material.roughness;
        }
      }
    }
  }
  // Average the samples of each pixel.
  const outAlbedo = new Float32Array(size * size * 4);
  const outNormal = new Float32Array(size * size * 4);
  const outEmissive = new Float32Array(size * size * 4);
  let roughSum = 0;
  let roughSamples = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let covered = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let ao = 0;
      let er = 0;
      let eg = 0;
      let eb = 0;
      for (let j = 0; j < samples; j += 1) {
        for (let i = 0; i < samples; i += 1) {
          const sample = (y * samples + j) * side + x * samples + i;
          if ((depth[sample] ?? -Infinity) === -Infinity) continue;
          covered += 1;
          r += albedo[sample * 3] ?? 0;
          g += albedo[sample * 3 + 1] ?? 0;
          b += albedo[sample * 3 + 2] ?? 0;
          nx += normal[sample * 3] ?? 0;
          ny += normal[sample * 3 + 1] ?? 0;
          nz += normal[sample * 3 + 2] ?? 0;
          ao += occlusion[sample] ?? 1;
          er += glow[sample * 3] ?? 0;
          eg += glow[sample * 3 + 1] ?? 0;
          eb += glow[sample * 3 + 2] ?? 0;
          roughSum += rough[sample] ?? 1;
          roughSamples += 1;
        }
      }
      const out = (y * size + x) * 4;
      if (covered === 0) continue;
      outAlbedo[out] = r / covered;
      outAlbedo[out + 1] = g / covered;
      outAlbedo[out + 2] = b / covered;
      outAlbedo[out + 3] = covered / (samples * samples);
      normalize3(n, nx, ny, nz);
      outNormal[out] = n[0] ?? 0;
      outNormal[out + 1] = n[1] ?? 1;
      outNormal[out + 2] = n[2] ?? 0;
      outNormal[out + 3] = ao / covered;
      outEmissive[out] = er / covered;
      outEmissive[out + 1] = eg / covered;
      outEmissive[out + 2] = eb / covered;
      outEmissive[out + 3] = covered / (samples * samples);
    }
  }
  return {
    size,
    albedo: outAlbedo,
    normal: outNormal,
    emissive: outEmissive,
    roughness: { sum: roughSum, samples: roughSamples },
  };
}
