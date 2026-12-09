import { CODE_RANGES_BY_KIND, entryWordValue, type LakebedEntry } from './catalog/index.ts';
import { ROLL_SLOTS, WEIGHT_DENOMINATOR } from './odds.ts';
import {
  DEFAULT_TABLE_INPUTS,
  buildBeginnerTable,
  buildLakeZoneTable,
  lightLimitGrams,
  type TableInputs,
} from './tables/lake-tables.ts';
import { OUTCOME_WORD_LAYOUT, packOutcomeWord } from './tables/outcome-word.ts';
import { TIERS } from './tiers.ts';
import { CABLE_REACH_CELLS, MAGNET_CAPACITY_GRAMS } from './tools.ts';
import {
  CABLE_LEVELS,
  TIER_INDICES,
  TOOL_CLASSES,
  ZONE_IDS,
  forClass,
  forLake,
  forLevel,
  type PerClass,
  type PerLake,
  type PerLevel,
  type PerTier,
} from './types.ts';
import { CARGO_CAPACITY_GRAMS, VEHICLES, type Vehicle } from './vehicles.ts';
import {
  CELL_COUNT,
  LAKES,
  SHORE_CELLS,
  TOWN,
  ZONES,
  withinCableReach,
  type Lake,
} from './world.ts';

/** Everything the build failing checks look at. Tests pass altered copies. */
export interface ValidationInputs extends TableInputs {
  readonly lakes: PerLake<Lake>;
  readonly magnetCapacityGrams: PerClass<PerLevel<number>>;
  readonly vehicles: PerClass<Vehicle>;
  /** Cable reach per level in cells (ADR 0016). */
  readonly cableReachCells: PerLevel<number>;
  /** Cargo capacity per vehicle class and cargo level. */
  readonly cargoCapacityGrams: PerClass<PerLevel<number>>;
}

