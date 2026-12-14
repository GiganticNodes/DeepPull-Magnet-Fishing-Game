import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  GENERATED_FILE,
  emitGameModule,
  eventEntries,
  indexedGames,
} from '../scripts/emit-game-module.ts';
import { formatGameModule } from '../scripts/format-game-module.ts';

const target = path.join(import.meta.dirname, '..', GENERATED_FILE);

describe('the generated game module of the Edge Function', () => {
  it('matches what codegen writes from @deeppull/fhe-client today', async () => {
    // A failure means a new season or a changed ABI: run `pnpm --filter @deeppull/backend codegen`.
    expect(await readFile(target, 'utf8')).toBe(await formatGameModule(target));
  });
});

describe('emitGameModule', () => {
  const deployments = [
    {
      season: 'showcase',
      network: 'sepolia',
      chainId: 11155111,
      game: '0xAB'.padEnd(42, 'C'),
      deployBlock: 5,
    },
    {
      season: 'dev',
      network: 'localhost',
      chainId: 31337,
      game: '0x'.padEnd(42, '1'),
      deployBlock: 1,
    },
    {
      season: 'live',
      network: 'sepolia',
      chainId: 11155111,
      game: '0x'.padEnd(42, 'd'),
      deployBlock: 9,
    },
  ];

  it('keeps the Sepolia seasons only, lowercase and sorted', () => {
    expect(indexedGames(deployments)).toEqual([
      { season: 'live', chainId: 11155111, game: '0x'.padEnd(42, 'd'), deployBlock: 9 },
      { season: 'showcase', chainId: 11155111, game: '0xab'.padEnd(42, 'c'), deployBlock: 5 },
    ]);
  });

  it('keeps the events of the ABI only, sorted by name', () => {
    const abi = [
      { type: 'function', name: 'cast' },
      { type: 'event', name: 'Traveled' },
      { type: 'event', name: 'Cast' },
    ];
    expect(eventEntries(abi).map((entry) => entry.name)).toEqual(['Cast', 'Traveled']);
  });

  it('refuses input it cannot index', () => {
    expect(() => emitGameModule([], deployments)).toThrow(/no events/);
    expect(() => emitGameModule([{ type: 'event', name: 'Cast' }], [])).toThrow(/No season/);
    expect(() =>
      indexedGames([{ season: 'x', network: 'sepolia', chainId: 1, game: '0x12', deployBlock: 1 }]),
    ).toThrow(/game address/);
  });
});
