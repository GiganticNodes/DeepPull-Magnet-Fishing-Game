/** Display helpers. They format public numbers and values the player has decrypted. */

const GRAMS_PER_KILOGRAM = 1_000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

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

/** A waiting time: `45 s`, `2 min 5 s`, `1 h 30 min`. Negative values count as zero. */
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
  return restMinutes === 0 ? `${hours} h` : `${hours} h ${restMinutes} min`;
}

/** An address shortened for display: `0x1234...abcd`. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}...${address.slice(-4)}`;
}
