import { lakeById, type LakeId } from '@deeppull/game-data';
import { useMemo } from 'react';

import { SHARED_LAKE_REFRESH_MS } from '../app/config.ts';
import { usePlay } from '../app/PlayContext.tsx';
import { useBlockTimes, useContractEvents, useContractLogs } from '../chain/event-log.ts';
import { useRecordBook } from '../chain/use-record-book.ts';
import { usePlayerStore } from '../state/player-store.ts';
import { toolCapacityGrams, usableTools } from '../systems/fishing-flow.ts';
import { markStale, mergeKnowledge, type CellKnowledge } from './cell-knowledge.ts';
import {
  castsToTime,
  clearingCasts,
  recentForeignCasts,
  timedSightings,
  unrecordedCasts,
  type CastLog,
  type CastSighting,
} from './sightings.ts';
import { signalCells } from './signals.ts';
import { stuckCells } from './stuck.ts';
import { replayTreasure, type MapEvent } from './treasure.ts';

export interface LakeKnowledge {
  /** What the player privately knows, by cell. */
  readonly cells: ReadonlyMap<number, CellKnowledge>;
  /** Casts of other anglers at the shared lake within the last minute. */
  readonly ripples: readonly CastSighting[];
  /** False when the treasure replay disagrees with the map counter: no mark is shown then. */
  readonly treasureConsistent: boolean;
  /**
   * True while something that changes cells could not be read: the own records, the casts of
   * the shared lake, or the own map uses. Every stuck object and signal is marked stale then.
   */
  readonly behind: boolean;
}

/**
 * The private knowledge of one lake (PRD 13.5), rebuilt from the record book and public events.
 * It lives in memory like everything it is made of. When a source is missing, the knowledge
 * fails safe: it says a cell may have changed rather than that it did not.
 *
 * @param now The current chain time, for the ripples of other anglers.
 */
export function useCellKnowledge(lakeId: LakeId, now: number): LakeKnowledge {
  const { wallet, profile } = usePlay();
  const { records, scans, mapCount, failed } = useRecordBook();
  const catches = usePlayerStore((state) => state.catches);
  const shared = lakeById(lakeId).shared;

  // Every cast of the season, without block times: only the times that matter are read.
  const publicCasts = useContractLogs('Cast', undefined, {
    enabled: shared,
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
  const lakeCasts = useMemo<CastLog[]>(
    () =>
      (publicCasts.logs ?? [])
        .filter((log) => log.args.lakeId === lakeId)
        .map((log) => ({
          lakeId: log.args.lakeId,
          cell: log.args.cellIndex,
          player: log.args.player,
          block: log.blockNumber,
        })),
    [publicCasts.logs, lakeId],
  );
  const timedBlocks = useMemo(
    () => castsToTime(lakeCasts, wallet).map((cast) => cast.block),
    [lakeCasts, wallet],
  );
  const castTimes = useBlockTimes(timedBlocks, shared && publicCasts.logs !== undefined);
  const opened = useContractLogs('ContainerOpened', { player: wallet });
  const mapsUsed = useContractEvents('MapUsed', { player: wallet });
  const sharedUnknown = shared && (publicCasts.logs === undefined || castTimes.times === undefined);
  const mapsUnknown = mapsUsed.logs === undefined;

  const known = useMemo(() => {
    // Own casts change a cell only when they cleared it (ADR 0015): a drifter leaves it be.
    const ownCasts = clearingCasts(records, wallet);
    // The record book can be a poll behind the event log and the other way round: both count.
    // An own cast the book holds counts through `ownCasts` alone.
    const everyCast: CastSighting[] = shared
      ? [
          ...unrecordedCasts(
            timedSightings(lakeCasts, wallet, castTimes.times ?? new Map()),
            records,
            wallet,
          ),
          ...ownCasts,
        ]
      : ownCasts;
    const self = wallet.toLowerCase();
    const foreignCasts = everyCast.filter((cast) => cast.player.toLowerCase() !== self);
    // A treasure map puts a new item into its cell: what was known there no longer holds.
    const mapUses: CastSighting[] = (mapsUsed.logs ?? []).map((log) => ({
      lakeId: log.args.lakeId,
      cell: log.args.cellIndex,
      at: log.time,
      player: wallet,
    }));

    const capacities = usableTools(profile, lakeId)
      .map((tool) => toolCapacityGrams(profile, tool))
      .filter((capacity): capacity is number => capacity !== undefined);
    const liftCapacity = capacities.length === 0 ? undefined : Math.max(...capacities);

    const mapEvents: MapEvent[] = [
      ...(opened.logs ?? []).map((log) => ({
        kind: 'opened' as const,
        block: log.blockNumber,
        index: log.logIndex,
        recordId: log.args.recordId,
      })),
      ...(mapsUsed.logs ?? []).map((log) => ({
        kind: 'used' as const,
        block: log.blockNumber,
        index: log.logIndex,
        at: log.time,
        lakeId: log.args.lakeId,
        cell: log.args.cellIndex,
      })),
    ];
    const treasure = replayTreasure(
      mapEvents,
      (recordId) => records[Number(recordId)]?.contentCode,
      mapCount,
      ownCasts,
    );

    return {
      cells: mergeKnowledge(
        stuckCells(records, lakeId, liftCapacity, [...(shared ? foreignCasts : []), ...mapUses]),
        signalCells(scans, lakeId, [...everyCast, ...mapUses]),
        treasure.cells.filter((mark) => mark.lakeId === lakeId),
      ),
      everyCast,
      treasureConsistent: treasure.consistent,
    };
  }, [
    records,
    scans,
    mapCount,
    wallet,
    profile,
    lakeId,
    shared,
    lakeCasts,
    castTimes.times,
    opened.logs,
    mapsUsed.logs,
  ]);

  const behind = failed || sharedUnknown || mapsUnknown;
  const cells = useMemo(() => {
    if (behind) return markStale(known.cells, 'all');
    // Casts of this visit that the record book does not hold yet changed their cells.
    const pending = new Set(
      catches
        .filter((decrypted) => decrypted.lakeId === lakeId)
        .filter((decrypted) => records[Number(decrypted.recordId)] === undefined)
        .map((decrypted) => decrypted.cell),
    );
    return pending.size === 0 ? known.cells : markStale(known.cells, pending);
  }, [behind, known.cells, catches, lakeId, records]);

  const ripples = useMemo(
    () => (shared ? recentForeignCasts(known.everyCast, lakeId, wallet, now) : []),
    [shared, known.everyCast, lakeId, wallet, now],
  );

  return { cells, ripples, treasureConsistent: known.treasureConsistent, behind };
}
