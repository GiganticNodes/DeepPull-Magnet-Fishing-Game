import { describe, expect, it } from 'vitest';

import { REVEAL_HOLD_MAX_MS, revealPending } from './reveal-hold.ts';
import { castStage, type CastProgress } from './rig-stage.ts';

const START = 1_000;

function cast(overrides: Partial<CastProgress> = {}): CastProgress {
  return {
    startedAt: START,
    distance: 8,
    tool: 1,
    phase: 'pending',
    reached: { preparing: START, pending: START + 300 },
    view: undefined,
    ...overrides,
  };
}

describe('the HUD counters wait for the catch', () => {
  it('holds nothing without a cast', () => {
    expect(revealPending(undefined, START)).toBe(false);
  });

  it('holds from the throw while the line is out, even once the result is decrypted', () => {
    expect(revealPending(cast({ phase: 'preparing' }), START)).toBe(true);
    expect(revealPending(cast(), START + 3_000)).toBe(true);
    const done = cast({
      phase: 'done',
      reached: {
        preparing: START,
        pending: START + 300,
        confirmed: START + 900,
        done: START + 1_500,
      },
      view: { kind: 'empty' },
    });
    // The chain is done after 1.5 s, but the magnet is still on its way down and back.
    expect(castStage(done, START + 2_000).stage).not.toBe('surface');
    expect(revealPending(done, START + 2_000)).toBe(true);
  });

  it('lets go once the magnet surfaces', () => {
    const done = cast({
      phase: 'done',
      reached: {
        preparing: START,
        pending: START + 300,
        confirmed: START + 900,
        done: START + 1_500,
      },
      view: { kind: 'empty' },
    });
    let surfaced = START;
    while (castStage(done, surfaced).stage !== 'surface') surfaced += 50;
    expect(revealPending(done, surfaced - 50)).toBe(true);
    expect(revealPending(done, surfaced)).toBe(false);
  });

  it('lets go for a stuck magnet and a failed cast', () => {
    const stuck = cast({
      phase: 'done',
      reached: { preparing: START, done: START + 200 },
      view: { kind: 'stuck', strain: 'heavy', bound: { aboveGrams: 2_000, atMostGrams: 4_000 } },
    });
    let at = START;
    while (castStage(stuck, at).stage !== 'stuck') at += 50;
    expect(revealPending(stuck, at)).toBe(false);
    expect(revealPending(cast({ phase: 'failed' }), START + 500)).toBe(false);
  });

  it('never holds longer than the cap', () => {
    expect(revealPending(cast({ phase: 'decrypting' }), START + REVEAL_HOLD_MAX_MS + 1)).toBe(
      false,
    );
  });
});
