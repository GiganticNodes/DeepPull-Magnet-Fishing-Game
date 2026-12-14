import { decodeEventLog, type Hex } from 'viem';

import { GAME_EVENTS_ABI } from './generated/game.ts';

/**
 * Turns game logs into `game_events` rows (docs/adr/0024-hybrid-supabase.md). The row format is
 * the contract with the client reader (`apps/web/src/chain/indexed-events.ts`):
 *
 * - `event_name` exactly as in the ABI;
 * - `args` a JSON object keyed by the ABI argument names, every argument (indexed ones too);
 * - integers of any width as decimal strings, booleans as JSON booleans, arrays as JSON arrays,
 *   addresses as lowercase `0x` hex, bytes as lowercase hex;
 * - `player` the lowercase indexed `player` argument, or null;
 * - `block_time` the block timestamp as an ISO 8601 UTC time.
 *
 * Only public event data passes through here: the game's events never carry a confidential value.
 */

/** A log as the RPC returns it, before decoding. */
export interface RawLog {
  readonly address: string;
  readonly topics: readonly Hex[];
  readonly data: Hex;
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly transactionHash: Hex;
  /** Some endpoints send the block timestamp with every log (seconds). */
  readonly blockTimestamp?: bigint | undefined;
}

/** A JSON value of an event argument. */
export type ArgValue = string | boolean | readonly ArgValue[];

/** One row of `public.game_events`, in the JSON shape PostgREST takes. */
export interface GameEventRow {
  readonly chain_id: number;
  readonly game: string;
  readonly block_number: number;
  readonly log_index: number;
  readonly tx_hash: string;
  readonly block_time: string;
  readonly event_name: string;
  readonly player: string | null;
  readonly args: Readonly<Record<string, ArgValue>>;
}

interface EventInput {
  readonly name: string;
  readonly type: string;
  readonly indexed: boolean;
}

const EVENT_INPUTS: ReadonlyMap<string, readonly EventInput[]> = new Map(
  GAME_EVENTS_ABI.map((event) => [
    event.name,
    event.inputs.map((input) => ({ name: input.name, type: input.type, indexed: input.indexed })),
  ]),
);

/** A log of the game that cannot be turned into a row. */
export class EventRowError extends Error {
  override readonly name = 'EventRowError';
}

/** One decoded argument as the JSON value the index stores, by its ABI type. */
export function argValue(type: string, value: unknown, what: string): ArgValue {
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) throw new EventRowError(`${what} is not a list.`);
    const inner = type.slice(0, -2);
    return value.map((entry: unknown, index) => argValue(inner, entry, `${what}[${index}]`));
  }
  if (type === 'address') {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
      throw new EventRowError(`${what} is not an address.`);
    }
    return value.toLowerCase();
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw new EventRowError(`${what} is not a boolean.`);
    return value;
  }
  if (/^u?int\d*$/.test(type)) {
    if (typeof value === 'bigint') return value.toString(10);
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value.toString(10);
    throw new EventRowError(`${what} is not an integer.`);
  }
  if (/^bytes\d*$/.test(type)) {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]*$/.test(value)) {
      throw new EventRowError(`${what} is not hex.`);
    }
    return value.toLowerCase();
  }
  if (type === 'string') {
    if (typeof value !== 'string') throw new EventRowError(`${what} is not a string.`);
    return value;
  }
  throw new EventRowError(`${what} has the unsupported type ${type}.`);
}

/** A decoded event: its name and its arguments as viem decodes them. */
export interface DecodedEvent {
  readonly eventName: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** Decodes a log against the game ABI. Undefined: the log is not an event of the game. */
export function decodeGameLog(log: RawLog): DecodedEvent | undefined {
  const [signature, ...rest] = log.topics;
  if (signature === undefined) return undefined;
  let decoded: { eventName: string; args: unknown };
  try {
    decoded = decodeEventLog({
      abi: GAME_EVENTS_ABI,
      data: log.data,
      topics: [signature, ...rest],
      strict: true,
    });
  } catch {
    return undefined;
  }
  const args = decoded.args;
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    // An event without arguments decodes to no args object.
    return { eventName: decoded.eventName, args: {} };
  }
  return { eventName: decoded.eventName, args: args as Record<string, unknown> };
}

/** The row of one decoded event. */
export function eventRow(
  chainId: number,
  log: RawLog,
  event: DecodedEvent,
  blockTimeSeconds: bigint,
): GameEventRow {
  const inputs = EVENT_INPUTS.get(event.eventName);
  if (inputs === undefined) {
    throw new EventRowError(`${event.eventName} is not an event of the game.`);
  }
  const args: Record<string, ArgValue> = {};
  let player: string | null = null;
  for (const input of inputs) {
    if (!(input.name in event.args)) {
      throw new EventRowError(`${event.eventName} has no ${input.name}.`);
    }
    const value = argValue(input.type, event.args[input.name], `${event.eventName}.${input.name}`);
    args[input.name] = value;
    if (input.name === 'player' && input.indexed && input.type === 'address') {
      player = value as string;
    }
  }
  const blockNumber = Number(log.blockNumber);
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
    throw new EventRowError('The block number is out of range.');
  }
  if (!Number.isSafeInteger(log.logIndex) || log.logIndex < 0) {
    throw new EventRowError('The log index is out of range.');
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) {
    throw new EventRowError('The transaction hash is malformed.');
  }
  return {
    chain_id: chainId,
    game: log.address.toLowerCase(),
    block_number: blockNumber,
    log_index: log.logIndex,
    tx_hash: log.transactionHash.toLowerCase(),
    block_time: new Date(Number(blockTimeSeconds) * 1_000).toISOString(),
    event_name: event.eventName,
    player,
    args,
  };
}
