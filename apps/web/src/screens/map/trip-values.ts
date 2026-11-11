/** Values of the travel progress (style guide: values over sentences). */

const SECONDS_PER_MINUTE = 60;
/** Distances below a kilometer show in steps of this many meters, so they do not flicker. */
const DISTANCE_STEP_METERS = 10;

/** A countdown as minutes and seconds: `2:05`, `0:00`. Negative values count as zero. */
export function formatCountdown(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(whole / SECONDS_PER_MINUTE);
  const rest = whole % SECONDS_PER_MINUTE;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/** Meters left, rounded for display: whole tens below a kilometer, never negative. */
export function roundedMeters(meters: number): number {
  return Math.max(0, Math.round(meters / DISTANCE_STEP_METERS) * DISTANCE_STEP_METERS);
}
