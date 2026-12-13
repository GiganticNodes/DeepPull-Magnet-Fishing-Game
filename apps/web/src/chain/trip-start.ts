import { isLocationId, type LocationId } from '@deeppull/game-data';

import { LONGEST_TRIP_SECONDS, type TripStart } from '../systems/world-sync.ts';
import type { BlockRange } from './log-pager.ts';

/**
 * Where a trip began, from the player's public events. The profile names the destination and
 * the arrival only, so after a reload mid trip the world asks the events:
 *
 * - a drive emits `Traveled(from, to, arrivalTime)`, which matches the trip exactly;
 * - a tow emits `Towed` and no `Traveled`, so the lake of the tow is the destination of the
 *   last `Traveled` before it.
 *
 * Both events of a trip that is still under way lie in the last few minutes of blocks, so
 * that window is read first. Only a tow looks further back, chunk by chunk, for the trip that
 * brought the vehicle to the lake.
 */

/** A position in the chain: a block and the index of a log in it. */
interface LogPosition {
  readonly blockNumber: bigint;
  readonly logIndex: number;
}

export interface TravelLog extends LogPosition {
  readonly from: number;
  readonly to: number;
  readonly arrivalTime: bigint;
}

export type TowLog = LogPosition;

/** Reads the player's events in a block range, oldest first. */
export interface TripEventReader {
  readonly traveled: (range: BlockRange) => Promise<readonly TravelLog[]>;
  readonly towed: (range: BlockRange) => Promise<readonly TowLog[]>;
}

/** The trip a start is wanted for, as the profile shows it. */
export interface TripTarget {
  readonly to: LocationId;
  readonly arrivalTime: number;
}

/** Blocks to read so that the start of any trip still under way is covered. */
export function recentTripBlocks(minBlockSeconds: number): bigint {
  // Two blocks of margin for the block that holds the trip and the one being read.
  return BigInt(Math.ceil(LONGEST_TRIP_SECONDS / minBlockSeconds) + 2);
}

/**
 * The ranges to read, newest first: the recent window, then older chunks back to the
 * deployment block.
 *
 * @param chunk Blocks per older range. Undefined: everything older in one range.
 */
export function searchRanges(
  latest: bigint,
  deployBlock: bigint,
  recentBlocks: bigint,
  chunk: bigint | undefined,
): BlockRange[] {
  if (latest < deployBlock) return [];
  const recentStart =
    latest - recentBlocks + 1n > deployBlock ? latest - recentBlocks + 1n : deployBlock;
  const ranges: BlockRange[] = [{ fromBlock: recentStart, toBlock: latest }];
  let end = recentStart - 1n;
  while (end >= deployBlock) {
    const start =
      chunk === undefined || end - chunk + 1n < deployBlock ? deployBlock : end - chunk + 1n;
    ranges.push({ fromBlock: start, toBlock: end });
    end = start - 1n;
  }
  return ranges;
}

function before(a: LogPosition, b: LogPosition): boolean {
  return (
    a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.logIndex < b.logIndex)
  );
}

/**
 * Where the trip began, or undefined when the events do not show it (yet).
 *
 * @param ranges From `searchRanges`: the recent window first.
 */
export async function findTripStart(
  reader: TripEventReader,
  target: TripTarget,
  ranges: readonly BlockRange[],
): Promise<TripStart | undefined> {
  const [recent, ...older] = ranges;
  if (recent === undefined) return undefined;
  const traveled = await reader.traveled(recent);
  const drive = traveled.findLast(
    (log) => log.to === target.to && Number(log.arrivalTime) === target.arrivalTime,
  );
  if (drive !== undefined) {
    return isLocationId(drive.from) && drive.from !== target.to
      ? { ...target, from: drive.from, tow: false }
      : undefined;
  }
  if (target.to !== 0) return undefined;

  const tow = (await reader.towed(recent)).at(-1);
  // The tow must be the player's last move: a trip after it would be the one under way.
  if (tow === undefined || traveled.some((log) => before(tow, log))) return undefined;
  let arrival = traveled.findLast((log) => before(log, tow));
  for (const range of older) {
    if (arrival !== undefined) break;
    arrival = (await reader.traveled(range)).at(-1);
  }
  if (arrival === undefined || !isLocationId(arrival.to) || arrival.to === 0) return undefined;
  return { ...target, from: arrival.to, tow: true };
}
