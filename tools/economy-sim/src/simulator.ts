import {
  BEGINNER_LUCK_CASTS,
  BEGINNER_TABLE,
  CAST_CYCLE_TARGET_SECONDS,
  CELL_COUNT,
  CONTENT_VARIANTS,
  DETECTOR_LEVELS,
  DRIVE_SECONDS_PER_KM,
  FUEL_PRICE_PER_UNIT,
  GRID_SIZE,
  LAKE_IDS,
  MAIN_PROGRESSION,
  RESIDENT_HOOK_WEIGHT,
  ROLL_SLOTS,
  STARTING_COINS,
  STRAIN_ALMOST_FACTOR,
  STRAIN_HEAVY_FACTOR,
  TIER,
  TOOL_CLASSES,
  WEIGHT_DENOMINATOR,
  cableSku,
  cargoCapacityGrams,
  cellZone,
  containerTableByCode,
  containerTierForRoll,
  contentCode,
  contentValue,
  entryWordValue,
  forClass,
  forLevel,
  fuelUnits,
  isContainerCode,
  isItemCode,
  itemSellPrice,
  lakeById,
  lakebedEntryByCode,
  lookupPlain,
  magnetCapacityGrams,
  magnetSku,
  shopItemBySku,
  vehicleSku,
  type CableLevel,
  type LakeId,
  type LakebedEntry,
  type MagnetLevel,
  type ToolClass,
  type ZoneId,
} from '@deeppull/game-data';

import { ZONE_CELLS, castOutcome, reachableZones, roundTripRate } from './analytics.ts';
import { createRandom, drawSeed, type Random } from './random.ts';

/**
 * Behavior assumptions of the simulated player (PRD section 9.2). These are
 * not game rules: every game number comes from `@deeppull/game-data`.
 */
export const ASSUMPTIONS = {
  /** Seconds to open one container. */
  openSeconds: 20,
  /** Seconds spent in Town on every trip. */
  shopSeconds: 30,
  /** Seconds per purchase. */
  purchaseSeconds: 20,
  /** Seconds per detector scan. */
  scanSeconds: 20,
  /** A fishing session is rated as at most this many minutes long. */
  maxFillMinutes: 25,
  /** A player who is not done after this much simulated time counts as not finished. */
  timeLimitSeconds: 40 * 3_600,
  /** The player thinks about scanning at most once per this many seconds. */
  scanCheckSeconds: 60,
  /** A scan is worth it when at least this share of a full window is still unknown. */
  scanMinimumShare: 0.5,
  /** Lowest detector level that tells Valuable from Metal. */
  valuableSignalLevel: 1,
} as const;

/** 0 means no detector. */
export type DetectorOption = 0 | 1 | 2 | 3;

export type CastResult = 'empty' | 'stuck' | 'hazard' | 'caught' | 'cargoFull';

/** What happened to one simulated player. */
export interface PlayerRun {
  /** False when the time limit ended the run before the last purchase. */
  readonly finished: boolean;
  /** Simulated seconds at which each main progression step was bought. */
  readonly reachedSeconds: readonly number[];
  readonly casts: number;
  readonly opens: number;
  readonly trips: number;
  readonly sales: number;
  readonly scans: number;
  readonly fuelSpent: number;
  /** Coins left at the end. */
  readonly coins: number;
  readonly results: Readonly<Record<CastResult, number>>;
}

export interface SimulationOptions {
  readonly players: number;
  readonly seed: number;
  readonly detectorLevel?: DetectorOption;
}

type PurchaseEffect =
  | { readonly kind: 'magnet'; readonly toolClass: ToolClass; readonly level: MagnetLevel }
  | { readonly kind: 'vehicle'; readonly toolClass: ToolClass }
  | { readonly kind: 'cable'; readonly level: CableLevel };

interface Step {
  readonly price: number;
  readonly effect: PurchaseEffect;
}

