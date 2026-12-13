/**
 * Reads event logs page by page within what the RPC endpoint accepts. Providers limit a log
 * query in different ways: Alchemy's free tier answers 10 blocks at most, Infura refuses a query
 * that returns more than 10,000 results, others cap the block range or the response size. The
 * pager starts with a small page, doubles it after every page the endpoint answered, and halves
 * it (or takes the size the endpoint names) when the endpoint refuses the range. Other errors
 * are tried again a bounded number of times with a growing pause, so a failing endpoint is never
 * hammered.
 */

export interface BlockRange {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
}

/** What one endpoint is first asked for. */
export interface SpanLimits {
  /** Blocks of the first page. Undefined: the whole range at once (a local node). */
  readonly initial: bigint | undefined;
  /** Blocks a page never exceeds. Undefined: no limit. */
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

export const DEFAULT_PAGE_RETRY: PageRetry = { attempts: 4, baseDelayMs: 1_000, maxDelayMs: 8_000 };

/** The pause before the next try after `failures` failures in a row. */
export function retryDelay(failures: number, retry: PageRetry): number {
  const delay = retry.baseDelayMs * 2 ** Math.max(0, failures - 1);
  return Math.min(delay, retry.maxDelayMs);
}

/**
 * The page size one endpoint accepts, learned while reading. One governor serves every read of
 * an endpoint, so what one list learned spares the others a refusal.
 */
export class SpanGovernor {
  /** The size of the next page. Undefined: the whole range. */
  #span: bigint | undefined;
  /** The largest page not known to be refused. Undefined: no limit known. */
  #cap: bigint | undefined;

  constructor(limits: SpanLimits) {
    this.#cap = limits.max;
    this.#span = limits.initial === undefined ? undefined : clampSpan(limits.initial, limits.max);
  }

  /** The size of the next page over `remaining` blocks. */
  next(remaining: bigint): bigint {
    if (this.#span === undefined || this.#span > remaining) return remaining;
    return this.#span;
  }

  /** The size the governor holds now (for tests and diagnostics). */
  get span(): bigint | undefined {
    return this.#span;
  }

  /** The largest size not known to be refused. */
  get cap(): bigint | undefined {
    return this.#cap;
  }

  /** The endpoint answered a page of `span` blocks: the next page may be twice as large. */
  accepted(span: bigint): void {
    if (this.#span === undefined || span < this.#span) return;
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
    // The smaller size becomes the limit too: growing back towards a refused size would cost
    // a refusal on every page.
    this.#cap = this.#cap !== undefined && this.#cap < smaller ? this.#cap : smaller;
    this.#span = smaller > this.#cap ? this.#cap : smaller;
  }
}

function clampSpan(span: bigint, cap: bigint | undefined): bigint {
  const atLeastOne = span < 1n ? 1n : span;
  return cap !== undefined && atLeastOne > cap ? cap : atLeastOne;
}

/** The fields of an error and its causes that may carry the provider's words. */
interface ErrorFields {
  readonly message?: unknown;
  readonly shortMessage?: unknown;
  readonly details?: unknown;
  readonly code?: unknown;
  readonly cause?: unknown;
}

const MAX_CAUSE_DEPTH = 8;

/** The text of an error and every cause below it, joined. Never shown and never logged. */
function errorText(error: unknown): string {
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
 * Words providers use when a log query asks for too much: too many blocks, too many results, or
 * a response too large. A rate limit or an outage does not match: they are tried again as they
 * are, while a range refusal is tried again at once with a smaller page.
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

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface PagedRead<T> {
  readonly range: BlockRange;
  readonly governor: SpanGovernor;
  /** Reads the logs of one page, oldest first. */
  readonly read: (page: BlockRange) => Promise<readonly T[]>;
  readonly retry?: PageRetry;
  /** Waits for a number of milliseconds. Tests pass one that does not wait. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Called after every page that was read, in order, before the next page starts. */
  readonly onPage?: (page: BlockRange, logs: readonly T[]) => void;
}

/**
 * Reads the logs of a block range page by page, oldest first. A range refusal shrinks the page
 * and tries again at once; it fails only when a single block is refused. Any other error is
 * tried again after a pause, at most `retry.attempts` times per page, and then thrown. Pages read
 * before a failure were already handed to `onPage`, so a caller can keep them.
 */
export async function readLogPages<T>(request: PagedRead<T>): Promise<T[]> {
  const { range, governor } = request;
  const retry = request.retry ?? DEFAULT_PAGE_RETRY;
  const sleep = request.sleep ?? wait;
  const logs: T[] = [];
  let start = range.fromBlock;
  let failures = 0;
  while (start <= range.toBlock) {
    const span = governor.next(range.toBlock - start + 1n);
    const page = { fromBlock: start, toBlock: start + span - 1n };
    try {
      const found = await request.read(page);
      governor.accepted(span);
      failures = 0;
      logs.push(...found);
      request.onPage?.(page, found);
      start = page.toBlock + 1n;
    } catch (error) {
      if (isRangeLimitError(error)) {
        // Nothing smaller than one block can be asked for.
        if (span <= 1n) throw error;
        governor.refused(span, suggestedSpan(error));
        continue;
      }
      failures += 1;
      if (failures >= retry.attempts) throw error;
      await sleep(retryDelay(failures, retry));
    }
  }
  return logs;
}
