/** The three fields of an outcome word. */
export interface OutcomeFields {
  /** Catalog code, 0 for Empty. */
  readonly code: number;
  readonly grams: number;
  /** Sale price of an item, 0 for a container, penalty of a hazard. */
  readonly value: number;
}

/**
 * Bit layout of the packed outcome word (PRD 12.2 and 12.4): the code in bits
 * 0 to 7, the weight in grams in bits 8 to 31, the value in bits 32 to 55.
 * The contract stores it as one `euint64` and unpacks it with scalar shifts.
 */
export const OUTCOME_WORD_LAYOUT = {
  codeBits: 8,
  gramsBits: 24,
  valueBits: 24,
  gramsShift: 8,
  valueShift: 32,
  totalBits: 56,
} as const;

function fieldToBigInt(name: string, value: number, bits: number): bigint {
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** bits) {
    throw new RangeError(
      `Outcome word field ${name} = ${value} does not fit ${bits} unsigned bits.`,
    );
  }
  return BigInt(value);
}

export function packOutcomeWord(fields: OutcomeFields): bigint {
  const { codeBits, gramsBits, valueBits, gramsShift, valueShift } = OUTCOME_WORD_LAYOUT;
  return (
    (fieldToBigInt('value', fields.value, valueBits) << BigInt(valueShift)) |
    (fieldToBigInt('grams', fields.grams, gramsBits) << BigInt(gramsShift)) |
    fieldToBigInt('code', fields.code, codeBits)
  );
}

export function unpackOutcomeWord(word: bigint): OutcomeFields {
  const { codeBits, gramsBits, valueBits, gramsShift, valueShift, totalBits } = OUTCOME_WORD_LAYOUT;
  if (word < 0n || word >= 1n << BigInt(totalBits)) {
    throw new RangeError(`Outcome word ${word} does not fit ${totalBits} unsigned bits.`);
  }
  const mask = (bits: number): bigint => (1n << BigInt(bits)) - 1n;
  return {
    code: Number(word & mask(codeBits)),
    grams: Number((word >> BigInt(gramsShift)) & mask(gramsBits)),
    value: Number((word >> BigInt(valueShift)) & mask(valueBits)),
  };
}
