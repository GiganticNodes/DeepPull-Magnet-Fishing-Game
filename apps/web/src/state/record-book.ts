import {
  decodeCastResult,
  isCastResultCode,
  isLakeId,
  isToolClass,
  type CastResult,
  type LakeId,
  type ToolClass,
} from '@deeppull/game-data';
import type { Hex } from 'viem';
import { create } from 'zustand';

/**
 * The cast records and scans of the player, with their encrypted fields decrypted for the
 * wallet. It lives in memory only, like the player store, and is rebuilt at every load from
 * the public views of the contract (PRD 13.5).
 */

/** A cast record of the player: the public fields of the contract and the decrypted ones. */
export interface OwnRecord {
  readonly id: bigint;
  readonly lakeId: LakeId;
  readonly cell: number;
  readonly toolClass: ToolClass;
  readonly vehicleClass: ToolClass;
  /** The magnet capacity of the cast, a public snapshot. */
  readonly capacityGrams: number;
  /** The cargo epoch of the vehicle at the cast: the record is in the cargo while it holds. */
  readonly cargoEpoch: number;
  /** Block time of the cast, in seconds. */
  readonly timestamp: number;
  readonly opened: boolean;
  /**
   * True once the record was sold on its own at the merchant (`sellItems`, ADR 0019). A record
   * of an older cargo epoch was sold with its hold, whatever this says.
   */
  readonly sold: boolean;
  /** 0 none, 1 requested, 2 requested with the content, 3 registered. */
  readonly exhibitState: number;
  readonly result: CastResult;
  /**
   * True when the cast hooked the object lying in the cell, false for a drifter (ADR 0015). Only
   * a hooked cast tells what the cell holds.
   */
  readonly hooked: boolean;
  /** The outcome word: zero unless the item left the lakebed. */
  readonly outcome: bigint;
  /** Content code of an opened container, 0 otherwise. */
  readonly contentCode: number;
  /** Handles of the encrypted fields, for public reveals. */
  readonly handles: { readonly outcome: Hex; readonly contentCode: Hex };
}

/** A detector scan of the player with its decrypted signals, row by row over the window. */
export interface OwnScan {
  readonly id: bigint;
  readonly lakeId: LakeId;
  readonly centerCell: number;
  readonly radius: number;
  readonly timestamp: number;
  /** 0 nothing, 1 metal, 2 valuable. */
  readonly signals: readonly number[];
}

/** The public fields of a cast record as the contract returns them. */
export interface RawRecord {
  readonly lakeId: number;
  readonly cellIndex: number;
  readonly toolClass: number;
  readonly vehicleClass: number;
  readonly capacityGrams: number;
  readonly cargoEpoch: number;
  readonly timestamp: bigint;
  readonly opened: boolean;
  readonly exhibitState: number;
  readonly sold: boolean;
  /** Whether the player owned the Bomb Disposal Kit at the cast. */
  readonly bombKit: boolean;
  readonly result: Hex;
  readonly outcome: Hex;
  readonly contentCode: Hex;
}

/** The decrypted fields of a cast record. */
export interface ClearRecord {
  readonly result: bigint;
  readonly outcome: bigint;
  readonly contentCode: bigint;
}

/** A record of the contract with its decrypted fields. Errors never repeat a decrypted value. */
export function toOwnRecord(id: bigint, raw: RawRecord, clear: ClearRecord): OwnRecord {
  const code = Number(clear.result);
  if (!isCastResultCode(code)) throw new RangeError(`Record ${id} holds no valid result.`);
  const { result, hooked } = decodeCastResult(code);
  if (!isLakeId(raw.lakeId)) throw new RangeError(`Record ${id} names no lake.`);
  if (!isToolClass(raw.toolClass) || !isToolClass(raw.vehicleClass)) {
    throw new RangeError(`Record ${id} names no tool or vehicle class.`);
  }
  return {
    id,
    lakeId: raw.lakeId,
    cell: raw.cellIndex,
    toolClass: raw.toolClass,
    vehicleClass: raw.vehicleClass,
    capacityGrams: raw.capacityGrams,
    cargoEpoch: raw.cargoEpoch,
    timestamp: Number(raw.timestamp),
    opened: raw.opened,
    sold: raw.sold,
    exhibitState: raw.exhibitState,
    result,
    hooked,
    outcome: clear.outcome,
    contentCode: Number(clear.contentCode),
    handles: { outcome: raw.outcome, contentCode: raw.contentCode },
  };
}

interface RecordBookState {
  /** `chainId:game:wallet` of the player the book belongs to. */
  readonly scope: string | undefined;
  /** Records by id: the record with id `n` is at index `n`. */
  readonly records: readonly OwnRecord[];
  readonly scans: readonly OwnScan[];
  /** The decrypted Torn Treasure Map counter, once read. */
  readonly mapCount: bigint | undefined;
  /** True once the records and scans that existed at load are in the book. */
  readonly ready: boolean;
  /** True when the book could not be read or decrypted. The loader tries again by itself. */
  readonly failed: boolean;
  /** True when the last failure was the Zama network not answering in time. */
  readonly slow: boolean;
  /** Counts the player's requests to try again now (`retryNow`). The loader watches it. */
  readonly retries: number;
  readonly enter: (scope: string) => void;
  readonly leave: () => void;
  /** Adds records or replaces them by id. */
  readonly putRecords: (records: readonly OwnRecord[]) => void;
  readonly putScans: (scans: readonly OwnScan[]) => void;
  readonly setMapCount: (mapCount: bigint) => void;
  readonly markReady: () => void;
  /** @param slow True when the Zama network did not answer in time. */
  readonly markFailed: (slow?: boolean) => void;
  /** Asks the loader to try again now instead of after its pause. */
  readonly retryNow: () => void;
}

const EMPTY = {
  scope: undefined,
  records: [],
  scans: [],
  mapCount: undefined,
  ready: false,
  failed: false,
  slow: false,
  retries: 0,
} as const;

/** Places entries at the index of their id. */
function placed<T extends { readonly id: bigint }>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  const next = [...current];
  for (const entry of incoming) next[Number(entry.id)] = entry;
  return next;
}

export const useRecordBookStore = create<RecordBookState>()((set, get) => ({
  ...EMPTY,
  enter(scope) {
    if (get().scope !== scope) set({ ...EMPTY, scope });
  },
  leave() {
    set(EMPTY);
  },
  putRecords(records) {
    set({ records: placed(get().records, records) });
  },
  putScans(scans) {
    set({ scans: placed(get().scans, scans) });
  },
  setMapCount(mapCount) {
    set({ mapCount });
  },
  markReady() {
    set({ ready: true, failed: false, slow: false });
  },
  markFailed(slow = false) {
    set({ failed: true, slow });
  },
  retryNow() {
    set({ retries: get().retries + 1 });
  },
}));
