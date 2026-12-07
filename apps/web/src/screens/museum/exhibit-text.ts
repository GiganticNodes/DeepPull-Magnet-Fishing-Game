import { isLakeId, lakeById, unpackOutcomeWord } from '@deeppull/game-data';
import { TIER_TONES, type TierTone } from '@deeppull/ui';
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

/** The catch tag of a finished registration: the find, its points, and its tier. */
export interface FindTag {
  readonly title: string;
  readonly points: number;
  readonly tier: TierTone | undefined;
  /** True when the player found it first this season: it earns a plaque. */
  readonly firstDiscovery: boolean;
}

/**
 * The tag a finished registration hangs up. Undefined when there is nothing to hang it on: the
 * catch held nothing to register, or somebody else finished the registration, so its award was
 * not read.
 */
export function findTag(result: ExhibitResult | undefined): FindTag | undefined {
  if (result?.award === undefined || result.code === 0) return undefined;
  const entry = catalogEntry(result.code);
  const content = result.contentCode === 0 ? undefined : catalogEntry(result.contentCode);
  const tier = content?.tier ?? entry.tier;
  return {
    title: content === undefined ? entry.name : `${entry.name} with ${content.name}`,
    points: result.award.points,
    tier: tier === undefined ? undefined : TIER_TONES[tier],
    firstDiscovery: result.award.firstDiscovery,
  };
}

/** The name of what an own record holds, from its decrypted outcome word. */
export function recordName(record: OwnRecord): string | undefined {
  const { code } = unpackOutcomeWord(record.outcome);
  return code === 0 ? undefined : catalogEntry(code).name;
}

/**
 * The first words of the confirmation of a registration: the find goes to the museum, and the
 * museum points its new entries earn. `points` is undefined while the collection is read.
 */
export function registerLead(name: string, points: number | undefined): string {
  const lead = `Register the ${name} at the museum`;
  if (points === undefined) return `${lead}.`;
  if (points === 0) return `${lead}. It is in your collection already: no new points.`;
  return `${lead}: +${formatCount(points)} museum ${points === 1 ? 'point' : 'points'}.`;
}

/** The warning before a registration: what it makes public. */
export function publicityWarning(name: string, lakeId: number, cell: number): string {
  const lake = isLakeId(lakeId) ? lakeById(lakeId).name : 'the lake';
  return `Everybody will see that the ${name} came from ${lake}, cell ${formatCell(cell)}.`;
}
