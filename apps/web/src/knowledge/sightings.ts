import { clearsCell, type CastResult } from '@deeppull/game-data';

/**
 * Casts as public events tell them: who cast at which cell of which lake, and when. Nothing
 * here knows what a cast brought up, except `clearingCasts`, which reads the player's own
 * decrypted records.
 */

export interface CastSighting {
  readonly lakeId: number;
  readonly cell: number;
  /** Block time of the cast, in seconds. */
  readonly at: number;
  /** The wallet that cast. */
  readonly player: string;
}

/** How long another angler's cast stays visible on the shared lake, in seconds. */
export const RIPPLE_SECONDS = 60;

/** A cast of the shared lake as its event tells it, before the time of its block is read. */
export interface CastLog {
  readonly lakeId: number;
  readonly cell: number;
  readonly player: string;
  readonly block: bigint;
}

/** How many of the newest casts of other anglers get a block time: the ripple candidates. */
export const RIPPLE_CANDIDATES = 24;

/**
 * The time of a cast whose block time is not read yet. It counts as the newest cast there is,
 * so what is known about its cell is treated as possibly changed until the time arrives.
 */
export const UNREAD_TIME = Number.MAX_SAFE_INTEGER;

/**
 * The casts of a shared lake that its knowledge needs a time for. Only the newest cast of a
 * cell by another angler, and the newest own one, can make what is known there stale (an own
 * cast the record book holds counts only when it cleared the cell: `unrecordedCasts`), and only
 * the newest casts of other anglers can be ripples, so a season of casts costs two block reads
 * per cell and a few more.
 *
 * @param casts Casts of the lake, oldest first.
 */
export function castsToTime(casts: readonly CastLog[], wallet: string): CastLog[] {
  const self = wallet.toLowerCase();
  const newestForeignByCell = new Map<number, CastLog>();
  const newestOwnByCell = new Map<number, CastLog>();
  for (const cast of casts) {
    const own = cast.player.toLowerCase() === self;
    (own ? newestOwnByCell : newestForeignByCell).set(cast.cell, cast);
  }
  const newestForeign = casts
    .filter((cast) => cast.player.toLowerCase() !== self)
    .slice(-RIPPLE_CANDIDATES);
  return [
    ...new Set([...newestForeignByCell.values(), ...newestOwnByCell.values(), ...newestForeign]),
  ];
}

/** The fields of an own decrypted cast record that tell whether it changed its cell. */
export interface OwnCast {
  readonly lakeId: number;
  readonly cell: number;
  readonly timestamp: number;
  readonly result: CastResult;
  readonly hooked: boolean;
}

/**
 * The player's own casts that changed their cell: they hooked the object lying there and took it
 * away (`clearsCell`, ADR 0015). A drifter, a stuck object, or a full cargo left the cell as it
 * was, so what the player knows about it still holds.
 */
export function clearingCasts(records: readonly OwnCast[], wallet: string): CastSighting[] {
  return records
    .filter((record) => clearsCell(record))
    .map((record) => ({
      lakeId: record.lakeId,
      cell: record.cell,
      at: record.timestamp,
      player: wallet,
    }));
}

/**
 * The sightings without the player's own casts that the record book already holds: those count
 * through `clearingCasts`. An own cast the book does not hold yet still counts, to be safe.
 */
export function unrecordedCasts(
  sightings: readonly CastSighting[],
  records: readonly OwnCast[],
  wallet: string,
): CastSighting[] {
  const self = wallet.toLowerCase();
  const held = new Set(
    records.map((record) => `${record.lakeId}:${record.cell}:${record.timestamp}`),
  );
  return sightings.filter(
    (cast) =>
      cast.player.toLowerCase() !== self || !held.has(`${cast.lakeId}:${cast.cell}:${cast.at}`),
  );
}

/**
 * The sightings of the casts `castsToTime` picks, with the block times read so far. A cast
 * whose time is still missing gets `UNREAD_TIME`.
 */
export function timedSightings(
  casts: readonly CastLog[],
  wallet: string,
  times: ReadonlyMap<bigint, number>,
): CastSighting[] {
  return castsToTime(casts, wallet).map((cast) => ({
    lakeId: cast.lakeId,
    cell: cast.cell,
    player: cast.player,
    at: times.get(cast.block) ?? UNREAD_TIME,
  }));
}

/**
 * True when a cast at the cell came at or after `since`. Block times have a resolution of one
 * second, so a cast in the same second cannot be ordered against `since`: it counts, and what
 * was known is treated as possibly changed rather than trusted.
 */
export function castSince(
  sightings: readonly CastSighting[],
  lakeId: number,
  cell: number,
  since: number,
): boolean {
  return sightings.some(
    (sighting) => sighting.lakeId === lakeId && sighting.cell === cell && sighting.at >= since,
  );
}

/** True when a cast at the cell came strictly after `since`. */
export function castAfter(
  sightings: readonly CastSighting[],
  lakeId: number,
  cell: number,
  since: number,
): boolean {
  return sightings.some(
    (sighting) => sighting.lakeId === lakeId && sighting.cell === cell && sighting.at > since,
  );
}

/** Casts of other players at a lake within the last `RIPPLE_SECONDS`, newest first. */
export function recentForeignCasts(
  sightings: readonly CastSighting[],
  lakeId: number,
  wallet: string,
  now: number,
): CastSighting[] {
  const self = wallet.toLowerCase();
  return sightings
    .filter(
      (sighting) =>
        sighting.lakeId === lakeId &&
        sighting.player.toLowerCase() !== self &&
        now - sighting.at <= RIPPLE_SECONDS,
    )
    .sort((a, b) => b.at - a.at);
}
