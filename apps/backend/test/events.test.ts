import { describe, expect, it } from 'vitest';

import {
  EventRowError,
  argValue,
  decodeGameLog,
  eventRow,
} from '../supabase/functions/index-events/events.ts';
import { GAME_EVENTS_ABI } from '../supabase/functions/index-events/generated/game.ts';
import { LIVE_GAME, PLAYER, SESSION, encodeLog, txHash } from './fixtures.ts';

const CHAIN = 11155111;
/** 2026-12-14T00:00:00Z. */
const TIME = 1797206400n;

function rowOf(log: ReturnType<typeof encodeLog>) {
  const event = decodeGameLog(log);
  if (event === undefined) throw new Error('The log did not decode.');
  return eventRow(CHAIN, log, event, TIME);
}

describe('eventRow: the row format the client reader expects', () => {
  it('writes the position, the block time, and the lowercase player of an address event', () => {
    const log = encodeLog(
      'PlayerRegistered',
      { player: PLAYER, sessionKey: SESSION },
      { blockNumber: 12_345_678n, logIndex: 7 },
    );
    expect(rowOf(log)).toEqual({
      chain_id: CHAIN,
      game: LIVE_GAME,
      block_number: 12_345_678,
      log_index: 7,
      tx_hash: txHash(12_345_678n, 7),
      block_time: '2026-12-14T00:00:00.000Z',
      event_name: 'PlayerRegistered',
      player: PLAYER.toLowerCase(),
      // Indexed arguments are part of args too.
      args: { player: PLAYER.toLowerCase(), sessionKey: SESSION },
    });
  });

  it('writes uint8, uint16, uint64, and uint256 as decimal strings', () => {
    const traveled = rowOf(
      encodeLog('Traveled', {
        player: PLAYER,
        from: 0,
        to: 3,
        vehicleClass: 2,
        arrivalTime: 18_446_744_073_709_551_615n,
      }),
    );
    expect(traveled.args).toEqual({
      player: PLAYER.toLowerCase(),
      from: '0',
      to: '3',
      vehicleClass: '2',
      arrivalTime: '18446744073709551615',
    });

    const cast = rowOf(
      encodeLog('Cast', {
        player: PLAYER,
        lakeId: 1,
        cellIndex: 65_535,
        toolClass: 4,
        recordId: 2n ** 255n,
      }),
    );
    expect(cast.args).toEqual({
      player: PLAYER.toLowerCase(),
      lakeId: '1',
      cellIndex: '65535',
      toolClass: '4',
      recordId: (2n ** 255n).toString(10),
    });
  });

  it('writes uint32 as a decimal string and bool as a JSON boolean', () => {
    const row = rowOf(
      encodeLog('Exhibited', {
        player: PLAYER,
        recordId: 12n,
        code: 9,
        contentCode: 200,
        points: 4_294_967_295,
        firstDiscovery: true,
      }),
    );
    expect(row.args).toEqual({
      player: PLAYER.toLowerCase(),
      recordId: '12',
      code: '9',
      contentCode: '200',
      points: '4294967295',
      firstDiscovery: true,
    });
    const verified = rowOf(
      encodeLog('RecordVerified', { player: PLAYER, recordId: 3n, consistent: false }),
    );
    expect(verified.args.consistent).toBe(false);
  });

  it('writes uint256[] as a JSON array of decimal strings', () => {
    const row = rowOf(
      encodeLog('ItemsSold', { player: PLAYER, vehicleClass: 1, recordIds: [1n, 20n, 2n ** 64n] }),
    );
    expect(row.args).toEqual({
      player: PLAYER.toLowerCase(),
      vehicleClass: '1',
      recordIds: ['1', '20', '18446744073709551616'],
    });
    const empty = rowOf(encodeLog('ItemsSold', { player: PLAYER, vehicleClass: 0, recordIds: [] }));
    expect(empty.args.recordIds).toEqual([]);
  });

  it('leaves player null for events without an indexed player', () => {
    const zone = rowOf(encodeLog('LakeZoneInitialized', { lakeId: 2, zone: 1 }));
    expect(zone.player).toBeNull();
    expect(zone.args).toEqual({ lakeId: '2', zone: '1' });

    const owner = rowOf(
      encodeLog('OwnershipTransferred', { previousOwner: SESSION, newOwner: PLAYER }),
    );
    expect(owner.player).toBeNull();
    expect(owner.args).toEqual({ previousOwner: SESSION, newOwner: PLAYER.toLowerCase() });
  });

  it('writes an event without arguments with an empty args object', () => {
    const row = rowOf(encodeLog('ScoresRevealed', {}));
    expect(row.event_name).toBe('ScoresRevealed');
    expect(row.args).toEqual({});
    expect(row.player).toBeNull();
  });

  it('round trips a sample of every event of the ABI', () => {
    const sample = (type: string): unknown => {
      if (type.endsWith('[]')) return [sample(type.slice(0, -2))];
      if (type === 'address') return PLAYER;
      if (type === 'bool') return true;
      return type === 'uint256' || type === 'uint64' ? 5n : 5;
    };
    for (const event of GAME_EVENTS_ABI) {
      const args = Object.fromEntries(
        event.inputs.map((input) => [input.name, sample(input.type)]),
      );
      const row = rowOf(encodeLog(event.name, args));
      expect(row.event_name).toBe(event.name);
      expect(Object.keys(row.args).sort()).toEqual(event.inputs.map((input) => input.name).sort());
      for (const input of event.inputs) {
        const value = row.args[input.name];
        if (input.type === 'address') expect(value).toBe(PLAYER.toLowerCase());
        else if (input.type === 'bool') expect(value).toBe(true);
        else if (input.type.endsWith('[]')) expect(value).toEqual(['5']);
        else expect(value).toBe('5');
      }
    }
  });
});

describe('decodeGameLog', () => {
  it('skips a log that is not an event of the game', () => {
    const log = encodeLog('Paused', {});
    expect(decodeGameLog({ ...log, topics: [`0x${'ab'.repeat(32)}`] })).toBeUndefined();
    expect(decodeGameLog({ ...log, topics: [] })).toBeUndefined();
  });
});

describe('argValue', () => {
  it('refuses values that do not match their ABI type', () => {
    expect(() => argValue('address', 'nope', 'x')).toThrow(EventRowError);
    expect(() => argValue('bool', 1, 'x')).toThrow(EventRowError);
    expect(() => argValue('uint8', 1.5, 'x')).toThrow(EventRowError);
    expect(() => argValue('uint256[]', 1n, 'x')).toThrow(EventRowError);
    expect(() => argValue('tuple', {}, 'x')).toThrow(EventRowError);
  });

  it('writes bytes as lowercase hex', () => {
    expect(argValue('bytes32', '0xABCD', 'x')).toBe('0xabcd');
  });
});
