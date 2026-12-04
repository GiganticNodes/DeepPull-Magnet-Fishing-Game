import {
  NullGraphicsDevice,
  PRIMITIVE_LINES,
  PRIMITIVE_POINTS,
  PRIMITIVE_TRIANGLES,
  PRIMITIVE_TRIFAN,
  PRIMITIVE_TRISTRIP,
  type DrawCommands,
  type GraphicsDevice,
} from 'playcanvas';
import { describe, expect, it } from 'vitest';

import { countDrawnTriangles, trianglesOfDraw } from './triangle-counter.ts';

function primitive(type: number, count: number) {
  return { type, base: 0, count, indexed: true };
}

/** A device seen as the renderer sees it: through the base class's `draw` signature. */
function nullDevice(): GraphicsDevice {
  return new NullGraphicsDevice({ width: 1, height: 1 });
}

describe('triangles of a draw', () => {
  it('count lists, strips, and fans as three did, times the instances', () => {
    expect(trianglesOfDraw(PRIMITIVE_TRIANGLES, 36)).toBe(12);
    expect(trianglesOfDraw(PRIMITIVE_TRIANGLES, 36, 50)).toBe(600);
    expect(trianglesOfDraw(PRIMITIVE_TRISTRIP, 6)).toBe(4);
    expect(trianglesOfDraw(PRIMITIVE_TRIFAN, 5, 2)).toBe(6);
  });

  it('count nothing for lines, points, empty draws, and zero instances', () => {
    expect(trianglesOfDraw(PRIMITIVE_LINES, 24)).toBe(0);
    expect(trianglesOfDraw(PRIMITIVE_POINTS, 24)).toBe(0);
    expect(trianglesOfDraw(PRIMITIVE_TRIANGLES, 0)).toBe(0);
    expect(trianglesOfDraw(PRIMITIVE_TRIANGLES, 36, 0)).toBe(0);
    expect(trianglesOfDraw(PRIMITIVE_TRISTRIP, 1)).toBe(0);
  });
});

describe('triangle counter', () => {
  it('sums every draw of the device until taken, and gives the device back', () => {
    const device = nullDevice();
    const own = Object.prototype.hasOwnProperty.call(device, 'draw');
    const counter = countDrawnTriangles(device);

    device.draw(primitive(PRIMITIVE_TRIANGLES, 36));
    device.draw(primitive(PRIMITIVE_TRIANGLES, 6), undefined, 100);
    device.draw(primitive(PRIMITIVE_LINES, 12));
    expect(counter.take()).toBe(12 + 200);
    expect(counter.take()).toBe(0);

    // A multi-draw keeps its counts on the GPU side: not counted.
    device.draw(primitive(PRIMITIVE_TRIANGLES, 36), undefined, 1, {} as DrawCommands);
    expect(counter.take()).toBe(0);

    counter.dispose();
    expect(Object.prototype.hasOwnProperty.call(device, 'draw')).toBe(own);
    device.draw(primitive(PRIMITIVE_TRIANGLES, 36));
    expect(counter.take()).toBe(0);
    device.destroy();
  });

  it('only passes draws on once a later wrapper sits above it', () => {
    const device = nullDevice();
    const counter = countDrawnTriangles(device);
    const inner = device.draw.bind(device);
    let outer = 0;
    device.draw = (...args) => {
      outer += 1;
      inner(...args);
    };
    counter.dispose();
    device.draw(primitive(PRIMITIVE_TRIANGLES, 3));
    expect(outer).toBe(1);
    expect(counter.take()).toBe(0);
    device.destroy();
  });
});
