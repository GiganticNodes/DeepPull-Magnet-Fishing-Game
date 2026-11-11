import { isLakeId, lakeById, unpackOutcomeWord } from '@deeppull/game-data';
import { isAddressEqual } from 'viem';

import type { ExhibitResult } from '../../chain/exhibit.ts';
import { catalogEntry } from '../../knowledge/museum.ts';
import { formatCell, shortAddress } from '../../lib/format.ts';
import type { OwnRecord } from '../../state/record-book.ts';

/** Words of the museum screens. Every value they name is public, or the player's own. */

/** A whole number with thousands separators: points, casts. */
export function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

/** An angler as the museum names them: the short address, and "(you)" for the player. */
export function anglerName(player: `0x${string}`, wallet: `0x${string}`): string {
  return isAddressEqual(player, wallet) ? `${shortAddress(player)} (you)` : shortAddress(player);
}

/** A block time as a short date and time: `Nov 11, 04:55 PM`. */
export function formatMoment(seconds: number): string {
  return new Date(seconds * 1_000).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** What a finished registration says. Undefined: somebody else finished it in between. */
export function registeredText(result: ExhibitResult | undefined): string {
  if (result === undefined) return 'Your find is registered.';
  if (result.code === 0) return 'The curator found nothing in this catch to register.';
  const name = catalogEntry(result.code).name;
  const what =
    result.contentCode === 0 ? name : `${name} with ${catalogEntry(result.contentCode).name}`;
  const award = result.award;
  if (award === undefined) return `Registered: ${what}.`;
  if (award.points === 0) {
    return `Registered: ${what}. It was in your collection already, so no new points.`;
  }
  const points = `+${award.points} ${award.points === 1 ? 'point' : 'points'}`;
  return award.firstDiscovery
    ? `Registered: ${what}. ${points}, and a plaque: you found it first this season!`
    : `Registered: ${what}. ${points}.`;
}

/** The name of what an own record holds, from its decrypted outcome word. */
export function recordName(record: OwnRecord): string | undefined {
  const { code } = unpackOutcomeWord(record.outcome);
  return code === 0 ? undefined : catalogEntry(code).name;
}

/** The warning before a registration: what it makes public. */
export function publicityWarning(name: string, lakeId: number, cell: number): string {
  const lake = isLakeId(lakeId) ? lakeById(lakeId).name : 'the lake';
  return `Registering is public: everybody will see that you found the ${name} in ${lake}, at cell ${formatCell(cell)}.`;
}