export const DEFAULT_VALIDATION_INPUTS: ValidationInputs = {
  ...DEFAULT_TABLE_INPUTS,
  lakes: LAKES,
  magnetCapacityGrams: MAGNET_CAPACITY_GRAMS,
  vehicles: VEHICLES,
  cableReachCells: CABLE_REACH_CELLS,
  cargoCapacityGrams: CARGO_CAPACITY_GRAMS,
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lakebedEntriesOf(inputs: ValidationInputs): readonly LakebedEntry[] {
  return [...inputs.items, ...inputs.containers, ...inputs.hazards];
}

function checkWeightRow(problems: string[], label: string, row: readonly number[]): void {
  if (row.some((weight) => !Number.isInteger(weight) || weight < 0)) {
    problems.push(`${label} must be whole non negative numbers.`);
  }
  const total = row.reduce((sum, weight) => sum + weight, 0);
  if (total !== WEIGHT_DENOMINATOR) {
    problems.push(`${label} sum to ${total}, expected ${WEIGHT_DENOMINATOR}.`);
  }
}

/** Every authored weight row sums to 256 (CLAUDE.md section 8). */
function checkWeightRows(problems: string[], inputs: ValidationInputs): void {
  for (const zone of ZONES) {
    const category = inputs.zoneCategoryWeights[zone.id];
    checkWeightRow(problems, `Zone category weights of ${zone.name}`, [
      category.empty,
      category.item,
      category.container,
      category.hazard,
    ]);
    checkWeightRow(problems, `Zone tier weights of ${zone.name}`, inputs.zoneTierWeights[zone.id]);
  }
  for (const lake of inputs.lakes) {
    for (const zone of ZONES) {
      checkWeightRow(
        problems,
        `Class weights of ${lake.name} ${zone.name}`,
        forLake(inputs.lakeZoneClassWeights, lake.id)[zone.id],
      );
    }
  }
  const beginner = inputs.beginnerCategoryWeights;
  checkWeightRow(problems, 'Beginner category weights', [
    beginner.empty,
    beginner.item,
    beginner.container,
    beginner.hazard,
  ]);
  if (beginner.empty !== 0 || beginner.hazard !== 0) {
    problems.push('Beginner luck is never Empty and never a hazard: both weights must be 0.');
  }
  checkWeightRow(problems, 'Beginner tier weights', inputs.beginnerTierWeights);
  for (const zone of ZONES) {
    const favour = inputs.zoneLightFavour[zone.id];
    if (!Number.isInteger(favour) || favour < 1) {
      problems.push(`The light favour of ${zone.name} must be a whole number of at least 1.`);
    }
  }
  for (const container of inputs.containers) {
    checkWeightRow(problems, `Tier weights of ${container.name}`, container.tierWeights);
  }
}

/** Codes are unique and inside a range of their kind (PRD 10, ADR 0022). */
function checkCodes(problems: string[], inputs: ValidationInputs): void {
  const nameByCode = new Map<number, string>();
  for (const entry of lakebedEntriesOf(inputs)) {
    const ranges = CODE_RANGES_BY_KIND[entry.kind];
    const inside = ranges.some((range) => entry.code >= range.first && entry.code <= range.last);
    if (!Number.isInteger(entry.code) || !inside) {
      const allowed = ranges.map((range) => `${range.first} to ${range.last}`).join(' or ');
      problems.push(
        `${entry.name} has code ${entry.code}, but a ${entry.kind} code must be ${allowed}.`,
      );
    }
    const other = nameByCode.get(entry.code);
    if (other === undefined) {
      nameByCode.set(entry.code, entry.name);
    } else {
      problems.push(`Duplicate code ${entry.code}: ${other} and ${entry.name}.`);
    }
  }
}

/**
 * Fewest class 1 items at home in every lake, by tier from Junk to Legendary (ADR 0022): a lake's
 * class 1 pools carry most of its Shore and its beginner table, so a pool of one item would give
 * the same find cast after cast.
 */
export const CLASS_ONE_POOL_MINIMUM: PerTier<number> = [3, 3, 3, 3, 2, 2];

/** Every lake holds enough class 1 items of its own in every tier (ADR 0022). */
function checkClassOnePools(problems: string[], inputs: ValidationInputs): void {
  for (const lake of inputs.lakes) {
    for (const tier of TIER_INDICES) {
      const atHome = inputs.items.filter(
        (item) => item.toolClass === 1 && item.tier === tier && item.homeLakes.includes(lake.id),
      );
      const minimum = CLASS_ONE_POOL_MINIMUM[tier];
      if (atHome.length < minimum) {
        problems.push(
          `${lake.name} holds ${atHome.length} ${TIERS[tier].name} class 1 items of its own; ` +
            `it needs at least ${minimum} (ADR 0022).`,
        );
      }
    }
  }
}

/** A lake gives weight only to classes it allows, so nothing unliftable can spawn (PRD 8.5). */
function checkClassWeights(problems: string[], inputs: ValidationInputs): void {
  for (const lake of inputs.lakes) {
    for (const zone of ZONES) {
      const classWeights = forLake(inputs.lakeZoneClassWeights, lake.id)[zone.id];
      for (const toolClass of TOOL_CLASSES) {
        const weight = forClass(classWeights, toolClass);
        if (weight > 0 && !lake.toolClasses.includes(toolClass)) {
          problems.push(
            `${lake.name} ${zone.name} gives weight ${weight} to class ${toolClass}, which is not allowed there.`,
          );
        }
      }
    }
  }
}

/** Every outcome word field fits its bits (CLAUDE.md section 8). */
function checkOutcomeWords(problems: string[], inputs: ValidationInputs): void {
  for (const entry of lakebedEntriesOf(inputs)) {
    try {
      packOutcomeWord({ code: entry.code, grams: entry.grams, value: entryWordValue(entry) });
    } catch (error) {
      problems.push(`${entry.name} (code ${entry.code}): ${messageOf(error)}`);
    }
  }
}

/**
 * `sellItems` adds the outcome words of the records it sells and reads the total weight from the
 * weight field (ADR 0019). The records of one hold weigh together at most the hold's capacity, so
 * every capacity must fit that field, or the weights would carry into the value.
 */
function checkCargoCapacities(problems: string[], inputs: ValidationInputs): void {
  const limit = 2 ** OUTCOME_WORD_LAYOUT.gramsBits;
  for (const [index, levels] of inputs.cargoCapacityGrams.entries()) {
    for (const grams of levels) {
      if (grams >= limit) {
        problems.push(
          `A cargo of vehicle class ${index + 1} holds ${grams} g, which does not fit the ` +
            `${OUTCOME_WORD_LAYOUT.gramsBits} bit weight field of a sale (ADR 0019).`,
        );
      }
    }
  }
}

/** Fuel is stored in whole units, so every trip must cost a whole number of them. */
function checkFuel(problems: string[], inputs: ValidationInputs): void {
  const places = [TOWN, ...inputs.lakes];
  for (const vehicle of inputs.vehicles) {
    if (vehicle.fuelPerKm === 0) continue;
    for (const [index, from] of places.entries()) {
      for (const to of places.slice(index + 1)) {
        const milliUnits = (from.distanceMeters + to.distanceMeters) * vehicle.fuelPerKm;
        if (milliUnits % 1_000 !== 0) {
          problems.push(
            `A trip between ${from.name} and ${to.name} in the ${vehicle.name} costs ` +
              `${milliUnits / 1_000} fuel units; fuel must be a whole number.`,
          );
        }
      }
    }
  }
}

/**
 * Builds every lake zone table and checks what only the finished table shows:
 * no lake can spawn an object that its allowed tools cannot lift at magnet
 * level 3, every zone has a treasure range, and the Shore of every lake holds a
 * class 1 item of every tier that the starting rope lifts (ADR 0017).
 */
function checkTables(problems: string[], inputs: ValidationInputs): void {
  const found = new Set<string>();
  const ropeLimit = lightLimitGrams(1, inputs.magnetCapacityGrams);
  for (const lake of inputs.lakes) {
    const strongestCapacity = Math.max(
      ...lake.toolClasses.map((toolClass) =>
        forLevel(forClass(inputs.magnetCapacityGrams, toolClass), 3),
      ),
    );
    const entryByCode = new Map(lakebedEntriesOf(inputs).map((entry) => [entry.code, entry]));

    for (const zone of ZONE_IDS) {
      const zoneName = ZONES[zone].name;
      let table;
      try {
        table = buildLakeZoneTable(inputs, lake.id, zone);
      } catch (error) {
        found.add(`${lake.name} ${zoneName}: ${messageOf(error)}`);
        continue;
      }

      if (table.tTreasure >= ROLL_SLOTS) {
        found.add(
          `${lake.name} ${zoneName} has no Epic or Legendary range, so treasure maps cannot work there.`,
        );
      }
      for (const { code } of table.entries) {
        const entry = entryByCode.get(code);
        if (entry !== undefined && entry.grams > strongestCapacity) {
          found.add(
            `${lake.name} can spawn ${entry.name} (${entry.grams} g), but the strongest tool allowed ` +
              `there lifts ${strongestCapacity} g at magnet level 3.`,
          );
        }
      }
      if (zone !== 0) continue;
      for (const tier of TIER_INDICES) {
        const liftable = table.entries.some(({ code }) => {
          const entry = entryByCode.get(code);
          return (
            entry?.kind === 'item' &&
            entry.toolClass === 1 &&
            entry.tier === tier &&
            entry.grams <= ropeLimit
          );
        });
        if (!liftable) {
          found.add(
            `${lake.name} Shore holds no ${TIERS[tier].name} class 1 item of at most ${ropeLimit} g, ` +
              'so the starting rope cannot lift one.',
          );
        }
      }
    }
    checkBeginnerTable(found, inputs, lake, entryByCode, ropeLimit);
  }
  problems.push(...found);
}

/**
 * The beginner table of a lake (ADR 0017) holds only objects the starting rope lifts: never Empty,
 * never a hazard, never anything heavier than the rope's level 1 capacity.
 */
function checkBeginnerTable(
  found: Set<string>,
  inputs: ValidationInputs,
  lake: Lake,
  entryByCode: ReadonlyMap<number, LakebedEntry>,
  ropeLimit: number,
): void {
  let table;
  try {
    table = buildBeginnerTable(inputs, lake.id);
  } catch (error) {
    found.add(`${lake.name} beginner table: ${messageOf(error)}`);
    return;
  }
  for (const { code, kind } of table.entries) {
    const entry = entryByCode.get(code);
    if (kind === 'empty' || kind === 'hazard' || entry === undefined) {
      found.add(
        `The beginner table of ${lake.name} holds ${kind === 'hazard' ? 'a hazard' : 'Empty'}.`,
      );
    } else if (entry.toolClass !== 1 || entry.grams > ropeLimit) {
      found.add(
        `The beginner table of ${lake.name} holds ${entry.name} (${entry.grams} g, class ${entry.toolClass}), ` +
          `which the starting rope cannot lift.`,
      );
    }
  }
}

/**
 * The cable reach (ADR 0016): every level is a whole positive number of cells, longer than the
 * level below, reaches past its own shore cell from every shore cell, and level 3 reaches every
 * cell of the grid from every shore cell. The contract compares squared reaches as `uint16`.
 */
function checkCableReach(problems: string[], inputs: ValidationInputs): void {
  const reach = inputs.cableReachCells;
  let previous = 0;
  for (const level of CABLE_LEVELS) {
    const cells = forLevel(reach, level);
    if (!Number.isInteger(cells) || cells < 1 || cells * cells > 0xffff) {
      problems.push(
        `Cable level ${level} reaches ${cells} cells: use a whole number from 1 to 255.`,
      );
      return;
    }
    if (cells <= previous) {
      problems.push(`Cable level ${level} reaches ${cells} cells, not more than the level below.`);
    }
    previous = cells;
    for (const anchor of SHORE_CELLS) {
      let reached = 0;
      for (let cell = 0; cell < CELL_COUNT; cell += 1) {
        if (withinCableReach(anchor, cell, level, reach)) reached += 1;
      }
      if (reached < 2) {
        problems.push(
          `Cable level ${level} reaches no cell but its own from shore cell ${anchor}.`,
        );
        break;
      }
    }
  }
  const top = CABLE_LEVELS[CABLE_LEVELS.length - 1] ?? 3;
  for (const anchor of SHORE_CELLS) {
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      if (!withinCableReach(anchor, cell, top, reach)) {
        problems.push(
          `Cable level ${top} must reach the whole lake, but misses cell ${cell} from shore cell ${anchor}.`,
        );
        return;
      }
    }
  }
}

/**
 * Checks the game data and returns one message per problem; an empty list
 * means the data is valid. Codegen refuses to write anything while a problem
 * exists, which fails the build.
 */
export function validateGameData(inputs: ValidationInputs = DEFAULT_VALIDATION_INPUTS): string[] {
  const problems: string[] = [];
  checkWeightRows(problems, inputs);
  checkCodes(problems, inputs);
  checkClassOnePools(problems, inputs);
  checkClassWeights(problems, inputs);
  checkOutcomeWords(problems, inputs);
  checkFuel(problems, inputs);
  checkCableReach(problems, inputs);
  checkCargoCapacities(problems, inputs);
  // The tables can only be judged once the data they are built from is sound.
  if (problems.length === 0) checkTables(problems, inputs);
  return problems;
}

export function assertGameDataValid(inputs: ValidationInputs = DEFAULT_VALIDATION_INPUTS): void {
  const problems = validateGameData(inputs);
  if (problems.length > 0) {
    throw new Error(`Game data is invalid:\n- ${problems.join('\n- ')}`);
  }
}
