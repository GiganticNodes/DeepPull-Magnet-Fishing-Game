import {
  BEGINNER_TABLE,
  CAST_RESULT,
  CODE_RANGES,
  CONTENT_VARIANTS,
  EMPTY_CODE,
  STRAIN_ALMOST_FACTOR,
  STRAIN_HEAVY_FACTOR,
  TIERS,
  TIER_INDICES,
  WEIGHT_DENOMINATOR,
  cellZone,
  containerTableByCode,
  decodeCastResult,
  isCastResultCode,
  lookupPlain,
  unpackOutcomeWord,
  type CastResult,
  type LakeId,
  type LakeZoneEntry,
  type TierIndex,
} from '@deeppull/game-data';

/**
 * The browser check of the Verification page (PRD 8.14): a revealed cast record is looked up in
 * the published tables and compared with what the contract stored. It mirrors
 * `RevealLogic._castConsistent` and `RevealLogic._contentPossible` rule for rule, so the browser
 * and `verifyRecord` reach the same verdict on the same record.
 */

/** The public facts of a cast record that the check reads. */
export interface CheckedRecord {
  readonly lakeId: LakeId;
  readonly cell: number;
  /** The magnet capacity of the cast, the public snapshot in the record. */
  readonly capacityGrams: number;
  readonly opened: boolean;
  /** The roll came from the lake's beginner table (ADR 0017), which the record states in public. */
  readonly beginnerLuck: boolean;
}

/** The values of a cast record that the season reveal made public. */
export interface RevealedValues {
  /** The 16 bit roll the cast used. */
  readonly roll: number;
  /** The stored result code: 0 to 6, plus 8 when the cast hooked the object in the cell. */
  readonly result: number;
  /** The outcome word: zero unless the cast caught an item or hit a hazard. */
  readonly outcome: bigint;
  /** The content code. Only an opened record reveals it. */
  readonly content?: number | undefined;
}

export interface RecordCheck {
  /** The entry of the published table the roll selects. */
  readonly entry: LakeZoneEntry;
  /** The results the table allows for this roll and this magnet, in words. */
  readonly expected: string;
  /** True when result, outcome, and content are what the table and the magnet allow. */
  readonly consistent: boolean;
}

const RESULT_NAMES: Readonly<Record<CastResult, string>> = {
  [CAST_RESULT.empty]: 'Empty',
  [CAST_RESULT.caught]: 'Caught',
  [CAST_RESULT.hazard]: 'Hazard',
  [CAST_RESULT.cargoFull]: 'Cargo full',
  [CAST_RESULT.stuckAlmost]: 'Stuck: almost',
  [CAST_RESULT.stuckHeavy]: 'Stuck: heavy',
  [CAST_RESULT.stuckImmovable]: 'Stuck: immovable',
};

/**
 * A result code in words, without the hooked flag (`magnetMet` names it). A code the contract
 * never writes is named as unknown.
 */
export function resultName(code: number): string {
  return isCastResultCode(code)
    ? RESULT_NAMES[decodeCastResult(code).result]
    : `Unknown result ${code}`;
}

/** What the magnet met, from the hooked flag of a result code (ADR 0015). */
export function magnetMet(code: number): string {
  if (!isCastResultCode(code)) return 'Unknown';
  return decodeCastResult(code).hooked ? 'The object lying in the cell' : 'A drifter';
}

/** One result the table allows, with the outcome word that has to go with it. */
interface Allowed {
  readonly result: CastResult;
  readonly outcome: bigint;
}

/**
 * The rules of PRD 8.4 on cleartext, as `_castConsistent` applies them. An item that fits the
 * magnet is Caught or, when the cargo had no room, Cargo full: the cargo weight of that moment
 * is not public, so both are allowed.
 */