/** What each SKU of the main progression changes, built from the public SKU helpers. */
function buildEffects(): ReadonlyMap<number, PurchaseEffect> {
  const effects = new Map<number, PurchaseEffect>();
  for (const toolClass of TOOL_CLASSES) {
    for (const level of [2, 3] as const) {
      effects.set(magnetSku(toolClass, level), { kind: 'magnet', toolClass, level });
    }
  }
  for (const toolClass of [2, 3, 4] as const) {
    effects.set(vehicleSku(toolClass), { kind: 'vehicle', toolClass });
  }
  for (const level of [2, 3] as const) {
    effects.set(cableSku(level), { kind: 'cable', level });
  }
  return effects;
}

function buildSteps(): readonly Step[] {
  const effects = buildEffects();
  return MAIN_PROGRESSION.map((sku) => {
    const effect = effects.get(sku);
    if (effect === undefined) {
      throw new Error(`Main progression SKU ${sku} is not a magnet, vehicle, or cable.`);
    }
    return { price: shopItemBySku(sku).price, effect };
  });
}

const STEPS = buildSteps();

/** Number of purchases in the main progression. */
export const STEP_COUNT = STEPS.length;

/** A cell the player knows to be liftable is always cast first. */
const KNOWN_LIFTABLE_VALUE = 1e9;

/** The chance that a cast hooks the object lying in the cell (ADR 0015). */
const HOOK_CHANCE = RESIDENT_HOOK_WEIGHT / WEIGHT_DENOMINATOR;

/** The 8 bit tier roll of a container. */
const TIER_ROLL_VALUES = 256;

type CellContent = LakebedEntry | 'empty' | 'unknown';

interface CellState {
  /**
   * The object lying in the cell. `unknown` until first contact, like a cell
   * that was never generated on chain.
   */
  content: CellContent;
  /**
   * What the player learned from a hooked Stuck or Cargo Full result: the
   * capacity in grams that is enough to lift the object lying there. Null when
   * nothing is known.
   */
  liftableFrom: number | null;
}

/** Detector signal of a cell: undefined when not scanned, else 0 nothing, 1 metal, 2 valuable. */
type Signal = 0 | 1 | 2 | undefined;

const ZONE_OF_CELL: readonly ZoneId[] = Array.from({ length: CELL_COUNT }, (_, cell) =>
  cellZone(cell),
);

function newCells(): CellState[] {
  return Array.from({ length: CELL_COUNT }, () => ({
    content: 'unknown',
    liftableFrom: null,
  }));
}

function newSignals(): Signal[] {
  return Array.from({ length: CELL_COUNT }, () => undefined);
}

function cellAt(cells: readonly CellState[], index: number): CellState {
  const cell = cells[index];
  if (cell === undefined) throw new RangeError(`Cell index ${index} is outside the grid.`);
  return cell;
}

/** A Rare or better item or any container: what a valuable detector signal means (PRD 8.5). */
function isValuableCode(code: number): boolean {
  if (isContainerCode(code)) return true;
  if (!isItemCode(code)) return false;
  const entry = lakebedEntryByCode(code);
  return entry.kind === 'item' && entry.tier >= TIER.rare;
}

/** Cells of the scan window around a center, clipped at the grid edge, row by row. */
function windowCells(center: number, radius: number): number[] {
  const centerX = center % GRID_SIZE;
  const centerY = Math.floor(center / GRID_SIZE);
  const cells: number[] = [];
  for (
    let y = Math.max(0, centerY - radius);
    y <= Math.min(GRID_SIZE - 1, centerY + radius);
    y += 1
  ) {
    for (
      let x = Math.max(0, centerX - radius);
      x <= Math.min(GRID_SIZE - 1, centerX + radius);
      x += 1
    ) {
      cells.push(y * GRID_SIZE + x);
    }
  }
  return cells;
}

