/**
 * Page sizes for `eth_getLogs`, learned while reading. These are the rules of the client's log
 * pager (`apps/web/src/chain/log-pager.ts`), kept here as their own copy because the Edge
 * Function is deployed from its own folder and never imports client code. Providers limit a log
 * query in different ways: Alchemy's free tier answers 10 blocks at most, Infura refuses a query
 * that returns more than 10,000 results, others cap the block range or the response size. A page
 * starts small, doubles after every page the endpoint answered, and halves (or takes the size the
 * endpoint names) when the endpoint refuses the range. Other errors are tried again a bounded
 * number of times with a growing pause.
 */

/** What one endpoint is first asked for. */
export interface SpanLimits {
  /** Blocks of the first page. */
  readonly initial: bigint;
  /** Blocks a page never exceeds. Undefined: no limit known. */
  readonly max: bigint | undefined;
}

/** How long errors that are not a range refusal are tried again. */
export interface PageRetry {
  /** Tries of one page before the read fails, the first one included. */
  readonly attempts: number;
  /** Pause after the first failure, in milliseconds. Every later pause is twice as long. */
  readonly baseDelayMs: number;
  /** The longest pause, in milliseconds. */
  readonly maxDelayMs: number;
}

/** Ten blocks: what the Alchemy free tier answers, so the first page is never refused there. */
export const DEFAULT_INITIAL_SPAN = 10n;

export const DEFAULT_PAGE_RETRY: PageRetry = { attempts: 3, baseDelayMs: 500, maxDelayMs: 4_000 };

/** The pause before the next try after `failures` failures in a row. */
export function retryDelay(failures: number, retry: PageRetry): number {
  const delay = retry.baseDelayMs * 2 ** Math.max(0, failures - 1);
  return Math.min(delay, retry.maxDelayMs);
}

function clampSpan(span: bigint, cap: bigint | undefined): bigint {
  const atLeastOne = span < 1n ? 1n : span;
  return cap !== undefined && atLeastOne > cap ? cap : atLeastOne;
}

/** The page size one endpoint accepts. One governor serves every read of an endpoint. */
export class SpanGovernor {
  #span: bigint;
  #cap: bigint | undefined;

  constructor(limits: SpanLimits) {
    this.#cap = limits.max === undefined ? undefined : clampSpan(limits.max, undefined);
    this.#span = clampSpan(limits.initial, this.#cap);
  }

  /** The size of the next page over `remaining` blocks. */
  next(remaining: bigint): bigint {
    return this.#span > remaining ? remaining : this.#span;
  }

  get span(): bigint {
    return this.#span;
  }

  /** The largest size not known to be refused. */
  get cap(): bigint | undefined {
    return this.#cap;
  }

  /** The endpoint answered a page of `span` blocks: the next page may be twice as large. */
  accepted(span: bigint): void {
    if (span < this.#span) return;
    this.#span = clampSpan(this.#span * 2n, this.#cap);
  }

  /**
   * The endpoint refused a page of `span` blocks as too large.
   *
   * @param suggested The page size the endpoint named, when its error names one.
   */
  refused(span: bigint, suggested: bigint | undefined): void {
    const half = span / 2n;
    const smaller =
      suggested !== undefined && suggested >= 1n && suggested < span
        ? suggested
        : half >= 1n
          ? half
          : 1n;
    // The smaller size becomes the limit too: growing back towards a refused size would cost a
    // refusal on every page.
    this.#cap = this.#cap !== undefined && this.#cap < smaller ? this.#cap : smaller;
    this.#span = smaller > this.#cap ? this.#cap : smaller;
  }
}

interface ErrorFields {
  readonly message?: unknown;
  readonly shortMessage?: unknown;
  readonly details?: unknown;
  readonly cause?: unknown;
}

const MAX_CAUSE_DEPTH = 8;

/** The text of an error and every cause below it, joined. */
export function errorText(error: unknown): string {
  const parts: string[] = [];
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current === 'string') {
      parts.push(current);
      break;
    }
    if (typeof current !== 'object' || current === null) break;
    const fields = current as ErrorFields;
    for (const field of [fields.message, fields.shortMessage, fields.details]) {
      if (typeof field === 'string') parts.push(field);
    }
    current = fields.cause;
  }
  return parts.join('\n');
}

/**
 * Words providers use when a log query asks for too much. A rate limit or an outage does not
 * match: they are tried again as they are, while a range refusal is tried again at once with a
 * smaller page.
 */
const RANGE_PATTERNS: readonly RegExp[] = [
  /block range/i,
  /blocks? range/i,
  /range (?:is )?too (?:large|wide|big|long)/i,
  /(?:max|maximum|allowed) (?:block )?range/i,
  /exceed(?:s|ed)? (?:the )?(?:max(?:imum)? )?(?:block )?range/i,
  /limited to (?:a )?\d+ blocks?/i,
  /more than \d+ (?:results|logs)/i,
  /query returned more than/i,
  /too many (?:results|logs|blocks)/i,
  /(?:log )?response size (?:exceeded|is larger|too (?:large|big))/i,
  /query timeout exceeded/i,
];

/** True when the endpoint refused a log query for its range or the size of its answer. */
export function isRangeLimitError(error: unknown): boolean {
  const text = errorText(error);
  return text !== '' && RANGE_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * The page size an endpoint names in its refusal, when it names one: Alchemy suggests a block
 * range (`this block range should work: [0xbc244f, 0xbc2458]`) and states its limit (`up to a
 * 10 block range`); other providers state a number of blocks.
 */
export function suggestedSpan(error: unknown): bigint | undefined {
  const text = errorText(error);
  const sizes: bigint[] = [];
  const suggestion = /\[\s*(0x[0-9a-f]+|\d+)\s*,\s*(0x[0-9a-f]+|\d+)\s*\]/i.exec(text);
  if (suggestion?.[1] !== undefined && suggestion[2] !== undefined) {
    const from = BigInt(suggestion[1]);
    const to = BigInt(suggestion[2]);
    if (to >= from) sizes.push(to - from + 1n);
  }
  const stated = [
    /up to an? (\d+) block range/i,
    /limited to (?:a )?(\d+) blocks?/i,
    /(?:max|maximum|allowed) (?:block )?range(?: is| of)?:? (\d+)/i,
    /(\d+) block range/i,
  ];
  for (const pattern of stated) {
    const match = pattern.exec(text);
    if (match?.[1] !== undefined) sizes.push(BigInt(match[1]));
  }
  const positive = sizes.filter((size) => size >= 1n);
  if (positive.length === 0) return undefined;
  return positive.reduce((smallest, size) => (size < smallest ? size : smallest));
}
