/**
 * The in game clock of the living world (PRD 5.3): one in game day lasts 24 real minutes, so one
 * real second is one in game minute. The time of day is a pure function of the chain clock, the
 * same for every player and every load, and never of game state (CLAUDE.md section 9). The
 * badges of PRD 8.16 that depend on it (Night Owl) read the block time of the player's own casts
 * through the same functions, so what the sky showed is what the badge counts. The world shows
 * these rules at the time of one smooth clock steered toward the chain (`smooth-clock.ts`,
 * `world-time.ts`), never at raw block readings, which stall and jump.
 *
 * The region lies in the XZ plane with Y up and north at -Z (`world-layout.ts`), so east is +X
 * and south is +Z: the sun rises in the east, stands in the south at noon, and sets in the west.
 */

/** Real seconds per in game day (PRD 5.3: 24 real minutes). */
export const GAME_DAY_SECONDS = 24 * 60;

/** In game hour the sun rises: a long summer day keeps most of the play in daylight. */
export const SUNRISE_HOUR = 5.5;
/** In game hour the sun sets. */
export const SUNSET_HOUR = 20;
/** Height of the sun at noon, in degrees. */
export const NOON_ELEVATION_DEGREES = 60;
/** Depth of the sun below the horizon at midnight, in degrees. */
export const MIDNIGHT_DEPTH_DEGREES = 40;
/**
 * Below this elevation it is night: the end of civil twilight, when the street lamps are fully
 * lit and the fireflies are out. Night lasts from about 20:27 to 05:03.
 */
export const NIGHT_ELEVATION_DEGREES = -6;

const DAY_HOURS = SUNSET_HOUR - SUNRISE_HOUR;
const NIGHT_HOURS = 24 - DAY_HOURS;
const DEG = Math.PI / 180;

/** The parts of the day the world shows (PRD 5.3): morning fog, day, golden hour, night. */
export type DayPhase = 'night' | 'dawn' | 'day' | 'golden' | 'dusk';

/** The in game hour at a time of the chain clock, from 0 (midnight) up to but not including 24. */
export function gameHourAt(seconds: number): number {
  const days = seconds / GAME_DAY_SECONDS;
  return (days - Math.floor(days)) * 24;
}

/** The chain time of the start of the in game day that holds `seconds`. */
export function gameDayStart(seconds: number): number {
  return Math.floor(seconds / GAME_DAY_SECONDS) * GAME_DAY_SECONDS;
}

/** Wraps any hour into 0 up to but not including 24. */
export function wrapHour(hour: number): number {
  return hour - Math.floor(hour / 24) * 24;
}

/**
 * Elevation of the sun above the horizon at an hour, in degrees: a half sine from sunrise to
 * sunset that peaks at `NOON_ELEVATION_DEGREES`, and a half sine below the horizon at night.
 */
export function sunElevation(hour: number): number {
  const h = wrapHour(hour);
  if (h >= SUNRISE_HOUR && h < SUNSET_HOUR) {
    return NOON_ELEVATION_DEGREES * Math.sin((Math.PI * (h - SUNRISE_HOUR)) / DAY_HOURS);
  }
  const sinceSunset = wrapHour(h - SUNSET_HOUR);
  return -MIDNIGHT_DEPTH_DEGREES * Math.sin((Math.PI * sinceSunset) / NIGHT_HOURS);
}

/**
 * Azimuth of the sun in radians, measured from east (+X) toward south (+Z): 0 at sunrise, PI at
 * sunset, and on through north under the horizon at night.
 */
export function sunAzimuth(hour: number): number {
  const h = wrapHour(hour);
  if (h >= SUNRISE_HOUR && h < SUNSET_HOUR) return (Math.PI * (h - SUNRISE_HOUR)) / DAY_HOURS;
  return Math.PI + (Math.PI * wrapHour(h - SUNSET_HOUR)) / NIGHT_HOURS;
}

/**
 * The unit vector from the ground toward the sun at an hour, written into `out`. Below the
 * horizon its Y is negative. The moon stands opposite: the negated vector.
 */
export function sunDirectionInto(hour: number, out: [number, number, number]): void {
  const elevation = sunElevation(hour) * DEG;
  const azimuth = sunAzimuth(hour);
  const flat = Math.cos(elevation);
  out[0] = Math.cos(azimuth) * flat;
  out[1] = Math.sin(elevation);
  out[2] = Math.sin(azimuth) * flat;
}

/** True when the sun is below `NIGHT_ELEVATION_DEGREES`. */
export function isNightHour(hour: number): boolean {
  return sunElevation(hour) < NIGHT_ELEVATION_DEGREES;
}

/** True at night on the in game clock of a chain time: the rule of the Night Owl badge. */
export function isNightAt(seconds: number): boolean {
  return isNightHour(gameHourAt(seconds));
}

/** The golden hour ends when the sun stands this high, counted from sunset backward. */
const GOLDEN_ELEVATION_DEGREES = 15;
/** The morning fog phase lasts until this hour. */
const DAWN_END_HOUR = 8.5;

/** The part of the day at an hour. */
export function dayPhase(hour: number): DayPhase {
  const h = wrapHour(hour);
  const elevation = sunElevation(h);
  if (elevation < NIGHT_ELEVATION_DEGREES) return 'night';
  const morning = h < 12;
  if (morning) return h < DAWN_END_HOUR ? 'dawn' : 'day';
  if (elevation < 0) return 'dusk';
  return elevation < GOLDEN_ELEVATION_DEGREES ? 'golden' : 'day';
}

/**
 * How thick the morning fog is at an hour, 0 to 1: it rises before sunrise, lies thickest from
 * 06:00 to 07:30, and burns off by 09:00.
 */
export function morningFog(hour: number): number {
  const h = wrapHour(hour);
  return smoothstep(4.5, 6, h) * (1 - smoothstep(7.5, 9, h));
}

/** The clock face of an hour as `HH:MM`, to the whole minute (one real second at the game's rate). */
export function formatGameClock(hour: number): string {
  // The nudge keeps a whole minute from reading as the one before through rounding error.
  const total = Math.floor(wrapHour(hour) * 60 + 1e-6) % (24 * 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Hermite step from 0 at `edge0` to 1 at `edge1`; the edges may be given in either order. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
