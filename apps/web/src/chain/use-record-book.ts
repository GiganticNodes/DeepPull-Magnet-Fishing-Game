import { isDecryptionTimeout, useGameDecryption } from '@deeppull/fhe-client';
import { isLakeId } from '@deeppull/game-data';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { zeroHash } from 'viem';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import {
  toOwnRecord,
  useRecordBookStore,
  type OwnRecord,
  type OwnScan,
  type RawRecord,
} from '../state/record-book.ts';
import { readUntil } from './read-until.ts';

/** The first element of the query keys of the record book, for a refresh after a move. */
export const RECORD_BOOK_QUERY_KEY = 'record-book';

/** Records read from the chain at the same time. */
const READ_BATCH = 20;

/** How long the loader waits before it tries again after a failed load, in milliseconds. */
const RETRY_AFTER_FAILURE_MS = 15_000;

/** How long the loader waits for a node that answered from behind the count, in milliseconds. */
const RETRY_AFTER_LAG_MS = 2_000;

/** Ids `from` to `to - 1`. */
function idsBetween(from: number, to: number): bigint[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, index) => BigInt(from + index));
}

/** Runs `read` for every id, `READ_BATCH` at a time. */
async function inBatches<T>(
  ids: readonly bigint[],
  read: (id: bigint) => Promise<T>,
): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < ids.length; start += READ_BATCH) {
    results.push(...(await Promise.all(ids.slice(start, start + READ_BATCH).map(read))));
  }
  return results;
}

/**
 * Keeps the record book of the player current: at load it reads and decrypts every cast record,
 * every scan, and the map counter; afterwards it adds what new moves appended. Records that a
 * move changed in place (opened, exhibited) are read again with `refreshRecords`. Mount it once,
 * below the permit gate: decryption needs the permit.
 */
export function useRecordBookLoader(): void {
  const { client, instance } = useGame();
  const { wallet } = usePlay();
  const decryption = useGameDecryption(instance.game);
  const store = useRecordBookStore;
  const loading = useRef(false);
  const nextAttemptAt = useRef(0);
  // Moves that land while a load runs are picked up by one more pass after it.
  const [pass, setPass] = useState(0);

  // The player asked to try again now: the pause after a failure ends.
  const retries = useRecordBookStore((state) => state.retries);
  useEffect(() => {
    if (retries === 0) return;
    nextAttemptAt.current = 0;
    setPass((count) => count + 1);
  }, [retries]);

  const counts = useQuery({
    queryKey: [RECORD_BOOK_QUERY_KEY, instance.game, wallet],
    queryFn: async () => {
      const [records, scans, mapHandle] = await Promise.all([
        client.read('recordCount', [wallet]),
        client.read('scanCount', [wallet]),
        client.read('mapCountOf', [wallet]),
      ]);
      return { records: Number(records), scans: Number(scans), mapHandle };
    },
    refetchInterval: PLAYER_REFRESH_MS,
  });

  const target = counts.data;
  useEffect(() => {
    if (target === undefined || loading.current) return;
    // After a failure the next try waits a moment, so a relayer that is down is not hammered.
    if (Date.now() < nextAttemptAt.current) return;
    const book = store.getState();
    // A load belongs to the player it started for. When the wallet, the chain, or the season
    // changes while it runs, its results are dropped.
    const scope = book.scope;
    const stillMine = (): boolean => store.getState().scope === scope;
    const missingRecords = idsBetween(book.records.length, target.records);
    const missingScans = idsBetween(book.scans.length, target.scans);
    if (missingRecords.length === 0 && missingScans.length === 0 && book.ready) {
      decryption
        .decryptOwn([target.mapHandle])
        .then(([maps]) => {
          if (maps !== undefined && stillMine() && maps !== store.getState().mapCount) {
            store.getState().setMapCount(maps);
          }
        })
        .catch(() => undefined);
      return;
    }

    loading.current = true;
    const waitThenPass = (ms: number): void => {
      nextAttemptAt.current = Date.now() + ms;
      setTimeout(() => {
        setPass((count) => count + 1);
      }, ms);
    };
    void (async () => {
      try {
        const records = await readRecords(missingRecords);
        if (!stillMine()) return;
        const scans = await readScans(missingScans);
        if (!stillMine()) return;
        const [maps] = await decryption.decryptOwn([target.mapHandle]);
        if (!stillMine()) return;
        const state = store.getState();
        state.putRecords(records);
        state.putScans(scans);
        if (maps !== undefined) state.setMapCount(maps);
        if (records.length === missingRecords.length && scans.length === missingScans.length) {
          state.markReady();
        } else {
          // The node that answered is behind the one that counted: the rest comes shortly.
          waitThenPass(RETRY_AFTER_LAG_MS);
        }
      } catch (error) {
        // The reason may name a relayer or an RPC endpoint; the player reads a plain notice.
        if (stillMine()) store.getState().markFailed(isDecryptionTimeout(error));
        waitThenPass(RETRY_AFTER_FAILURE_MS);
      } finally {
        loading.current = false;
        setPass((count) => count + 1);
      }
    })();

    /**
     * Reads and decrypts records. A node behind the count returns empty records with zero
     * handles: only the records before the first empty one are kept, so the book never has a
     * hole and a zero handle is never decrypted.
     */
    async function readRecords(ids: readonly bigint[]): Promise<OwnRecord[]> {
      const all = await inBatches(ids, (id) => client.read('getRecord', [wallet, id]));
      const firstEmpty = all.findIndex((raw) => raw.result === zeroHash);
      const raws = firstEmpty === -1 ? all : all.slice(0, firstEmpty);
      const handles = raws.flatMap((raw) => [raw.result, raw.outcome, raw.contentCode]);
      const clear = raws.length === 0 ? [] : await decryption.decryptOwn(handles);
      return raws.map((raw, index) => {
        const at = (offset: number): bigint => clear[index * 3 + offset] ?? 0n;
        return toOwnRecord(ids[index] ?? 0n, raw, {
          result: at(0),
          outcome: at(1),
          contentCode: at(2),
        });
      });
    }

    /** Reads and decrypts scans, up to the first one a lagging node returns empty. */
    async function readScans(ids: readonly bigint[]): Promise<OwnScan[]> {
      const all = await inBatches(ids, (id) => client.read('getScan', [wallet, id]));
      const firstEmpty = all.findIndex((raw) => raw.signals.length === 0);
      const raws = firstEmpty === -1 ? all : all.slice(0, firstEmpty);
      const handles = raws.flatMap((raw) => [...raw.signals]);
      const clear = handles.length === 0 ? [] : await decryption.decryptOwn(handles);
      let offset = 0;
      return raws.map((raw, index) => {
        if (!isLakeId(raw.lakeId)) throw new RangeError(`Scan ${index} names no lake.`);
        const signals = clear.slice(offset, offset + raw.signals.length).map(Number);
        offset += raw.signals.length;
        return {
          id: ids[index] ?? 0n,
          lakeId: raw.lakeId,
          centerCell: raw.centerCell,
          radius: raw.radius,
          timestamp: Number(raw.timestamp),
          signals,
        };
      });
    }
  }, [target, pass, client, wallet, decryption, store]);
}

