import {
  CAST_RESULT,
  decodeCastResult,
  isCastResultCode,
  isStuckResult,
  lakeById,
  lakebedEntryByCode,
  magnetCapacityGrams,
  strainBound,
  unpackOutcomeWord,
  type LakeId,
  type ToolClass,
} from '@deeppull/game-data';

/**
 * The private knowledge of one wallet, like the knowledge layer of the client (PRD 8.4): which
 * cells hold something too heavy and how heavy at most, where a treasure map placed a find,
 * which caught containers wait to be opened, and whether a hold reported Cargo Full. Cells have
 * no cooldown (ADR 0015). It lives in memory only and is rebuilt from the chain after a restart.
 */

/** What the bot learned about one cell. */
export interface CellNote {
  /** A lifting capacity in grams that is enough for what the cell holds. */
  readonly liftableFrom?: number;
  /** A treasure map placed an Epic or Legendary item in the cell. */
  readonly treasure?: boolean;
}

/** What the bot knows about one lakebed. */
export interface LakeView {
  readonly notes: ReadonlyMap<number, CellNote>;
}

/** A cast record in the hold of a vehicle. */
export interface HoldRecord {
  readonly recordId: bigint;
  readonly vehicleClass: ToolClass;
}

/** The knowledge as the policy reads it. */
export interface KnowledgeView {
  lake(lakeId: LakeId): LakeView;
  /** Caught containers that are still in a hold and were not opened, oldest first. */
  readonly toOpen: readonly HoldRecord[];
  /** Whether a cast reported Cargo Full since the last sale of this vehicle's cargo. */
  cargoFull(vehicleClass: ToolClass): boolean;
}

/** One decrypted cast record. */
export interface CastLearning {
  readonly lakeId: LakeId;
  readonly cell: number;
  /** Chain time of the cast. */
  readonly at: number;
  readonly recordId: bigint;
  readonly vehicleClass: ToolClass;
  /** The magnet capacity the cast was made with: a public snapshot of the record. */
  readonly capacityGrams: number;
  /** The decrypted result code: 0 to 6, plus 8 when the cast hooked the object of the cell. */
  readonly result: number;
  /** The decrypted outcome word: zero unless something left the lakebed. */
  readonly outcomeWord: bigint;
}

interface LakeMemory {
  readonly notes: Map<number, CellNote>;
}

/**
 * The heaviest thing a lake can hold: what its strongest allowed tool lifts at magnet level 3.
 * Game data guarantees that no lake spawns more (PRD 5.1).
 */
function heaviestAt(lakeId: LakeId): number {
  return Math.max(
    ...lakeById(lakeId).toolClasses.map((toolClass) => magnetCapacityGrams(toolClass, 3)),
  );
}

export class Knowledge implements KnowledgeView {
  private readonly lakes = new Map<LakeId, LakeMemory>();
  private readonly hold: HoldRecord[] = [];
  private readonly full = new Set<ToolClass>();

  private memory(lakeId: LakeId): LakeMemory {
    let memory = this.lakes.get(lakeId);
    if (memory === undefined) {
      memory = { notes: new Map() };
      this.lakes.set(lakeId, memory);
    }
    return memory;
  }

  lake(lakeId: LakeId): LakeView {
    return this.memory(lakeId);
  }

  get toOpen(): readonly HoldRecord[] {
    return this.hold;
  }

  cargoFull(vehicleClass: ToolClass): boolean {
    return this.full.has(vehicleClass);
  }

  /**
   * Learns from one decrypted cast (ADR 0015). A cast that met an object drifting through
   * changes nothing the bot knows about the cell. A cast that hooked the object of the cell
   * either took it out (the cell got a fresh roll, so its note is dropped) or left it there: a
   * stuck object with its strain bound, or one that fits but found the hold full.
   *
   * @throws RangeError when the code is no result code. The message holds no decrypted value.
   */
  learnCast(cast: CastLearning): void {
    if (!isCastResultCode(cast.result)) throw new RangeError('A cast result code is invalid.');
    const { result, hooked } = decodeCastResult(cast.result);
    const notes = this.memory(cast.lakeId).notes;
    const previous = notes.get(cast.cell);

    if (result === CAST_RESULT.cargoFull) this.full.add(cast.vehicleClass);
    if (result === CAST_RESULT.caught) {
      const { code } = unpackOutcomeWord(cast.outcomeWord);
      if (lakebedEntryByCode(code).kind === 'container') {
        this.hold.push({ recordId: cast.recordId, vehicleClass: cast.vehicleClass });
      }
    }
    if (!hooked) return;

    if (isStuckResult(result)) {
      const bound = strainBound(result, cast.capacityGrams);
      notes.set(cast.cell, {
        ...previous,
        liftableFrom: bound.atMostGrams ?? Math.max(heaviestAt(cast.lakeId), bound.aboveGrams + 1),
      });
      return;
    }
    if (result === CAST_RESULT.cargoFull) {
      // The object fits the magnet; only the hold was too full. It waits for the next trip.
      notes.set(cast.cell, { ...previous, liftableFrom: cast.capacityGrams });
      return;
    }
    notes.delete(cast.cell);
  }

  /** A record left the list of containers to open: opened, sold, or not openable. */
  dropRecord(recordId: bigint): void {
    const index = this.hold.findIndex((record) => record.recordId === recordId);
    if (index !== -1) this.hold.splice(index, 1);
  }

  /** The cargo of a vehicle was sold: its records are no longer in a hold. */
  sold(vehicleClass: ToolClass): void {
    for (let index = this.hold.length - 1; index >= 0; index -= 1) {
      if (this.hold[index]?.vehicleClass === vehicleClass) this.hold.splice(index, 1);
    }
    this.full.delete(vehicleClass);
  }

  /** A treasure map was used on a cell: an Epic or Legendary item lies there now. */
  mapPlaced(lakeId: LakeId, cell: number): void {
    this.memory(lakeId).notes.set(cell, { treasure: true });
  }
}
