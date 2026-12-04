import { useEffect, useState } from 'react';

import { useAction } from '../../systems/input/input.ts';
import { readDeviceHints } from '../../systems/quality.ts';
import { toggleDebug, useDebugVisible } from './debug-visibility.ts';
import { FPS_FLOOR, overlayRows } from './overlay-rows.ts';
import { worldCounters, type WorldCounters } from './world-counters.ts';
import './debug-overlay.css';

/** How often the readout copies the counters, in milliseconds: four times a second. */
const READ_EVERY_MS = 250;

/** The frame rate this device must hold: a phone 30, everything else 60 (PRD 19). */
const fpsFloor = (): number =>
  readDeviceHints().coarsePointer ? FPS_FLOOR.phone : FPS_FLOOR.desktop;

function snapshot(): WorldCounters {
  return { ...worldCounters };
}

/** The numbers, read a few times per second from what the probe in the canvas measured. */
function Readout() {
  const [counters, setCounters] = useState(snapshot);
  const [floor] = useState(fpsFloor);

  useEffect(() => {
    const timer = setInterval(() => {
      setCounters(snapshot());
    }, READ_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);

  return (
    // Inline, so it beats the board rule that gives its children the pointer.
    <dl className="dp-debug" aria-label="Frame stats" style={{ pointerEvents: 'none' }}>
      {overlayRows(counters, floor).map((row) => (
        <div
          key={row.key}
          className={row.over ? 'dp-debug__row dp-debug__row--over' : 'dp-debug__row'}
        >
          <dt>{row.label}</dt>
          <dd>
            {row.value}
            {row.budget === undefined ? null : (
              <span className="dp-debug__budget"> / {row.budget}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The debug overlay of ADR 0003 above the world canvas: fps, draw calls, triangles, and loaded
 * chunks, with a value past its PRD 19 budget marked in rust. The debug key (F3 by default)
 * shows and hides it. Hidden, it renders nothing and runs no timer. It is part of the landing
 * bundle, so it imports no engine code.
 */
export function DebugOverlay() {
  const visible = useDebugVisible();
  useAction('debug', toggleDebug);
  return visible ? <Readout /> : null;
}
