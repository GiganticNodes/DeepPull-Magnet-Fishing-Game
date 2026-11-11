/**
 * Casts as public events tell them: who cast at which cell of which lake, and when. Nothing
 * here knows what a cast brought up.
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

/** True when a cast at the cell came after `since`. */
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
