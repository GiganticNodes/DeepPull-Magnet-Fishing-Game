import {
  CONTAINERS,
  CONTAINER_CONTENTS,
  TREASURE_MAP_CODE,
  contentCode,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { ANTICIPATION_STAGES } from './reveal-timeline.ts';
import { playsBurst, revealCues, type RevealSoundContext } from './reveal-sounds.ts';

const TIN = 49;
const VAULT = 57;

function context(overrides: Partial<RevealSoundContext> = {}): RevealSoundContext {
  return {
    containerCode: TIN,
    contentCode: undefined,
    reduced: false,
    burstPlayed: false,
    ...overrides,
  };
}

const ids = (cues: readonly { id: string }[]) => cues.map((cue) => cue.id);

describe('container reveal sounds', () => {
  it('rattles on every hard shake and says nothing else before the content is known', () => {
    for (const container of CONTAINERS) {
      for (const stage of ANTICIPATION_STAGES) {
        const cues = revealCues(stage, context({ containerCode: container.code }));
        expect(ids(cues)).toEqual(stage === 'shake' ? ['container-rattle'] : []);
      }
      expect(revealCues('charge', context({ containerCode: container.code }))).toEqual([]);
    }
    // The rattle is the same whatever the box turns out to hold.
    const rattles = CONTAINER_CONTENTS.map((content) =>
      revealCues('shake', context({ contentCode: content.code })),
    );
    for (const cues of rattles) expect(cues).toEqual(rattles[0]);
  });

  it('opens with the lid or the safe door and the jingle of the tier at the burst', () => {
    const gold = contentCode(5, 2);
    expect(ids(revealCues('burst', context({ contentCode: gold })))).toEqual([
      'hinge-creak',
      'jingle-legendary',
    ]);
    expect(
      ids(revealCues('burst', context({ containerCode: VAULT, contentCode: contentCode(0, 0) }))),
    ).toEqual(['safe-door', 'jingle-junk']);
    expect(ids(revealCues('encore', context({ contentCode: gold, burstPlayed: true })))).toEqual([
      'badge-unlocked',
    ]);
    expect(ids(revealCues('card', context({ contentCode: gold, burstPlayed: true })))).toEqual([
      'sell',
    ]);
  });

  it('plays the burst once, even when a skip jumps past it', () => {
    const skipped = context({ contentCode: contentCode(2, 1) });
    expect(playsBurst('card', skipped)).toBe(true);
    expect(ids(revealCues('card', skipped))).toEqual(['hinge-creak', 'jingle-uncommon', 'sell']);
    expect(playsBurst('card', { ...skipped, burstPlayed: true })).toBe(false);
    expect(playsBurst('shake', skipped)).toBe(false);
    expect(playsBurst('burst', context())).toBe(false);
  });

  it('unfolds the map instead of counting coins for a Torn Treasure Map', () => {
    const map = context({ contentCode: TREASURE_MAP_CODE, burstPlayed: true });
    expect(ids(revealCues('rise', map))).toEqual(['map-unfold']);
    expect(ids(revealCues('card', map))).toEqual([]);
  });

  it('keeps the lid, jingle, and coins but drops the rattle with reduced motion', () => {
    expect(revealCues('shake', context({ reduced: true }))).toEqual([]);
    expect(
      ids(revealCues('card', context({ reduced: true, contentCode: contentCode(3, 0) }))),
    ).toEqual(['hinge-creak', 'jingle-rare', 'sell']);
  });
});
