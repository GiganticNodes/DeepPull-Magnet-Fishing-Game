import {
  CAST_RESULT,
  CONTAINER_CONTENTS,
  CONTENT_BASE_CODE,
  DIRECT_ITEMS,
  LAKEBED_ENTRIES,
  TIERS,
  TIER_INDICES,
  contentByCode,
  lakebedEntryByCode,
  museumEntryPoints,
  unpackOutcomeWord,
  type ContainerContent,
  type LakebedEntry,
  type TierIndex,
  type ToolClass,
} from '@deeppull/game-data';

import { EXHIBIT_STATE } from '../chain/exhibit.ts';
import type { OwnRecord } from '../state/record-book.ts';
import { ownedVehicles } from '../systems/travel.ts';

/**
 * The museum as the screens show it (PRD 8.13 and 8.15): collections decoded from the public
 * masks, the own finds that can be registered, the plaques of first discoveries, and the two
 * public boards. Everything about another player comes from public views and public events.
 */

/** The registered codes of a collection, as `museumOf` returns them. */
export interface MuseumMasks {
  /** Bit `c` is set when the lakebed code `c` (1 to 100) is registered; 128 bits wide. */
  readonly itemMask: bigint;
  /** Bit `c - 101` is set when the content code `c` (101 to 124) is registered. */
  readonly contentMask: number;
}

export type CollectionKind = 'item' | 'container' | 'hazard' | 'content';

/** One of the 124 codes a player can register. */
export interface CatalogEntry {
  readonly code: number;
  readonly name: string;
  readonly kind: CollectionKind;
  /** Tier of an item or a content. Containers and hazards have none. */
  readonly tier: TierIndex | undefined;
  /** Points for registering the code once; a first discovery pays them a second time. */
  readonly points: number;
}

export interface CollectionEntry extends CatalogEntry {
  readonly registered: boolean;
}

function toCatalogEntry(entry: LakebedEntry | ContainerContent): CatalogEntry {
  return {
    code: entry.code,
    name: entry.name,
    kind: entry.kind,
    tier: entry.kind === 'item' || entry.kind === 'content' ? entry.tier : undefined,
    points: museumEntryPoints(entry.code),
  };
}

/** The lakebed entries by kind (items, containers, hazards), then content codes 101 to 124. */
const CATALOG: readonly CatalogEntry[] = [...LAKEBED_ENTRIES, ...CONTAINER_CONTENTS].map(
  toCatalogEntry,
);
const CATALOG_BY_CODE: ReadonlyMap<number, CatalogEntry> = new Map(
  CATALOG.map((entry) => [entry.code, entry]),
);

/** The entry of a code the museum knows. */
export function catalogEntry(code: number): CatalogEntry {
  const entry = CATALOG_BY_CODE.get(code);
  if (entry === undefined) {
    throw new RangeError(`Code ${code} is not part of the museum collection.`);
  }
  return entry;
}

/** True when the collection holds the code. */
export function isRegistered(museum: MuseumMasks, code: number): boolean {
  if (code >= CONTENT_BASE_CODE) {
    return ((museum.contentMask >>> (code - CONTENT_BASE_CODE)) & 1) === 1;
  }
  return ((museum.itemMask >> BigInt(code)) & 1n) === 1n;
}

/** The 124 entries of a collection in catalog order, each with whether it is registered. */
export function collectionOf(museum: MuseumMasks): CollectionEntry[] {
  return CATALOG.map((entry) => ({ ...entry, registered: isRegistered(museum, entry.code) }));
}

export interface KindCount {
  readonly registered: number;
  readonly total: number;
}

/** How full a collection is: public counts, the only view of another player's collection. */
export interface CollectionCounts extends KindCount {
  readonly byKind: Readonly<Record<CollectionKind, KindCount>>;
}

export function collectionCounts(museum: MuseumMasks): CollectionCounts {
  const entries = collectionOf(museum);
  const count = (matching: readonly CollectionEntry[]): KindCount => ({
    registered: matching.filter((entry) => entry.registered).length,
    total: matching.length,
  });
  const ofKind = (kind: CollectionKind) => count(entries.filter((entry) => entry.kind === kind));
  return {
    ...count(entries),
    byKind: {
      item: ofKind('item'),
      container: ofKind('container'),
      hazard: ofKind('hazard'),
      content: ofKind('content'),
    },
  };
}

