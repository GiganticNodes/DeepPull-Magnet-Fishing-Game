import { shortAddress } from '../../lib/format.ts';

/** True when two addresses name the same account, whatever their letter case. */
export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * How the season pages name an angler: the place in the registration order and the short
 * address, `#3 0x1234...abcd`, with `(you)` for the connected wallet.
 */
export function anglerLabel(player: string, order: number, wallet: string): string {
  const you = sameAddress(player, wallet) ? ' (you)' : '';
  return `#${order + 1} ${shortAddress(player)}${you}`;
}