function allowedResults(word: bigint, capacityGrams: number): readonly Allowed[] {
  const { code, grams } = unpackOutcomeWord(word);
  if (code === EMPTY_CODE) return [{ result: CAST_RESULT.empty, outcome: 0n }];

  if (grams > capacityGrams) {
    let strain: CastResult = CAST_RESULT.stuckImmovable;
    if (grams <= STRAIN_ALMOST_FACTOR * capacityGrams) strain = CAST_RESULT.stuckAlmost;
    else if (grams <= STRAIN_HEAVY_FACTOR * capacityGrams) strain = CAST_RESULT.stuckHeavy;
    return [{ result: strain, outcome: 0n }];
  }
  if (code >= CODE_RANGES.hazard.first) return [{ result: CAST_RESULT.hazard, outcome: word }];
  return [
    { result: CAST_RESULT.caught, outcome: word },
    { result: CAST_RESULT.cargoFull, outcome: 0n },
  ];
}

function isContainerCode(code: number): boolean {
  return code >= CODE_RANGES.container.first && code <= CODE_RANGES.container.last;
}

/** The share of the 256 tier rolls a container gives to a tier, as its thresholds encode it. */
function tierRolls(containerCode: number, tier: TierIndex): number {
  const { thresholds } = containerTableByCode(containerCode);
  const from = tier === 0 ? 0 : (thresholds[tier - 1] ?? 0);
  // The last threshold would always be the whole roll range and is not stored.
  const to = tier === thresholds.length ? WEIGHT_DENOMINATOR : thresholds[tier];
  return to - from;
}

/** True when `content` is a content code of a tier the container has rolls for. */
function contentPossible(containerCode: number, content: number): boolean {
  if (content < CODE_RANGES.content.first || content > CODE_RANGES.content.last) return false;
  const tier =
    TIER_INDICES[Math.floor((content - CODE_RANGES.content.first) / CONTENT_VARIANTS.length)];
  return tier !== undefined && tierRolls(containerCode, tier) > 0;
}

/** The tiers an opened container can hold, in words: `Junk to Epic`. */
function contentTiers(containerCode: number): string {
  const possible = TIER_INDICES.filter((tier) => tierRolls(containerCode, tier) > 0);
  const first = possible[0];
  const last = possible[possible.length - 1];
  if (first === undefined || last === undefined) return 'nothing';
  return first === last ? TIERS[first].name : `${TIERS[first].name} to ${TIERS[last].name}`;
}

/**
 * Checks a revealed cast record against the published tables, the way `verifyRecord` does on
 * chain: the roll selects the table entry of the lake zone of the cell (or of the beginner table
 * for a beginner cast), the capacity snapshot decides between a catch and a strain, and the
 * content of an opened record has to be one the caught container can hold.
 */
export function checkRecord(record: CheckedRecord, clear: RevealedValues): RecordCheck {
  const slot = record.beginnerLuck ? BEGINNER_TABLE : cellZone(record.cell);
  const entry = lookupPlain(record.lakeId, slot, clear.roll);
  const allowed = allowedResults(entry.word, record.capacityGrams);
  const results = allowed.map((option) => resultName(option.result)).join(' or ');
  // The hooked flag only says which of the two drawn rolls the cast used; the roll is that one.
  // A beginner cast draws no coin, so it never carries the flag.
  const decoded = isCastResultCode(clear.result) ? decodeCastResult(clear.result) : undefined;
  const result =
    decoded === undefined || (record.beginnerLuck && decoded.hooked) ? -1 : decoded.result;
  const castConsistent = allowed.some(
    (option) => option.result === result && option.outcome === clear.outcome,
  );
  if (!record.opened) return { entry, expected: results, consistent: castConsistent };

  // A content exists only for a caught container, and only of a tier that container holds.
  const code = unpackOutcomeWord(entry.word).code;
  const caughtContainer = result === CAST_RESULT.caught && isContainerCode(code);
  const content = clear.content;
  const contentConsistent =
    content !== undefined && (caughtContainer ? contentPossible(code, content) : content === 0);
  const expected = isContainerCode(code)
    ? `${results}; content from ${contentTiers(code)}`
    : `${results}; no content`;
  return { entry, expected, consistent: castConsistent && contentConsistent };
}
