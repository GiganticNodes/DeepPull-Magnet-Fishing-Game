import { afterEach, describe, expect, it } from 'vitest';

import {
  CLAIM_GRACE_MS,
  claimOpeningSound,
  resetOpeningClaims,
  takeOpeningClaim,
} from './opening-claims.ts';

afterEach(() => {
  resetOpeningClaims();
});

describe('opening sound claims', () => {
  it('lets the director play an opening nobody claimed', () => {
    expect(takeOpeningClaim(0)).toBe(false);
  });

  it('keeps the director quiet once for a claimed opening', () => {
    claimOpeningSound(() => 0);
    expect(takeOpeningClaim(10)).toBe(true);
    expect(takeOpeningClaim(20)).toBe(false);
  });

  it('gives the sound back to the director when the reveal left before its burst', () => {
    const claim = claimOpeningSound(() => 0);
    claim.release(false);
    expect(takeOpeningClaim(10)).toBe(false);
  });

  it('waits a grace time for a late record book after the reveal played the opening', () => {
    const clock = 1_000;
    const claim = claimOpeningSound(() => clock);
    claim.release(true);
    expect(takeOpeningClaim(clock + CLAIM_GRACE_MS - 1)).toBe(true);

    const late = claimOpeningSound(() => clock);
    late.release(true);
    expect(takeOpeningClaim(1_000 + CLAIM_GRACE_MS + 1)).toBe(false);
  });

  it('ignores a release after the director took the claim', () => {
    const claim = claimOpeningSound(() => 0);
    expect(takeOpeningClaim(1)).toBe(true);
    claim.release(true);
    expect(takeOpeningClaim(2)).toBe(false);
  });
});
