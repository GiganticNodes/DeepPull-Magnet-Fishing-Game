import type { ChainSource } from '../supabase/functions/index-events/chain.ts';
import type { GameEventRow, RawLog } from '../supabase/functions/index-events/events.ts';
import type { Cursor, IndexStore } from '../supabase/functions/index-events/store.ts';

/** A chain in memory. `refuseAbove` makes it answer like the Alchemy free tier. */
export class FakeChain implements ChainSource {
  readonly requests: { addresses: string[]; fromBlock: bigint; toBlock: bigint }[] = [];
  readonly timeRequests: bigint[] = [];
  failuresLeft = 0;
  headBlock: bigint;
  readonly logsOf: readonly RawLog[];
  readonly refuseAbove: bigint | undefined;

  constructor(headBlock: bigint, logsOf: readonly RawLog[], refuseAbove?: bigint) {
    this.headBlock = headBlock;
    this.logsOf = logsOf;
    this.refuseAbove = refuseAbove;
  }

  head(): Promise<bigint> {
    return Promise.resolve(this.headBlock);
  }

  logs(addresses: readonly string[], fromBlock: bigint, toBlock: bigint): Promise<RawLog[]> {
    this.requests.push({ addresses: [...addresses], fromBlock, toBlock });
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      return Promise.reject(
        new Error('HTTP request failed. URL: https://rpc.example/v2/SECRETKEY'),
      );
    }
    if (this.refuseAbove !== undefined && toBlock - fromBlock + 1n > this.refuseAbove) {
      return Promise.reject(
        new Error(
          `You can make eth_getLogs requests with up to a ${this.refuseAbove.toString(10)} block range.`,
        ),
      );
    }
    const wanted = new Set(addresses.map((address) => address.toLowerCase()));
    return Promise.resolve(
      this.logsOf.filter(
        (log) =>
          wanted.has(log.address.toLowerCase()) &&
          log.blockNumber >= fromBlock &&
          log.blockNumber <= toBlock,
      ),
    );
  }

  blockTime(blockNumber: bigint): Promise<bigint> {
    this.timeRequests.push(blockNumber);
    return Promise.resolve(1_797_000_000n + blockNumber * 12n);
  }
}

/** A store in memory that records the order of its writes. */
export class FakeStore implements IndexStore {
  readonly cursors = new Map<string, Cursor>();
  readonly rows = new Map<string, GameEventRow>();
  readonly log: string[] = [];

  readCursors(_chainId: number, games: readonly string[]): Promise<Map<string, Cursor>> {
    const found = new Map<string, Cursor>();
    for (const game of games) {
      const cursor = this.cursors.get(game);
      if (cursor !== undefined) found.set(game, cursor);
    }
    return Promise.resolve(found);
  }

  createCursors(
    _chainId: number,
    cursors: readonly { readonly game: string; readonly fromBlock: bigint }[],
  ): Promise<void> {
    for (const cursor of cursors) {
      if (this.cursors.has(cursor.game)) continue;
      this.cursors.set(cursor.game, {
        fromBlock: cursor.fromBlock,
        lastBlock: cursor.fromBlock - 1n,
      });
      this.log.push(`create ${cursor.game}`);
    }
    return Promise.resolve();
  }

  writeEvents(rows: readonly GameEventRow[]): Promise<void> {
    for (const row of rows) this.rows.set(`${row.game}:${row.block_number}:${row.log_index}`, row);
    this.log.push(`rows ${rows.length}`);
    return Promise.resolve();
  }

  advanceCursors(_chainId: number, games: readonly string[], lastBlock: bigint): Promise<void> {
    for (const game of games) {
      const cursor = this.cursors.get(game);
      if (cursor !== undefined && cursor.lastBlock < lastBlock) {
        this.cursors.set(game, { ...cursor, lastBlock });
      }
    }
    this.log.push(`cursor ${games.join(',')} ${lastBlock.toString(10)}`);
    return Promise.resolve();
  }
}
