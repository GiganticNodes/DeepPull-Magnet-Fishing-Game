/** Display helpers. They format public numbers and values the player has decrypted. */

const GRAMS_PER_KILOGRAM = 1_000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/** Coins with thousands separators: `12,500`. */
export function formatCoins(coins: bigint): string {
  return coins.toLocaleString('en-US');
}

/** A weight in the unit a player reads at a glance: `50 g`, `1.2 kg`, `700 kg`. */
export function formatWeight(grams: number): string {
  if (grams < GRAMS_PER_KILOGRAM) return `${grams} g`;
  const kilograms = grams / GRAMS_PER_KILOGRAM;
  return `${Number.isInteger(kilograms) ? kilograms : kilograms.toFixed(1)} kg`;
}

/** A waiting time: `45 s`, `2 min 5 s`, `1 h 30 min`, `29 days 23 h`. Negative values count as zero. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  if (whole < SECONDS_PER_MINUTE) return `${whole} s`;
  const minutes = Math.floor(whole / SECONDS_PER_MINUTE);
  const restSeconds = whole % SECONDS_PER_MINUTE;
  if (minutes < MINUTES_PER_HOUR) {
    return restSeconds === 0 ? `${minutes} min` : `${minutes} min ${restSeconds} s`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const restMinutes = minutes % MINUTES_PER_HOUR;
  if (hours < HOURS_PER_DAY) {
    return restMinutes === 0 ? `${hours} h` : `${hours} h ${restMinutes} min`;
  }
  const days = Math.floor(hours / HOURS_PER_DAY);
  const restHours = hours % HOURS_PER_DAY;
  const dayWord = days === 1 ? 'day' : 'days';
  return restHours === 0 ? `${days} ${dayWord}` : `${days} ${dayWord} ${restHours} h`;
}

const METERS_PER_KILOMETER = 1_000;

/** A road distance: `800 m`, `1.5 km`, `5 km`. */
export function formatDistance(meters: number): string {
  if (meters < METERS_PER_KILOMETER) return `${meters} m`;
  const kilometers = meters / METERS_PER_KILOMETER;
  return `${Number.isInteger(kilometers) ? kilometers : kilometers.toFixed(1)} km`;
}

/** A share from 0 to 1 as a whole percentage: `75%`. */
export function formatPercent(share: number): string {
  return `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`;
}

const GRID_COLUMNS = 'ABCDEFGHIJKL';

/**
 * The name of a lake cell: a column letter and a row number, `A1` at the far left corner and
 * `L12` at the near right one. The cell index is `row * 12 + column`.
 */
export function formatCell(cell: number): string {
  const column = cell % GRID_COLUMNS.length;
  const row = Math.floor(cell / GRID_COLUMNS.length);
  return `${GRID_COLUMNS.charAt(column)}${row + 1}`;
}

/** An address shortened for display: `0x1234...abcd`. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}...${address.slice(-4)}`;
}