/**
 * One player following the baseline policy of the Python reference
 * (`tools/economy-sim/reference/economy_sim_reference.py`): buy the main
 * progression in order, fish the lake with the best estimated income with the
 * strongest tool allowed there, cast the best cell (cells have no cooldown, ADR
 * 0015), return to stuck cells once the tool is strong enough, open containers at
 * once, and drive back to sell when the cargo is full or the next purchase is
 * affordable. Each cast hooks the object lying in the cell with `HOOK_CHANCE`,
 * else an object drifting through, drawn from the same table; the player learns
 * which one from the result. The first `BEGINNER_LUCK_CASTS` casts are beginner
 * luck: a lucky drifter from the lake's beginner table, the cell untouched (ADR 0017).
 */
class PlayerSimulation {
  private readonly random: Random;
  private readonly detector: DetectorOption;

  private time = 0;
  private coins: number = STARTING_COINS;
  private readonly magnetLevel: Record<ToolClass, 0 | MagnetLevel> = { 1: 1, 2: 0, 3: 0, 4: 0 };
  private cableLevel: CableLevel = 1;
  private step = 0;

  private readonly cells: Record<LakeId, CellState[]> = {
    1: newCells(),
    2: newCells(),
    3: newCells(),
    4: newCells(),
  };
  private readonly signals: Record<LakeId, Signal[]> = {
    1: newSignals(),
    2: newSignals(),
    3: newSignals(),
    4: newSignals(),
  };

  private charges: number;
  private lastRecharge = 0;
  private nextScanCheck = 0;

  private readonly reached: number[] = [];
  private casts = 0;
  private opens = 0;
  private trips = 0;
  private sales = 0;
  private scans = 0;
  private fuelSpent = 0;
  private readonly results: Record<CastResult, number> = {
    empty: 0,
    stuck: 0,
    hazard: 0,
    caught: 0,
    cargoFull: 0,
  };

  constructor(random: Random, detector: DetectorOption) {
    this.random = random;
    this.detector = detector;
    this.charges = detector === 0 ? 0 : forLevel(DETECTOR_LEVELS, detector).maxCharges;
  }

  run(): PlayerRun {
    while (this.step < STEPS.length && this.time < ASSUMPTIONS.timeLimitSeconds) {
      this.session();
    }
    return {
      finished: this.step === STEPS.length,
      reachedSeconds: this.reached,
      casts: this.casts,
      opens: this.opens,
      trips: this.trips,
      sales: this.sales,
      scans: this.scans,
      fuelSpent: this.fuelSpent,
      coins: this.coins,
      results: this.results,
    };
  }

  /** The strongest owned tool the lake allows, and what it lifts. */
  private tool(lakeId: LakeId): { toolClass: ToolClass; capacityGrams: number } {
    let best: { toolClass: ToolClass; level: MagnetLevel } | undefined;
    for (const toolClass of lakeById(lakeId).toolClasses) {
      const level = this.magnetLevel[toolClass];
      if (level !== 0 && (best === undefined || toolClass > best.toolClass)) {
        best = { toolClass, level };
      }
    }
    if (best === undefined) {
      throw new Error(`No owned tool is allowed at ${lakeById(lakeId).name}.`);
    }
    return {
      toolClass: best.toolClass,
      capacityGrams: magnetCapacityGrams(best.toolClass, best.level),
    };
  }

  /** Estimated net coins per minute of a round trip to the lake. */
  private lakeRate(lakeId: LakeId): number {
    const { toolClass, capacityGrams } = this.tool(lakeId);
    return roundTripRate(lakeId, toolClass, capacityGrams, this.cableLevel, {
      tripSeconds: 2 * this.driveSeconds(lakeId) + ASSUMPTIONS.shopSeconds,
      fuelCoins: this.roundTripFuel(lakeId, toolClass),
      cargoCapacityGrams: cargoCapacityGrams(toolClass, 1),
      maxFillMinutes: ASSUMPTIONS.maxFillMinutes,
    });
  }

