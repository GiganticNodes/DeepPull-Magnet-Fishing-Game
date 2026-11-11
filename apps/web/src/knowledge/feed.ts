import {
  COSMETICS,
  EMPTY_CODE,
  MISSIONS,
  SKU_FAMILY,
  contentByCode,
  lakebedEntryByCode,
  missionIdFor,
  shopItemBySku,
} from '@deeppull/game-data';

import { formatCoins, shortAddress } from '../lib/format.ts';

/**
 * The public feed of the notice board (PRD 13.6): registrations, purchases, museum
 * registrations, first discoveries, and mission claims, told from public events only. No
 * confidential value of anybody appears here: purchases are named without a price, museum
 * registrations by their public codes.
 */

/** Where an event sits in the chain, and whose it is. */
interface Logged {
  readonly block: bigint;
  /** Position of the log in its block. */
  readonly index: number;
  /** Block time in seconds. */
  readonly at: number;
  readonly player: string;
}

/** A public event the feed tells about, or needs to tell about another one. */
export type FeedEvent = Logged &
  (
    | { readonly kind: 'registered' }
    /** Only joined with its finalization: a request alone is no purchase yet. */
    | { readonly kind: 'purchaseRequested'; readonly purchaseId: bigint; readonly sku: number }
    | { readonly kind: 'purchaseFinalized'; readonly purchaseId: bigint; readonly success: boolean }
    | {
        readonly kind: 'exhibited';
        /** The lakebed code of the record; 0 when it held nothing. */
        readonly code: number;
        /** The content of an opened container; 0 for anything else. */
        readonly contentCode: number;
        readonly firstDiscovery: boolean;
      }
    | {
        readonly kind: 'missionClaimed';
        readonly day: number;
        /** Position of the mission among the three of its day. */
        readonly missionIndex: number;
        readonly reward: bigint;
      }
  );

/** One line of the feed. */
export interface FeedEntry {
  /** Unique per event: block number and log position. */
  readonly key: string;
  /** Block time in seconds. */
  readonly at: number;
  readonly text: string;
}

function purchaseKey(player: string, purchaseId: bigint): string {
  return `${player.toLowerCase()}:${purchaseId.toString()}`;
}

function newestFirst(a: FeedEvent, b: FeedEvent): number {
  if (a.block !== b.block) return a.block > b.block ? -1 : 1;
  return b.index - a.index;
}

/** Reads a catalog entry, or nothing when this client does not know the code. */
function known<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function withArticle(name: string): string {
  return /^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`;
}

/** What a purchase is called in a sentence: a magnet skin is named as one. */
function purchaseName(family: number, index: number, label: string): string {
  if (family !== SKU_FAMILY.cosmetic) return label;
  const cosmetic = COSMETICS.find((candidate) => candidate.id === index);
  if (cosmetic?.category !== 'magnetSkin') return label;
  return label.endsWith('Magnet') ? `${label} skin` : `${label} magnet skin`;
}

function purchaseText(who: string, sku: number | undefined): string | undefined {
  if (sku === undefined) return undefined;
  const item = known(() => shopItemBySku(sku));
  if (item === undefined) return undefined;
  // Fuel is bought by the unit: neither the amount nor any price shows.
  return item.family === SKU_FAMILY.fuel
    ? `${who} bought ${item.label}.`
    : `${who} bought the ${purchaseName(item.family, item.index, item.label)}.`;
}

function exhibitText(
  who: string,
  code: number,
  contentCode: number,
  firstDiscovery: boolean,
): string | undefined {
  if (code === EMPTY_CODE) return undefined;
  const entry = known(() => lakebedEntryByCode(code));
  if (entry === undefined) return undefined;
  let find = `the ${entry.name}`;
  if (contentCode !== 0) {
    const content = known(() => contentByCode(contentCode));
    if (content === undefined) return undefined;
    // The first discovery may be the container or its content, so both are named.
    find =
      entry.kind === 'container'
        ? `the ${content.name} from ${withArticle(entry.name)}`
        : `the ${content.name}`;
  }
  const text = `${who} registered ${find} at the museum.`;
  return firstDiscovery ? `First discovery! ${text}` : text;
}

function missionText(
  who: string,
  day: number,
  missionIndex: number,
  reward: bigint,
): string | undefined {
  const id = known(() => missionIdFor(day, missionIndex));
  const mission = MISSIONS.find((candidate) => candidate.id === id);
  if (mission === undefined) return undefined;
  return `${who} completed "${mission.title}" and earned ${formatCoins(reward)} coins.`;
}

/**
 * The feed lines of public events, newest first.
 *
 * @param events Events of all players in any order, including the purchase requests that name
 *   what a finalized purchase bought.
 * @param wallet The connected wallet: its own events read as "You".
 * @param limit Lines to keep.
 */
export function feedEntries(
  events: readonly FeedEvent[],
  wallet: string,
  limit: number,
): FeedEntry[] {
  const self = wallet.toLowerCase();
  const requested = new Map<string, number>();
  for (const event of events) {
    if (event.kind === 'purchaseRequested') {
      requested.set(purchaseKey(event.player, event.purchaseId), event.sku);
    }
  }

  const describe = (event: FeedEvent): string | undefined => {
    const who = event.player.toLowerCase() === self ? 'You' : shortAddress(event.player);
    switch (event.kind) {
      case 'registered':
        return `${who} joined the season.`;
      case 'purchaseRequested':
        return undefined;
      case 'purchaseFinalized':
        // A purchase whose request is not read yet waits for the next refresh.
        return event.success
          ? purchaseText(who, requested.get(purchaseKey(event.player, event.purchaseId)))
          : undefined;
      case 'exhibited':
        return exhibitText(who, event.code, event.contentCode, event.firstDiscovery);
      case 'missionClaimed':
        return missionText(who, event.day, event.missionIndex, event.reward);
    }
  };

  const entries: FeedEntry[] = [];
  for (const event of [...events].sort(newestFirst)) {
    if (entries.length >= limit) break;
    const text = describe(event);
    if (text !== undefined) {
      entries.push({ key: `${event.block.toString()}-${event.index}`, at: event.at, text });
    }
  }
  return entries;
}
