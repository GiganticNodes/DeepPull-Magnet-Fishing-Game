import { useEffect, useRef } from 'react';

import { emitCoins } from '../../systems/audio/sound-bus.ts';

/**
 * The coins the balance gained between two values the HUD showed, or 0 when it did not gain (a
 * purchase, the first read, or a read that is still decrypting). Pure.
 */
export function coinsGained(before: bigint | undefined, after: bigint | undefined): number {
  if (before === undefined || after === undefined || after <= before) return 0;
  return Number(after - before);
}

/**
 * Pours coins onto the counter in the audio as the balance the HUD shows goes up (a sale, a
 * mission's reward, a defused hazard's bounty): the more coins, the longer the cascade (bug 157).
 * It follows the value the HUD shows, so the coins of a cast sound when the counter moves, never
 * before the magnet is out of the water. Memory only: nothing is stored.
 */
export function useCoinTicks(shown: bigint | undefined): void {
  const last = useRef(shown);
  useEffect(() => {
    const gained = coinsGained(last.current, shown);
    last.current = shown;
    if (gained > 0) emitCoins(gained);
  }, [shown]);
}