  private bestLake(): LakeId {
    let best: LakeId = 1;
    let bestRate = Number.NEGATIVE_INFINITY;
    for (const lakeId of LAKE_IDS) {
      const rate = this.lakeRate(lakeId);
      if (rate > bestRate) {
        best = lakeId;
        bestRate = rate;
      }
    }
    return best;
  }

  private driveSeconds(lakeId: LakeId): number {
    return (lakeById(lakeId).distanceMeters / 1_000) * DRIVE_SECONDS_PER_KM;
  }

  private roundTripFuel(lakeId: LakeId, vehicleClass: ToolClass): number {
    return 2 * fuelUnits(0, lakeId, vehicleClass) * FUEL_PRICE_PER_UNIT;
  }

  private nextPrice(): number {
    return STEPS[this.step]?.price ?? Number.POSITIVE_INFINITY;
  }

  private buy(): void {
    for (
      let step = STEPS[this.step];
      step !== undefined && this.coins >= step.price;
      step = STEPS[this.step]
    ) {
      this.coins -= step.price;
      this.time += ASSUMPTIONS.purchaseSeconds;
      const { effect } = step;
      switch (effect.kind) {
        case 'magnet':
          this.magnetLevel[effect.toolClass] = effect.level;
          break;
        case 'vehicle':
          this.magnetLevel[effect.toolClass] = 1;
          break;
        case 'cable':
          this.cableLevel = effect.level;
          break;
      }
      this.reached.push(this.time);
      this.step += 1;
    }
  }

  private sample(lakeId: LakeId, zone: ZoneId | typeof BEGINNER_TABLE): CellContent {
    const entry = lookupPlain(lakeId, zone, this.random.int(ROLL_SLOTS));
    return entry.kind === 'empty' ? 'empty' : lakebedEntryByCode(entry.code);
  }

  /**
   * Expected coins of casting a cell, given what the detector said about the
   * object lying there: it is met with `HOOK_CHANCE`, a drifter otherwise.
   */
  private signalValue(lakeId: LakeId, zone: ZoneId, capacityGrams: number, signal: Signal): number {
    const outcome = castOutcome(lakeId, zone, capacityGrams);
    return HOOK_CHANCE * this.residentValue(outcome, signal) + (1 - HOOK_CHANCE) * outcome.coins;
  }

  /** Expected coins of the object lying in a cell, given its signal. */
  private residentValue(outcome: ReturnType<typeof castOutcome>, signal: Signal): number {
    if (signal === undefined) return outcome.coins;
    if (signal === 0) return 0;
    if (signal === 2) return outcome.valuableCoins / outcome.valuableChance;
    if (this.detector >= ASSUMPTIONS.valuableSignalLevel) {
      return (outcome.coins - outcome.valuableCoins) / (1 - outcome.empty - outcome.valuableChance);
    }
    return outcome.coins / (1 - outcome.empty);
  }

  /** The best cell that is not known to be too heavy, or undefined. */
  private pickCell(lakeId: LakeId, capacityGrams: number): number | undefined {
    const cells = this.cells[lakeId];
    const signals = this.signals[lakeId];
    let best: number[] = [];
    let bestValue = -1;
    for (const zone of reachableZones(this.cableLevel)) {
      // Most cells are not scanned, and their value depends only on the zone.
      const unscannedValue = this.signalValue(lakeId, zone, capacityGrams, undefined);
      for (const index of ZONE_CELLS[zone]) {
        const cell = cellAt(cells, index);
        if (cell.liftableFrom !== null && cell.liftableFrom > capacityGrams) continue;
        const signal = signals[index];
        let value = unscannedValue;
        if (cell.liftableFrom !== null) {
          value = KNOWN_LIFTABLE_VALUE;
        } else if (signal !== undefined) {
          value = this.signalValue(lakeId, zone, capacityGrams, signal);
        }
        if (value > bestValue) {
          best = [index];
          bestValue = value;
        } else if (value === bestValue) {
          best.push(index);
        }
      }
    }
    if (best.length === 0 || bestValue <= 0) return undefined;
    return this.random.pick(best);
  }

