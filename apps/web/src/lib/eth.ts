import { formatEther } from 'viem';

/** 0.0001 ETH in wei: the smallest step an ETH amount is shown in. */
const SHOWN_STEP_WEI = 10n ** 14n;

/**
 * An ETH amount with at most four decimals: `0.0504`. Round up an amount the player has to
 * bring, so that bringing the shown amount is always enough. Negative amounts show as zero.
 */
export function formatEth(wei: bigint, rounding: 'up' | 'down' = 'down'): string {
  if (wei <= 0n) return '0';
  const steps =
    rounding === 'up' ? (wei + SHOWN_STEP_WEI - 1n) / SHOWN_STEP_WEI : wei / SHOWN_STEP_WEI;
  return formatEther(steps * SHOWN_STEP_WEI);
}