/** The direct items of one tier: registering all of them pays the set bonus once. */
export interface TierSet {
  readonly tier: TierIndex;
  readonly registered: number;
  readonly total: number;
  readonly bonus: number;
  readonly complete: boolean;
}

export function tierSets(museum: MuseumMasks): TierSet[] {
  return TIER_INDICES.map((tier) => {
    const codes = DIRECT_ITEMS.filter((item) => item.tier === tier).map((item) => item.code);
    const registered = codes.filter((code) => isRegistered(museum, code)).length;
    return {
      tier,
      registered,
      total: codes.length,
      bonus: TIERS[tier].setBonus,
      complete: registered === codes.length,
    };
  });
}

/**
 * Whether a find can be registered now. `openFirst`: a closed container still in its cargo;
 * registered closed, its content could never be registered from that record (PRD 8.13).
 * `soldClosed`: a closed container that was sold and can no longer be opened.
 */
export type FindStatus = 'ready' | 'openFirst' | 'soldClosed';

/** An own record that can register something at the museum. */
export interface Find {
  readonly record: OwnRecord;
  readonly entry: LakebedEntry;
  /** What an opened container held. */
  readonly content: ContainerContent | undefined;
  readonly status: FindStatus;
}

/** The public facts of the player that decide whether a container can still be opened. */
export interface Holder {
  readonly cargoEpoch: readonly number[];
}

/**
 * The find of one record, or undefined when the record can register nothing: it was shown
 * already, or nothing left the lakebed (only a catch or a lifted hazard has an outcome).
 */
export function findOf(record: OwnRecord, holder: Holder): Find | undefined {
  if (record.exhibitState !== EXHIBIT_STATE.none) return undefined;
  if (record.result !== CAST_RESULT.caught && record.result !== CAST_RESULT.hazard) {
    return undefined;
  }
  const { code } = unpackOutcomeWord(record.outcome);
  if (code === 0) return undefined;
  const entry = lakebedEntryByCode(code);
  if (entry.kind !== 'container') return { record, entry, content: undefined, status: 'ready' };
  if (record.opened) {
    const content = record.contentCode === 0 ? undefined : contentByCode(record.contentCode);
    return { record, entry, content, status: 'ready' };
  }
  // A container sold on its own left the hold closed, like one sold with its hold.
  const inCargo =
    !record.sold && record.cargoEpoch === (holder.cargoEpoch[record.vehicleClass - 1] ?? 0);
  return { record, entry, content: undefined, status: inCargo ? 'openFirst' : 'soldClosed' };
}

/** Every own record that can register something, newest first. */
export function exhibitable(records: readonly OwnRecord[], holder: Holder): Find[] {
  return records
    .map((record) => findOf(record, holder))
    .filter((find): find is Find => find !== undefined)
    .sort((a, b) => compareBigint(b.record.id, a.record.id));
}

/** The codes of a find that the collection does not hold yet: what earns points. */
export function freshCodes(find: Find, museum: MuseumMasks): number[] {
  const codes =
    find.content === undefined ? [find.entry.code] : [find.entry.code, find.content.code];
  return codes.filter((code) => !isRegistered(museum, code));
}

/**
 * The museum points the new entries of a find earn. A first discovery and a completed tier set
 * add more, which only the registration itself settles.
 */
export function freshPoints(find: Find, museum: MuseumMasks): number {
  return freshCodes(find, museum).reduce((sum, code) => sum + catalogEntry(code).points, 0);
}

/** Own records whose registration was requested and waits for its finalization. */
export function waitingExhibits(records: readonly OwnRecord[]): OwnRecord[] {
  return records.filter(
    (record) =>
      record.exhibitState === EXHIBIT_STATE.requested ||
      record.exhibitState === EXHIBIT_STATE.requestedWithContent,
  );
}

