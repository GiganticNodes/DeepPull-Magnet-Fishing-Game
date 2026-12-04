import {
  PRIMITIVE_TRIANGLES,
  PRIMITIVE_TRIFAN,
  PRIMITIVE_TRISTRIP,
  type GraphicsDevice,
} from 'playcanvas';

/**
 * Counts the triangles the graphics device draws, for the debug overlay (ADR 0003 "Measure").
 * PlayCanvas's release build counts draw calls (`app.stats.drawCalls.total`) but no triangles,
 * so the probe watches every draw of the device while the overlay shows: the forward passes,
 * the shadow passes, and full screen quads, as three's `renderer.info` counted them. Each draw
 * adds the index (or vertex) count of the primitive it draws, divided by three, times its
 * instances. Hidden, the overlay leaves the device untouched.
 */

/**
 * The triangles one draw puts on screen, as three's `WebGLInfo` counted them: a list of
 * triangles has `count / 3`, a strip or a fan `count - 2`, other primitives (lines, points)
 * none. `instances` is the instance count of an instanced draw (0 draws nothing) and undefined
 * for a plain draw.
 */
export function trianglesOfDraw(type: number, count: number, instances?: number): number {
  const times = instances ?? 1;
  if (times <= 0 || count <= 0) return 0;
  switch (type) {
    case PRIMITIVE_TRIANGLES:
      return (count / 3) * times;
    case PRIMITIVE_TRISTRIP:
    case PRIMITIVE_TRIFAN:
      return Math.max(0, count - 2) * times;
    default:
      return 0;
  }
}

export interface TriangleCounter {
  /** The triangles drawn since the last call (or since counting began), and starts again. */
  readonly take: () => number;
  /** Stops counting and gives the device its own `draw` back. */
  readonly dispose: () => void;
}

type Draw = GraphicsDevice['draw'];

/**
 * Starts counting the triangles `device` draws. Multi-draw calls (draw commands, which the game
 * does not use) keep their counts on the GPU side and are not counted.
 */
export function countDrawnTriangles(device: GraphicsDevice): TriangleCounter {
  // The device's own `draw` property, if it had one (it normally draws through its class).
  const ownDraw = Object.getOwnPropertyDescriptor(device, 'draw');
  const draw = device.draw.bind(device);
  let triangles = 0;
  let counting = true;

  const counted: Draw = (...args: Parameters<Draw>) => {
    const [primitive, , instances, commands] = args;
    if (counting && commands === undefined) {
      triangles += trianglesOfDraw(primitive.type, primitive.count, instances);
    }
    draw(...args);
  };
  device.draw = counted;

  return {
    take() {
      const drawn = triangles;
      triangles = 0;
      return drawn;
    },
    dispose() {
      counting = false;
      // Something that wrapped the device after us keeps working: our wrapper only passes on.
      if (device.draw !== counted) return;
      if (ownDraw === undefined) Reflect.deleteProperty(device, 'draw');
      else Object.defineProperty(device, 'draw', ownDraw);
    },
  };
}
