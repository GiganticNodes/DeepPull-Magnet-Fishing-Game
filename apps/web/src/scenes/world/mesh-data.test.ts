import {
  NullGraphicsDevice,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  TYPE_FLOAT32,
  TYPE_INT8,
  TYPE_UINT8,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { meshFromData } from './mesh-data.ts';

const device = new NullGraphicsDevice({ width: 1, height: 1 });

function elementOf(semantic: string, data: Parameters<typeof meshFromData>[1]) {
  const mesh = meshFromData(device, data);
  const elements = mesh.vertexBuffer.format.elements;
  return elements.find((element) => element.name === semantic);
}

describe('meshFromData', () => {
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
});
