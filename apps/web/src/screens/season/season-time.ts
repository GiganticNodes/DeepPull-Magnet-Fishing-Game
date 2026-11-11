const MILLISECONDS_PER_SECOND = 1_000;

/**
 * A chain time in seconds as a short date and time, `Dec 14, 2026, 11:59 PM`, in the time zone
 * of the browser unless another is named.
 */
export function formatDate(seconds: number, timeZone?: string): string {
  return new Date(seconds * MILLISECONDS_PER_SECOND).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone === undefined ? {} : { timeZone }),
  });
}
