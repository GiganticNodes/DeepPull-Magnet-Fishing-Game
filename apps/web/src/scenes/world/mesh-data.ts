import {
  Mesh,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  TYPE_FLOAT32,
  TYPE_INT8,
  TYPE_UINT8,
  type GraphicsDevice,
} from 'playcanvas';

import { SharedMesh } from '../../engine/scene/shared-mesh.ts';

/**
 * Geometry of the region as plain arrays, and its PlayCanvas mesh (ADR 0010). The pure builders
 * of the world (placeholders, roads, channels, terrain chunks) produce non-indexed triangle
 * lists; this turns them into a `Mesh` on a graphics device. Byte arrays stay bytes on the GPU,
 * normalized as three's normalized attributes were: signed for normals, unsigned for colors,
 * and padded to four bytes per vertex.
 */

/** Values of a vertex stream: floats, or normalized signed or unsigned bytes. */
export type StreamData = Float32Array | Int8Array | Uint8Array;

export interface MeshData {
  /** Three floats per vertex. */
  readonly positions: Float32Array;
  /** Three values per vertex. */
  readonly normals?: StreamData;
  /** Three linear channels per vertex. */
  readonly colors?: StreamData;
}

function typeOf(data: StreamData): number {
  if (data instanceof Int8Array) return TYPE_INT8;
  if (data instanceof Uint8Array) return TYPE_UINT8;
  return TYPE_FLOAT32;
}

/**
 * Three bytes per vertex padded to four: a mesh keeps each stream in its own buffer, and a
 * vertex element that is not a multiple of four bytes long is slow on some platforms. The fourth
 * value is `fill` (0 for a normal, full for a color's alpha); the shaders read only three.
 */
function padded<T extends Int8Array | Uint8Array>(data: T, vertices: number, fill: number): T {
  const out = new (data.constructor as new (length: number) => T)(vertices * 4);
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    out[vertex * 4] = data[vertex * 3] ?? 0;
    out[vertex * 4 + 1] = data[vertex * 3 + 1] ?? 0;
    out[vertex * 4 + 2] = data[vertex * 3 + 2] ?? 0;
    out[vertex * 4 + 3] = fill;
  }
  return out;
}

function setStream(
  mesh: Mesh,
  semantic: string,
  data: StreamData,
  vertices: number,
  fill: number,
): void {
  const type = typeOf(data);
  if (data instanceof Float32Array) {
    mesh.setVertexStream(semantic, data, 3, vertices, type, false);
    return;
  }
  mesh.setVertexStream(semantic, padded(data, vertices, fill), 4, vertices, type, true);
}

/** The mesh of some geometry on `device`. The caller owns it. */
export function meshFromData(device: GraphicsDevice, data: MeshData): Mesh {
  const mesh = new Mesh(device);
  const vertices = data.positions.length / 3;
  mesh.setVertexStream(SEMANTIC_POSITION, data.positions, 3, vertices, TYPE_FLOAT32, false);
  if (data.normals !== undefined) setStream(mesh, SEMANTIC_NORMAL, data.normals, vertices, 0);
  if (data.colors !== undefined) setStream(mesh, SEMANTIC_COLOR, data.colors, vertices, 255);
  mesh.update();
  return mesh;
}

/**
 * A mesh built once per graphics device from geometry built on first use and shared by every
 * placement (`SharedMesh`): the placeholders of the region, which every visit draws the same.
 */
export function sharedMeshOf(name: string, build: () => MeshData): SharedMesh {
  let data: MeshData | undefined;
  return new SharedMesh(name, (device) => {
    data ??= build();
    return meshFromData(device, data);
  });
}