function compareBigint(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A player on the Curator board: the public museum of `museumOf`. */
export interface CuratorEntry<TPlayer extends string = string> {
  readonly player: TPlayer;
  /** Position in the registration order. */
  readonly order: number;
  readonly museum: MuseumMasks & {
    readonly points: number;
    readonly pointsReachedAt: bigint;
  };
}

export interface CuratorRow<TPlayer extends string = string> {
  readonly rank: number;
  readonly player: TPlayer;
  readonly order: number;
  readonly points: number;
  readonly registered: number;
}

/**
 * The Curator board (PRD 8.15): museum points, ties broken by who reached the score first,
 * then by the earlier registration.
 */
export function curatorBoard<TPlayer extends string>(
  roster: readonly CuratorEntry<TPlayer>[],
): CuratorRow<TPlayer>[] {
  return [...roster]
    .sort(
      (a, b) =>
        b.museum.points - a.museum.points ||
        compareBigint(a.museum.pointsReachedAt, b.museum.pointsReachedAt) ||
        a.order - b.order,
    )
    .map((entry, index) => ({
      rank: index + 1,
      player: entry.player,
      order: entry.order,
      points: entry.museum.points,
      registered: collectionCounts(entry.museum).registered,
    }));
}

/** The public profile fields of the Progress board. */
export interface ProgressFacts {
  /** Magnet level per class; a vehicle is owned when its magnet level is not zero. */
  readonly magnetLevel: readonly number[];
  readonly casts: number;
}

export interface ProgressEntry<TPlayer extends string = string> {
  readonly player: TPlayer;
  readonly order: number;
  readonly profile: ProgressFacts;
}

export interface ProgressRow<TPlayer extends string = string> {
  readonly rank: number;
  readonly player: TPlayer;
  readonly order: number;
  /** The highest owned vehicle class. */
  readonly vehicleClass: ToolClass | undefined;
  readonly magnetLevels: readonly number[];
  readonly casts: number;
}

function levelSum(levels: readonly number[]): number {
  return levels.reduce((sum, level) => sum + level, 0);
}

/**
 * The Progress board (PRD 8.15): the highest vehicle class, then the sum of the magnet levels,
 * then the casts, then the earlier registration. Every lake is open to everyone (ADR 0014), so
 * equipment alone measures progress.
 */
export function progressBoard<TPlayer extends string>(
  roster: readonly ProgressEntry<TPlayer>[],
): ProgressRow<TPlayer>[] {
  return roster
    .map((entry) => ({
      player: entry.player,
      order: entry.order,
      vehicleClass: ownedVehicles(entry.profile).at(-1),
      magnetLevels: entry.profile.magnetLevel,
      casts: entry.profile.casts,
    }))
    .sort(
      (a, b) =>
        (b.vehicleClass ?? 0) - (a.vehicleClass ?? 0) ||
        levelSum(b.magnetLevels) - levelSum(a.magnetLevels) ||
        b.casts - a.casts ||
        a.order - b.order,
    )
    .map((row, index) => ({ rank: index + 1, ...row }));
}

/** A public `Exhibited` event with the time and position of its block. */
export interface ExhibitedFact<TPlayer extends string = string> {
  readonly player: TPlayer;
  readonly recordId: bigint;
  /** The registered lakebed code: 0 when the record held nothing. */
  readonly code: number;
  /** The registered content code: 0 when the reveal covered no content. */
  readonly contentCode: number;
  readonly firstDiscovery: boolean;
  readonly at: number;
  readonly block: bigint;
  readonly index: number;
}

/** The plaque of a code: who registered it first in the season. */
export interface Plaque<TPlayer extends string = string> extends CatalogEntry {
  readonly finder: TPlayer;
  readonly at: number;
}

/**
 * One plaque per code that somebody registered first, newest first. The events are replayed
 * in chain order: the first registration of a code that carries `firstDiscovery` is its
 * plaque, as `firstFinderOf` holds it on chain.
 */
export function plaquesOf<TPlayer extends string>(
  events: readonly ExhibitedFact<TPlayer>[],
): Plaque<TPlayer>[] {
  const ordered = [...events].sort((a, b) => compareBigint(a.block, b.block) || a.index - b.index);
  const seen = new Set<number>();
  const groups: Plaque<TPlayer>[][] = [];
  for (const event of ordered) {
    if (!event.firstDiscovery) continue;
    const group: Plaque<TPlayer>[] = [];
    for (const code of [event.code, event.contentCode]) {
      const entry = CATALOG_BY_CODE.get(code);
      if (entry === undefined || seen.has(code)) continue;
      seen.add(code);
      group.push({ ...entry, finder: event.player, at: event.at });
    }
    groups.push(group);
  }
  return groups.reverse().flat();
}
