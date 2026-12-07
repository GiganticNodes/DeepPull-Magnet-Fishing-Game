/**
 * Who plays the sound of an opened container. The audio director plays it when the record book
 * sees a record turn opened (`openingCue`), which can come before or after the reveal on screen
 * bursts. While a container reveal is on screen it claims that sound and plays it in time with
 * its burst; the director then takes the claim and stays quiet for that one opening. A claim the
 * reveal gives back without playing (it closed before its burst) lets the director play as
 * before. Module state, no React, so the director's store subscription can read it.
 */

/** How long a claim waits for the record book after the reveal has played its sounds. */
export const CLAIM_GRACE_MS = 30_000;

interface Claim {
  /** Undefined while the reveal is on screen; then the moment the claim lapses. */
  expiresAt: number | undefined;
}

const claims = new Set<Claim>();

function clock(): number {
  return performance.now();
}

/** A claim on the sound of the next opening. */
export interface OpeningClaim {
  /**
   * Ends the claim as the reveal leaves. `played`: the reveal played the opening, so the claim
   * keeps the director quiet a little longer, for a record book that catches up late.
   */
  readonly release: (played: boolean) => void;
}

export function claimOpeningSound(now: () => number = clock): OpeningClaim {
  const claim: Claim = { expiresAt: undefined };
  claims.add(claim);
  return {
    release(played) {
      if (!claims.has(claim)) return;
      if (played) claim.expiresAt = now() + CLAIM_GRACE_MS;
      else claims.delete(claim);
    },
  };
}

/**
 * For the director, as a record turns opened: true when a reveal claimed this opening's sound
 * (the claim is used up), false when the director plays it.
 */
export function takeOpeningClaim(now: number = clock()): boolean {
  for (const claim of claims) {
    if (claim.expiresAt !== undefined && claim.expiresAt <= now) claims.delete(claim);
  }
  for (const claim of claims) {
    claims.delete(claim);
    return true;
  }
  return false;
}

/** Forgets every claim. For tests. */
export function resetOpeningClaims(): void {
  claims.clear();
}
