import { describe, expect, it } from 'vitest';

import {
  DEFAULT_INITIAL_SPAN,
  SpanGovernor,
  isRangeLimitError,
  retryDelay,
  suggestedSpan,
} from '../supabase/functions/index-events/log-pages.ts';

describe('SpanGovernor', () => {
  it('starts at ten blocks, the Alchemy free tier, and doubles after every answered page', () => {
    const governor = new SpanGovernor({ initial: DEFAULT_INITIAL_SPAN, max: undefined });
    expect(governor.next(1_000n)).toBe(10n);
    governor.accepted(10n);
    expect(governor.next(1_000n)).toBe(20n);
    governor.accepted(20n);
    expect(governor.next(1_000n)).toBe(40n);
    // A short final page does not grow the span.
    governor.accepted(3n);
    expect(governor.span).toBe(40n);
    expect(governor.next(5n)).toBe(5n);
  });

  it('never grows past a configured maximum', () => {
    const governor = new SpanGovernor({ initial: 10n, max: 10n });
    governor.accepted(10n);
    expect(governor.next(1_000n)).toBe(10n);
  });

  it('halves on a refusal, or takes the size the endpoint names, and keeps it as the limit', () => {
    const governor = new SpanGovernor({ initial: 40n, max: undefined });
    governor.refused(40n, undefined);
    expect(governor.span).toBe(20n);
    expect(governor.cap).toBe(20n);
    governor.refused(20n, 10n);
    expect(governor.span).toBe(10n);
    governor.accepted(10n);
    expect(governor.span).toBe(10n);
    governor.refused(1n, undefined);
    expect(governor.span).toBe(1n);
  });
});

describe('range refusals', () => {
  const alchemy = new Error(
    'Log response size exceeded. You can make eth_getLogs requests with up to a 10 block range. Based on your parameters, this block range should work: [0xbc244f, 0xbc2458]',
  );

  it('recognises provider wording through the cause chain', () => {
    expect(isRangeLimitError(alchemy)).toBe(true);
    expect(
      isRangeLimitError({
        shortMessage: 'x',
        cause: { details: 'query returned more than 10000 results' },
      }),
    ).toBe(true);
    expect(isRangeLimitError(new Error('rate limited, 429'))).toBe(false);
    expect(isRangeLimitError(undefined)).toBe(false);
  });

  it('reads the smallest size the endpoint names', () => {
    expect(suggestedSpan(alchemy)).toBe(10n);
    expect(suggestedSpan(new Error('block range is limited to 500 blocks'))).toBe(500n);
    expect(suggestedSpan(new Error('too big'))).toBeUndefined();
  });
});

describe('retryDelay', () => {
  it('doubles up to the longest pause', () => {
    const retry = { attempts: 5, baseDelayMs: 500, maxDelayMs: 1_500 };
    expect([1, 2, 3, 4].map((failures) => retryDelay(failures, retry))).toEqual([
      500, 1_000, 1_500, 1_500,
    ]);
  });
});