/**
 * Reads cast records again after a move changed them in place: an opening or an exhibit.
 *
 * @param shows Whether a read already shows the move. A node behind the receipt returns the
 *   record from before it, and that read must not replace what the book will hold next. Reads
 *   are repeated for a few seconds until it does; the last read is kept either way.
 */
export function useRecordRefresh(): (
  ids: readonly bigint[],
  shows?: (raw: RawRecord) => boolean,
) => Promise<void> {
  const { client, instance } = useGame();
  const { wallet } = usePlay();
  const decryption = useGameDecryption(instance.game);
  return async (ids, shows) => {
    const scope = useRecordBookStore.getState().scope;
    const raws = await inBatches(ids, (id) =>
      readUntil(() => client.read('getRecord', [wallet, id]), shows ?? (() => true)),
    );
    const clear = await decryption.decryptOwn(
      raws.flatMap((raw) => [raw.result, raw.outcome, raw.contentCode]),
    );
    // Results for a player who is no longer the current one are dropped.
    if (useRecordBookStore.getState().scope !== scope) return;
    useRecordBookStore.getState().putRecords(
      raws.map((raw, index) =>
        toOwnRecord(ids[index] ?? 0n, raw, {
          result: clear[index * 3] ?? 0n,
          outcome: clear[index * 3 + 1] ?? 0n,
          contentCode: clear[index * 3 + 2] ?? 0n,
        }),
      ),
    );
  };
}

/** The record book of the player. */
export function useRecordBook() {
  const records = useRecordBookStore((state) => state.records);
  const scans = useRecordBookStore((state) => state.scans);
  const mapCount = useRecordBookStore((state) => state.mapCount);
  const ready = useRecordBookStore((state) => state.ready);
  const failed = useRecordBookStore((state) => state.failed);
  const slow = useRecordBookStore((state) => state.slow);
  const retryNow = useRecordBookStore((state) => state.retryNow);
  return { records, scans, mapCount, ready, failed, slow, retryNow };
}
