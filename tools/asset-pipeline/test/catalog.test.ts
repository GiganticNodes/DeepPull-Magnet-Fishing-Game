import { describe, expect, it } from 'vitest';

import { parseGenerationManifest } from '../src/catalog.ts';

function manifest(file: string) {
  return { items: [{ id: 'A-043', title: 'A-043 Player character', file }] };
}

describe('parseGenerationManifest reference folders', () => {
  it.each([
    'assets-src/reference/player-and-characters/player-character.png',
    'assets-src/reference/player-and-characters/player-character/player-character.png',
  ])('preserves the production category and slug for %s', (file) => {
    expect(parseGenerationManifest(manifest(file))).toEqual([
      {
        id: 'A-043',
        title: 'Player character',
        category: 'player-and-characters',
        slug: 'player-character',
      },
    ]);
  });

  it.each([
    'assets-src/reference/player-and-characters/player-character/merchant.png',
    'assets-src/reference/player-and-characters/player-character/player-character-front-4k.png',
  ])('rejects a nested sheet whose filename differs from its folder: %s', (file) => {
    expect(() => parseGenerationManifest(manifest(file))).toThrow(/no sheet path/);
  });

  it('rejects duplicate production folders across flat and nested paths', () => {
    expect(() =>
      parseGenerationManifest({
        items: [
          ...manifest('assets-src/reference/player-and-characters/player-character.png').items,
          {
            id: 'A-044',
            title: 'A-044 Another player',
            file: 'assets-src/reference/player-and-characters/player-character/player-character.png',
          },
        ],
      }),
    ).toThrow(/Two assets share the folder player-and-characters\/player-character/);
  });
});
