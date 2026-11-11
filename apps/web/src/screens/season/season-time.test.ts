import { describe, expect, it } from 'vitest';

import { formatDate } from './season-time.ts';

/** December 14, 2026, 23:59 UTC. */
const DEADLINE = Date.UTC(2026, 11, 14, 23, 59) / 1_000;

describe('formatDate', () => {
  it('writes a chain time as a short date and time', () => {
    // Newer ICU data puts a narrow space before the day period.
    expect(formatDate(DEADLINE, 'UTC').replace(/\s/g, ' ')).toBe('Dec 14, 2026, 11:59 PM');
  });

  it('uses the time zone of the browser by default', () => {
    expect(formatDate(DEADLINE)).toContain('2026');
  });
});