  private tryScan(lakeId: LakeId, capacityGrams: number): void {
    if (this.detector === 0) return;
    const { rechargeSeconds, maxCharges, radius } = forLevel(DETECTOR_LEVELS, this.detector);

    const gained = Math.floor((this.time - this.lastRecharge) / rechargeSeconds);
    if (gained > 0) {
      this.charges = Math.min(maxCharges, this.charges + gained);
      this.lastRecharge += gained * rechargeSeconds;
    }
    if (this.charges === maxCharges) this.lastRecharge = this.time;
    if (this.charges === 0 || this.time < this.nextScanCheck) return;
    this.nextScanCheck = this.time + ASSUMPTIONS.scanCheckSeconds;

    const cells = this.cells[lakeId];
    const signals = this.signals[lakeId];
    const zones = reachableZones(this.cableLevel);
    const cellValue = (zone: ZoneId): number => castOutcome(lakeId, zone, capacityGrams).coins;

    // Scan where the window holds the most value the player knows nothing about.
    let best: number | undefined;
    let bestScore = 0;
    for (let center = 0; center < CELL_COUNT; center += 1) {
      let score = 0;
      for (const index of windowCells(center, radius)) {
        const zone = ZONE_OF_CELL[index];
        if (
          zone !== undefined &&
          zones.includes(zone) &&
          signals[index] === undefined &&
          cellAt(cells, index).liftableFrom === null
        ) {
          score += cellValue(zone);
        }
      }
      if (score > bestScore) {
        best = center;
        bestScore = score;
      }
    }

    const outermostZone = zones.at(-1);
    if (best === undefined || outermostZone === undefined) return;
    const fullWindow = (2 * radius + 1) ** 2 * cellValue(outermostZone);
    if (bestScore < ASSUMPTIONS.scanMinimumShare * fullWindow) return;

    this.charges -= 1;
    this.scans += 1;
    this.time += ASSUMPTIONS.scanSeconds;
    for (const index of windowCells(best, radius)) {
      const cell = cellAt(cells, index);
      const zone = ZONE_OF_CELL[index];
      if (zone === undefined) continue;
      if (cell.content === 'unknown') cell.content = this.sample(lakeId, zone);
      const { content } = cell;
      if (content === 'empty' || content === 'unknown') {
        signals[index] = 0;
      } else if (this.detector >= ASSUMPTIONS.valuableSignalLevel && isValuableCode(content.code)) {
        signals[index] = 2;
      } else {
        signals[index] = 1;
      }
    }
  }

