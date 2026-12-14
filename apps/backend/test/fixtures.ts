import { encodeAbiParameters, encodeEventTopics, getAddress, type Hex } from 'viem';

import type { RawLog } from '../supabase/functions/index-events/events.ts';
import { GAME_EVENTS_ABI } from '../supabase/functions/index-events/generated/game.ts';

export const LIVE_GAME = '0x3bc724efab80c13befdf5a425ca20c4d54b42350';
export const SHOWCASE_GAME = '0x88c6ce93d70f00babbd23374e3572567cf7bb3b6';
/** A checksummed address: decoding hands it back checksummed, the row keeps it lowercase. */
export const PLAYER = getAddress('0xabcdef0123456789abcdef0123456789abcdef01');
export const SESSION = '0x1111111111111111111111111111111111111111';

type EventName = (typeof GAME_EVENTS_ABI)[number]['name'];

/** A transaction hash for a block and log, made up for the tests. */
export function txHash(block: bigint, logIndex: number): Hex {
  const body = `${block.toString(16)}${logIndex.toString(16).padStart(4, '0')}`;
  return `0x${body.padStart(64, '0')}`;
}

/** A log of the game ABI, encoded the way the chain returns it. */
export function encodeLog(
  eventName: EventName,
  args: Record<string, unknown>,
  position: { address?: string; blockNumber?: bigint; logIndex?: number; time?: bigint } = {},
): RawLog {
  const event = GAME_EVENTS_ABI.find((entry) => entry.name === eventName);
  if (event === undefined) throw new Error(`No event ${eventName}.`);
  const indexedArgs: Record<string, unknown> = {};
  const dataInputs: { name: string; type: string }[] = [];
  const dataValues: unknown[] = [];
  for (const input of event.inputs) {
    if (input.indexed) indexedArgs[input.name] = args[input.name];
    else {
      dataInputs.push({ name: input.name, type: input.type });
      dataValues.push(args[input.name]);
    }
  }
  const topics = encodeEventTopics({
    abi: [event],
    eventName: event.name,
    args: indexedArgs,
  });
  const blockNumber = position.blockNumber ?? 12_330_000n;
  const logIndex = position.logIndex ?? 0;
  return {
    address: position.address ?? LIVE_GAME,
    // Every indexed argument is given, so no topic is a null wildcard.
    topics: topics.filter((topic): topic is Hex => typeof topic === 'string'),
    data: dataInputs.length === 0 ? '0x' : encodeAbiParameters(dataInputs, dataValues),
    blockNumber,
    logIndex,
    transactionHash: txHash(blockNumber, logIndex),
    blockTimestamp: position.time,
  };
}
