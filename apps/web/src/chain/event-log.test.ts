import { describe, expect, it } from 'vitest';

import { eventsOf, matchesArgs, type GameLog } from './event-log.ts';

const ME = '0x00000000000000000000000000000000000000Aa';
const YOU = '0x00000000000000000000000000000000000000bb';

/** A decoded log of the scan, with only the fields the filter reads. */
function log(eventName: string, args: Record<string, unknown>, blockNumber: bigint) {
  return { eventName, args, blockNumber } as unknown as GameLog<'Cast'>;
}

describe('matchesArgs', () => {
  it('compares addresses without their letter case', () => {
    expect(matchesArgs({ args: { player: ME.toLowerCase() } }, { player: ME })).toBe(true);
    expect(matchesArgs({ args: { player: YOU } }, { player: ME })).toBe(false);
  });

  it('takes a list as any of its values, and an undefined argument as anything', () => {
    expect(matchesArgs({ args: { player: YOU } }, { player: [ME, YOU] })).toBe(true);
    expect(matchesArgs({ args: { player: YOU } }, { player: undefined })).toBe(true);
    expect(matchesArgs({ args: { player: YOU } }, undefined)).toBe(true);
  });

  it('compares numbers and bigints by value', () => {
    expect(matchesArgs({ args: { recordId: 7n } }, { recordId: 7n })).toBe(true);
    expect(matchesArgs({ args: { lakeId: 3 } }, { lakeId: 3 })).toBe(true);
    expect(matchesArgs({ args: { lakeId: 3 } }, { lakeId: 4 })).toBe(false);
  });
});

describe('eventsOf', () => {
  it('keeps the logs of one event, its arguments, and the blocks from `fromBlock` on', () => {
    const scan = [
      log('Cast', { player: ME }, 10n),
      log('Traveled', { player: ME }, 11n),
      log('Cast', { player: YOU }, 12n),
      log('Cast', { player: ME }, 13n),
    ];
    expect(eventsOf(scan, 'Cast', { player: ME }, 0n).map((entry) => entry.blockNumber)).toEqual([
      10n,
      13n,
    ]);
    expect(eventsOf(scan, 'Cast', undefined, 12n).map((entry) => entry.blockNumber)).toEqual([
      12n,
      13n,
    ]);
  });
});
