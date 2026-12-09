import './speedometer.css';

import { useEffect, useMemo, useRef, useState } from 'react';

import { useWorldStore } from '../../state/world-store.ts';
import { toKmh } from '../../systems/driving/powertrain.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import {
  DIAL_END,
  DIAL_START,
  arcPath,
  dialMaxKmh,
  dialPoint,
  dialTicks,
  needleAngle,
  shownKmh,
  smoothSpeed,
} from './speedometer-dial.ts';

/** The dial is drawn in a 100 by 100 box around this center. */
const CENTER = 50;
const ARC_RADIUS = 43;
const TICK_OUTER = 43;
const TICK_MAJOR = 37;
const TICK_MINOR = 40;
const LABEL_RADIUS = 26;
const NEEDLE_INNER = 33;
const NEEDLE_OUTER = 44;

/**
 * The speedometer at the bottom right while the player drives (ADR 0004, minimal HUD): a round
 * dial carved in a dark stone slab with a gold needle, the speed in km/h, and the gear. It reads
 * the driven vehicle's physics (`vehicleTelemetry`, written every physics step) once per frame
 * and moves the needle and the number directly, without a React render per frame. Off chain and
 * public: nothing here touches the chain.
 */
export function Speedometer() {
  const driving = useWorldStore((store) => store.mode === 'driving');
  return driving ? <SpeedDial /> : null;
}

function SpeedDial() {
  const [maxKmh, setMaxKmh] = useState(() => dialMaxKmh(vehicleTelemetry.topSpeed));
  const root = useRef<HTMLDivElement | null>(null);
  const needle = useRef<SVGGElement | null>(null);
  const fill = useRef<SVGPathElement | null>(null);
  const number = useRef<HTMLSpanElement | null>(null);
  const gear = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    let shown = Number.NaN;
    let printed = -1;
    let printedGear = '';
    let present: boolean | undefined;
    const tick = (now: number) => {
      const delta = Math.min(1, (now - last) / 1_000);
      last = now;
      const telemetry = vehicleTelemetry;
      if (telemetry.present !== present) {
        present = telemetry.present;
        root.current?.toggleAttribute('hidden', !present);
      }
      const scale = dialMaxKmh(telemetry.topSpeed);
      if (scale !== maxKmh) setMaxKmh(scale);
      shown = smoothSpeed(shown, Math.abs(toKmh(telemetry.speed)), delta);
      const angle = needleAngle(shown, maxKmh);
      needle.current?.setAttribute('transform', `rotate(${angle.toFixed(2)} ${CENTER} ${CENTER})`);
      fill.current?.setAttribute(
        'stroke-dashoffset',
        (1 - (angle - DIAL_START) / (DIAL_END - DIAL_START)).toFixed(4),
      );
      const value = shownKmh(telemetry.speed);
      if (value !== printed && number.current !== null) {
        printed = value;
        number.current.textContent = String(value);
      }
      if (telemetry.gear !== printedGear && gear.current !== null) {
        printedGear = telemetry.gear;
        gear.current.textContent = printedGear;
        root.current?.toggleAttribute('data-reverse', printedGear === 'R');
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [maxKmh]);

  const ticks = useMemo(() => dialTicks(maxKmh), [maxKmh]);
  const track = arcPath(CENTER, ARC_RADIUS, DIAL_START, DIAL_END);
  return (
    <div
      ref={root}
      className="dp-speedo dp-slab dp-slab--md dp-stone--stone"
      role="group"
      aria-label="Speedometer"
    >
      <svg className="dp-speedo__dial" viewBox="0 0 100 100" aria-hidden="true">
        <path className="dp-speedo__groove" d={track} />
        <path className="dp-speedo__track" d={track} />
        <path
          ref={fill}
          className="dp-speedo__fill"
          d={track}
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1}
        />
        {ticks.map((mark) => {
          const outer = dialPoint(CENTER, TICK_OUTER, mark.angle);
          const inner = dialPoint(CENTER, mark.major ? TICK_MAJOR : TICK_MINOR, mark.angle);
          const at = dialPoint(CENTER, LABEL_RADIUS, mark.angle);
          return (
            <g key={mark.kmh}>
              <line
                className={
                  mark.major ? 'dp-speedo__tick dp-speedo__tick--major' : 'dp-speedo__tick'
                }
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
              />
              {mark.label === undefined ? null : (
                <text className="dp-speedo__label" x={at.x} y={at.y}>
                  {mark.label}
                </text>
              )}
            </g>
          );
        })}
        <g
          ref={needle}
          className="dp-speedo__needle"
          transform={`rotate(${DIAL_START} ${CENTER} ${CENTER})`}
        >
          <line
            className="dp-speedo__needle-edge"
            x1={CENTER}
            y1={CENTER - NEEDLE_INNER}
            x2={CENTER}
            y2={CENTER - NEEDLE_OUTER}
          />
          <line
            className="dp-speedo__needle-core"
            x1={CENTER}
            y1={CENTER - NEEDLE_INNER}
            x2={CENTER}
            y2={CENTER - NEEDLE_OUTER}
          />
        </g>
      </svg>
      <span className="dp-speedo__readout">
        <span ref={number} className="dp-speedo__value">
          0
        </span>
        <span className="dp-speedo__unit">km/h</span>
      </span>
      <span ref={gear} className="dp-speedo__gear" />
    </div>
  );
}