  /** One round trip: drive to the best lake, fish, drive back, sell, and buy. */
  private session(): void {
    const lakeId = this.bestLake();
    const { toolClass, capacityGrams } = this.tool(lakeId);
    const cells = this.cells[lakeId];
    const signals = this.signals[lakeId];
    const cargoCapacity = cargoCapacityGrams(toolClass, 1);
    const cycleSeconds = forClass(CAST_CYCLE_TARGET_SECONDS, toolClass);
    const strongestCapacity = Math.max(
      ...lakeById(lakeId).toolClasses.map((allowed) => magnetCapacityGrams(allowed, 3)),
    );

    this.trips += 1;
    this.time += this.driveSeconds(lakeId);
    let cargoGrams = 0;
    let cargoValue = 0;

    for (;;) {
      if (cargoValue > 0 && this.coins + cargoValue >= this.nextPrice()) break;

      this.tryScan(lakeId, capacityGrams);
      const index = this.pickCell(lakeId, capacityGrams);
      // Without a cooldown a cell is always free; only a lake of known heavy cells ends the stay.
      if (index === undefined) break;

      const cell = cellAt(cells, index);
      const zone = cellZone(index);
      // Beginner luck (ADR 0017): the first casts meet a lucky drifter from the lake's beginner
      // table and leave the cell alone. Afterwards the cell is generated on first contact,
      // whichever object the magnet meets.
      const beginner = this.casts < BEGINNER_LUCK_CASTS;
      if (!beginner && cell.content === 'unknown') cell.content = this.sample(lakeId, zone);
      const hooked = !beginner && this.random.int(WEIGHT_DENOMINATOR) < RESIDENT_HOOK_WEIGHT;
      let met: CellContent;
      if (beginner) met = this.sample(lakeId, BEGINNER_TABLE);
      else met = hooked ? cell.content : this.sample(lakeId, zone);
      this.time += cycleSeconds;
      this.casts += 1;

      /** The object of the cell left the lakebed: a fresh one takes its place. */
      const refill = (): void => {
        if (!hooked) return;
        cell.content = this.sample(lakeId, zone);
        cell.liftableFrom = null;
        signals[index] = undefined;
      };

      if (met === 'empty' || met === 'unknown') {
        this.results.empty += 1;
        refill();
        continue;
      }

      if (met.grams > capacityGrams) {
        // Stuck. A drifter slips away; the strain of the object lying there bounds its weight,
        // and its signal stays valid.
        this.results.stuck += 1;
        if (!hooked) continue;
        if (met.grams <= STRAIN_ALMOST_FACTOR * capacityGrams) {
          cell.liftableFrom = STRAIN_ALMOST_FACTOR * capacityGrams;
        } else if (met.grams <= STRAIN_HEAVY_FACTOR * capacityGrams) {
          cell.liftableFrom = STRAIN_HEAVY_FACTOR * capacityGrams;
        } else {
          cell.liftableFrom = strongestCapacity;
        }
        continue;
      }

      if (met.kind === 'hazard') {
        this.results.hazard += 1;
        this.coins = Math.max(0, this.coins - entryWordValue(met));
        refill();
        continue;
      }

      if (cargoGrams + met.grams > cargoCapacity) {
        // Cargo Full: the object stays. When it lies in the cell, the tool is known to lift it.
        this.results.cargoFull += 1;
        if (hooked) cell.liftableFrom = capacityGrams;
        break;
      }

      this.results.caught += 1;
      cargoGrams += met.grams;
      if (met.kind === 'container') {
        this.time += ASSUMPTIONS.openSeconds;
        this.opens += 1;
        const tier = containerTierForRoll(
          containerTableByCode(met.code),
          this.random.int(TIER_ROLL_VALUES),
        );
        cargoValue += contentValue(contentCode(tier, this.random.pick(CONTENT_VARIANTS)));
      } else {
        cargoValue += itemSellPrice(met);
      }
      refill();
    }

    this.time += this.driveSeconds(lakeId) + ASSUMPTIONS.shopSeconds;
    this.sales += 1;
    const fuel = this.roundTripFuel(lakeId, toolClass);
    this.fuelSpent += fuel;
    this.coins = Math.max(0, this.coins + cargoValue - fuel);
    this.buy();
  }
}

export function simulatePlayer(random: Random, detectorLevel: DetectorOption = 0): PlayerRun {
  return new PlayerSimulation(random, detectorLevel).run();
}

/** Simulates independent players. Player `i` gets the same seed however many players follow. */
export function runSimulation(options: SimulationOptions): readonly PlayerRun[] {
  if (!Number.isInteger(options.players) || options.players <= 0) {
    throw new RangeError(`Player count ${options.players} must be a positive whole number.`);
  }
  const seeds = createRandom(options.seed);
  return Array.from({ length: options.players }, () =>
    simulatePlayer(createRandom(drawSeed(seeds)), options.detectorLevel ?? 0),
  );
}
