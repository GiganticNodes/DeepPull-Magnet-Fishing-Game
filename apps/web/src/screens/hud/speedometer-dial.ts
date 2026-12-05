import { toKmh } from '../../systems/driving/powertrain.ts';

/**
 * The speedometer's dial (pure): its scale for a vehicle, the needle's angle for a speed, the
 * smoothing that keeps the needle from jittering, and the number it shows. Angles are degrees
 * clockwise from straight up; the dial sweeps from `DIAL_START` to `DIAL_END`.
 */

export const DIAL_START = -135;
export const DIAL_END = 135;
export const DIAL_SWEEP = DIAL_END - DIAL_START;

/** The scale reaches this far past the top speed, so that a descent still reads. */
const SCALE_HEADROOM = 1.15;
/** The scale ends on a multiple of this, km/h. */
const SCALE_STEP = 20;
const SCALE_MIN = 60;
/** How fast the needle follows the speed, per second: about a sixth of a second behind. */
export const NEEDLE_RATE = 6;
/** The number shows 0 below this, km/h: a vehicle at rest still trembles on its springs. */
const STILL_KMH = 0.5;

/** The end of the dial's scale for a vehicle of this top speed (m/s), km/h. */
export function dialMaxKmh(topSpeed: number): number {
  const wanted = Math.max(SCALE_MIN, toKmh(Math.max(0, topSpeed)) * SCALE_HEADROOM);
  return Math.ceil(wanted / SCALE_STEP) * SCALE_STEP;
}

/** The needle's angle for a speed in km/h (its size: reverse reads the same way), degrees. */
export function needleAngle(kmh: number, maxKmh: number): number {
  if (maxKmh <= 0) return DIAL_START;
  const share = Math.min(1, Math.max(0, Math.abs(kmh) / maxKmh));
  return DIAL_START + DIAL_SWEEP * share;
}

/**
 * Eases the shown speed toward the measured one, independent of the frame rate. A long frame
 * (a hidden tab) jumps straight to the speed.
 */
export function smoothSpeed(shown: number, measured: number, delta: number): number {
  if (!Number.isFinite(shown)) return measured;
  return shown + (measured - shown) * (1 - Math.exp(-NEEDLE_RATE * Math.max(0, delta)));
}

/** The whole km/h to print for a speed in m/s: its size, 0 while the vehicle barely moves. */
export function shownKmh(metersPerSecond: number): number {
  const kmh = Math.abs(toKmh(metersPerSecond));
  return kmh < STILL_KMH ? 0 : Math.round(kmh);
}

/** One mark of the scale. */
export interface DialTick {
  readonly kmh: number;
  readonly angle: number;
  /** A long mark; the labelled ones carry their number. */
  readonly major: boolean;
  readonly label: string | undefined;
}

/**
 * The marks of a scale: a short one every 10 km/h, a long one every 20, and a number every 20
 * on a short scale or every 40 on a long one (so they never crowd).
 */
export function dialTicks(maxKmh: number): readonly DialTick[] {
  const labelEvery = maxKmh > 100 ? 40 : 20;
  const ticks: DialTick[] = [];
  for (let kmh = 0; kmh <= maxKmh; kmh += 10) {
    const major = kmh % 20 === 0;
    const labelled = kmh % labelEvery === 0 && kmh < maxKmh;
    ticks.push({
      kmh,
      angle: needleAngle(kmh, maxKmh),
      major,
      label: labelled ? String(kmh) : undefined,
    });
  }
  return ticks;
}

/** A point on a circle around the dial's center, at an angle clockwise from up. */
export function dialPoint(
  center: number,
  radius: number,
  angle: number,
): { readonly x: number; readonly y: number } {
  const radians = (angle * Math.PI) / 180;
  return { x: center + radius * Math.sin(radians), y: center - radius * Math.cos(radians) };
}

/** An SVG path of the arc between two angles (clockwise), rounded to 0.01. */
export function arcPath(center: number, radius: number, from: number, to: number): string {
  const start = dialPoint(center, radius, from);
  const end = dialPoint(center, radius, to);
  const large = to - from > 180 ? 1 : 0;
  const round = (value: number) => Math.round(value * 100) / 100;
  return `M ${round(start.x)} ${round(start.y)} A ${radius} ${radius} 0 ${large} 1 ${round(end.x)} ${round(end.y)}`;
}
