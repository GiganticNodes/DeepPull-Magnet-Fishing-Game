import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';

import { useDebugVisible } from './debug-visibility.ts';
import { createFrameMeter } from './frame-meter.ts';
import { worldCounters } from './world-counters.ts';

/**
 * Runs before every other frame callback, so it reads what the whole last frame drew: every
 * render of the frame callbacks after it and the frame's own render, shadow passes included.
 */
const FIRST = -1_000;

/**
 * Measures while the overlay shows: the renderer stops resetting its counters at each render,
 * and the probe reads and resets them once per frame instead, so a frame with extra renders
 * (an environment map, a shadow pass) is counted whole. Writes `worldCounters`, no React state.
 */
function Probe() {
  const gl = useThree((state) => state.gl);
  const meter = useMemo(() => createFrameMeter(worldCounters, performance.now()), []);

  useEffect(() => {
    // A rate from an earlier showing is stale: 0 reads as not measured yet.
    worldCounters.fps = 0;
    gl.info.autoReset = false;
    gl.info.reset();
    return () => {
      gl.info.autoReset = true;
    };
  }, [gl]);

  useFrame(() => {
    const { render } = gl.info;
    meter.frame(performance.now(), render);
    gl.info.reset();
  }, FIRST);

  return null;
}

/**
 * The measuring side of the debug overlay, inside the world canvas. It mounts its probe only
 * while the overlay shows: hidden, it registers no frame callback and costs nothing.
 */
export function DebugProbe() {
  return useDebugVisible() ? <Probe /> : null;
}
