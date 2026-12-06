import {
  Mesh,
  PRIMITIVE_TRIANGLES,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  TYPE_FLOAT32,
  TYPE_INT8,
  TYPE_UINT8,
  type GraphicsDevice,
} from 'playcanvas';

/**
 * Geometry built by the game itself as plain arrays, and its PlayCanvas mesh (ADR 0010): the
 * placeholders, roads, channels, terrain chunks, kit parts, and vehicles. The pure builders run
 * without a graphics device; `meshFromArrays` turns their output into a `Mesh` on one. Byte
 * arrays stay bytes on the GPU, normalized as three's normalized attributes were: signed for
 * normals, unsigned for colors, and padded to four bytes per vertex.
 */

/** Values of a vertex stream: floats, or normalized signed or unsigned bytes. */
export type StreamData = Float32Array | Int8Array | Uint8Array;

export interface MeshArrays {
  /** Three floats per vertex. */
  readonly positions: Float32Array;
  /** Three values per vertex. */
  readonly normals?: StreamData;
  /** Three or four linear channels per vertex (RGB, or RGBA). */
  readonly colors?: StreamData;
  /** Three indices per triangle; without them, every three vertices make a triangle. */
  readonly indices?: Uint16Array | Uint32Array;
  /**
   * More float streams for a material's own attributes (`Material.setAttribute`), such as the
   * road's surface data on a texture coordinate semantic: `components` floats per vertex.
   */
  readonly streams?: readonly MeshStream[];
}

/** A float vertex stream of its own semantic. */
export interface MeshStream {
  readonly semantic: string;
  readonly data: Float32Array;
  readonly components: number;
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
  const components = vertices === 0 ? 3 : data.length / vertices;
  const type = typeOf(data);
  if (data instanceof Float32Array) {
    mesh.setVertexStream(semantic, data, components, vertices, type, false);
    return;
  }
  const four = components === 4 ? data : padded(data, vertices, fill);
  mesh.setVertexStream(semantic, four, 4, vertices, type, true);
}

/** The mesh of some geometry on `device`. The caller owns it. */
export function meshFromArrays(device: GraphicsDevice, data: MeshArrays): Mesh {
  const mesh = new Mesh(device);
  const vertices = data.positions.length / 3;
  mesh.setVertexStream(SEMANTIC_POSITION, data.positions, 3, vertices, TYPE_FLOAT32, false);
  if (data.normals !== undefined) setStream(mesh, SEMANTIC_NORMAL, data.normals, vertices, 0);
  if (data.colors !== undefined) setStream(mesh, SEMANTIC_COLOR, data.colors, vertices, 255);
  for (const stream of data.streams ?? []) {
    mesh.setVertexStream(
      stream.semantic,
      stream.data,
      stream.components,
      vertices,
      TYPE_FLOAT32,
      false,
    );
  }
  if (data.indices !== undefined) mesh.setIndices(data.indices);
  mesh.update(PRIMITIVE_TRIANGLES);
  return mesh;
}
