import {
  NullGraphicsDevice,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  SEMANTIC_TEXCOORD5,
  TYPE_FLOAT32,
  TYPE_INT8,
  TYPE_UINT8,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { meshFromArrays } from './mesh-data.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

function elementOf(semantic: string, data: Parameters<typeof meshFromArrays>[1]) {
  const mesh = meshFromArrays(device, data);
  const elements = mesh.vertexBuffer.format.elements;
  return elements.find((element) => element.name === semantic);
}

describe('meshFromArrays', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]);

  it('keeps float streams at three values per vertex', () => {
    const position = elementOf(SEMANTIC_POSITION, { positions });
    expect(position?.numComponents).toBe(3);
    expect(position?.dataType).toBe(TYPE_FLOAT32);
  });

  it('pads byte streams to four normalized values per vertex', () => {
    const data = {
      positions,
      normals: new Int8Array([0, 127, 0, 0, 127, 0, 0, 127, 0]),
      colors: new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255]),
    };
    const normal = elementOf(SEMANTIC_NORMAL, data);
    const color = elementOf(SEMANTIC_COLOR, data);
    expect(normal?.numComponents).toBe(4);
    expect(normal?.dataType).toBe(TYPE_INT8);
    expect(normal?.normalize).toBe(true);
    expect(color?.numComponents).toBe(4);
    expect(color?.dataType).toBe(TYPE_UINT8);
    expect(color?.size).toBe(4);
  });

  it('keeps RGBA float colors at four values and indexes triangles', () => {
    const data = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      colors: new Float32Array(16).fill(0.5),
      indices: new Uint16Array([0, 2, 1, 1, 2, 3]),
    };
    const mesh = meshFromArrays(device, data);
    const color = mesh.vertexBuffer.format.elements.find(
      (element) => element.name === SEMANTIC_COLOR,
    );
    expect(color?.numComponents).toBe(4);
    expect(color?.dataType).toBe(TYPE_FLOAT32);
    expect(mesh.vertexBuffer.numVertices).toBe(4);
    expect(mesh.primitive[0]?.count).toBe(6);
    expect(mesh.primitive[0]?.indexed).toBe(true);
  });

  it("adds a material's own float streams at their component count (bug 117)", () => {
    const surface = new Float32Array([0, -1, 0, 1, 1, 0, 5, 0, 2, 1, 5, 0]);
    const stream = elementOf(SEMANTIC_TEXCOORD5, {
      positions,
      streams: [{ semantic: SEMANTIC_TEXCOORD5, data: surface, components: 4 }],
    });
    expect(stream?.numComponents).toBe(4);
    expect(stream?.dataType).toBe(TYPE_FLOAT32);
    expect(stream?.normalize).toBe(false);
  });
});
