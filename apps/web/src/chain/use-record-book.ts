import { useGameDecryption } from '@deeppull/fhe-client';
import { isLakeId } from '@deeppull/game-data';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { PLAYER_REFRESH_MS } from '../app/config.ts';
import { useGame } from '../app/GameContext.tsx';
import { usePlay } from '../app/PlayContext.tsx';
import {
  toOwnRecord,
  useRecordBookStore,
  type OwnRecord,
  type OwnScan,
} from '../state/record-book.ts';

/** The first element of the query keys of the record book, for a refresh after a move. */
export const RECORD_BOOK_QUERY_KEY = 'record-book';

/** Records read from the chain at the same time. */
const READ_BATCH = 20;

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
  // Moves that land while a load runs are picked up by one more pass after it.
  const [pass, setPass] = useState(0);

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
    const book = store.getState();
    const missingRecords = idsBetween(book.records.length, target.records);
    const missingScans = idsBetween(book.scans.length, target.scans);
    if (book.failed) return;
    if (missingRecords.length === 0 && missingScans.length === 0 && book.ready) {
      void decryption.decryptOwn([target.mapHandle]).then(([maps]) => {
        if (maps !== undefined && maps !== store.getState().mapCount) {
          store.getState().setMapCount(maps);
        }
      });
      return;
    }

    loading.current = true;
    void (async () => {
      try {
        const records = await readRecords(missingRecords);
        const scans = await readScans(missingScans);
        const [maps] = await decryption.decryptOwn([target.mapHandle]);
        const state = store.getState();
        state.putRecords(records);
        state.putScans(scans);
        if (maps !== undefined) state.setMapCount(maps);
        state.markReady();
      } catch {
        // The reason may name a relayer or an RPC endpoint; the player reads a plain notice.
        store.getState().markFailed();
      } finally {
        loading.current = false;
        setPass((count) => count + 1);
      }
    })();

    async function readRecords(ids: readonly bigint[]): Promise<OwnRecord[]> {
      const raws = await inBatches(ids, (id) => client.read('getRecord', [wallet, id]));
      const handles = raws.flatMap((raw) => [raw.result, raw.outcome, raw.contentCode]);
      const clear = await decryption.decryptOwn(handles);
      return raws.map((raw, index) => {
        const at = (offset: number): bigint => clear[index * 3 + offset] ?? 0n;
        return toOwnRecord(ids[index] ?? 0n, raw, {
          result: at(0),
          outcome: at(1),
          contentCode: at(2),
        });
      });
    }

    async function readScans(ids: readonly bigint[]): Promise<OwnScan[]> {
      const raws = await inBatches(ids, (id) => client.read('getScan', [wallet, id]));
      const clear = await decryption.decryptOwn(raws.flatMap((raw) => [...raw.signals]));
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

/** Reads cast records again after a move changed them in place: an opening or an exhibit. */
export function useRecordRefresh(): (ids: readonly bigint[]) => Promise<void> {
  const { client, instance } = useGame();
  const { wallet } = usePlay();
  const decryption = useGameDecryption(instance.game);
  return async (ids) => {
    const raws = await inBatches(ids, (id) => client.read('getRecord', [wallet, id]));
    const clear = await decryption.decryptOwn(
      raws.flatMap((raw) => [raw.result, raw.outcome, raw.contentCode]),
    );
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
  return { records, scans, mapCount, ready, failed };
}
