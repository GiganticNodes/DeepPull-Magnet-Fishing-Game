import { useLayoutEffect, useMemo, useRef } from 'react';

import { useEngine, useFrame } from '../../engine/host/engine-context.ts';
import { useDebugVisible } from './debug-visibility.ts';
import { createFrameMeter } from './frame-meter.ts';
import { countDrawnTriangles, type TriangleCounter } from './triangle-counter.ts';
import { worldCounters } from './world-counters.ts';

/**
 * Runs before every other frame callback, so it reads what the whole last frame drew: every
 * render of the frame callbacks after it and the frame's own render, shadow passes included.
 */
const FIRST = -1_000;

/**
 * Measures while the overlay shows. PlayCanvas counts the draw calls of a whole frame, extra
 * renders and shadow passes included, and resets the count when the next frame starts, before
 * any frame callback (`app.stats.drawCalls.total`). Its release build counts no triangles, so
 * the probe counts the triangles of every draw of the device itself and takes them once per
 * frame. Writes `worldCounters`, no React state.
 */
function Probe() {
  const { app } = useEngine();
  const meter = useMemo(() => createFrameMeter(worldCounters, performance.now()), []);
  const triangles = useRef<TriangleCounter | null>(null);

  useLayoutEffect(() => {
    // A rate from an earlier showing is stale: 0 reads as not measured yet.
    worldCounters.fps = 0;
    const counter = countDrawnTriangles(app.graphicsDevice);
    triangles.current = counter;
    return () => {
      triangles.current = null;
      counter.dispose();
    };
  }, [app]);

  useFrame((state) => {
    meter.frame(performance.now(), {
      calls: state.app.stats.drawCalls.total,
      triangles: triangles.current?.take() ?? 0,
    });
    // The resolution the last frame was drawn at: the drawing buffer against the canvas's CSS
    // size, so a lowered pixel ratio or a stretched canvas shows.
    const device = state.app.graphicsDevice;
    const cssWidth = device.clientRect.width;
    worldCounters.canvasWidth = device.width;
    worldCounters.canvasHeight = device.height;
    worldCounters.pixelRatio = cssWidth > 0 ? device.width / cssWidth : 0;
    worldCounters.screenRatio = window.devicePixelRatio;
  }, FIRST);

  return null;
}

/**
 * The measuring side of the debug overlay, inside the world canvas. It mounts its probe only
 * while the overlay shows: hidden, it registers no frame callback, leaves the device as it is,
 * and costs nothing.
 */
export function DebugProbe() {
  return useDebugVisible() ? <Probe /> : null;
}
