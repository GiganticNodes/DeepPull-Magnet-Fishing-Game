import { lakeById, type LakeId } from '@deeppull/game-data';
import { useMemo } from 'react';

import { SHARED_LAKE_REFRESH_MS } from '../app/config.ts';
import { usePlay } from '../app/PlayContext.tsx';
import { useContractEvents } from '../chain/event-log.ts';
import { useRecordBook } from '../chain/use-record-book.ts';
import { toolCapacityGrams, usableTools } from '../systems/fishing-flow.ts';
import { mergeKnowledge, type CellKnowledge } from './cell-knowledge.ts';
import { recentForeignCasts, type CastSighting } from './sightings.ts';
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
}

/**
 * The private knowledge of one lake (PRD 13.5), rebuilt from the record book and public events.
 * It lives in memory like everything it is made of.
 *
 * @param now The current chain time, for the ripples of other anglers.
 */
export function useCellKnowledge(lakeId: LakeId, now: number): LakeKnowledge {
  const { wallet, profile } = usePlay();
  const { records, scans, mapCount } = useRecordBook();
  const shared = lakeById(lakeId).shared;

  const publicCasts = useContractEvents('Cast', undefined, {
    enabled: shared,
    refetchInterval: SHARED_LAKE_REFRESH_MS,
  });
  const opened = useContractEvents('ContainerOpened', { player: wallet });
  const mapsUsed = useContractEvents('MapUsed', { player: wallet });

  const known = useMemo(() => {
    const ownCasts: CastSighting[] = records.map((record) => ({
      lakeId: record.lakeId,
      cell: record.cell,
      at: record.timestamp,
      player: wallet,
    }));
    const everyCast: CastSighting[] = shared
      ? (publicCasts.logs ?? []).map((log) => ({
          lakeId: log.args.lakeId,
          cell: log.args.cellIndex,
          at: log.time,
          player: log.args.player,
        }))
      : ownCasts;
    const self = wallet.toLowerCase();
    const foreignCasts = everyCast.filter((cast) => cast.player.toLowerCase() !== self);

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
        stuckCells(records, lakeId, liftCapacity, shared ? foreignCasts : []),
        signalCells(scans, lakeId, everyCast),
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
    publicCasts.logs,
    opened.logs,
    mapsUsed.logs,
  ]);

  const ripples = useMemo(
    () => (shared ? recentForeignCasts(known.everyCast, lakeId, wallet, now) : []),
    [shared, known.everyCast, lakeId, wallet, now],
  );

  return { cells: known.cells, ripples, treasureConsistent: known.treasureConsistent };
}
