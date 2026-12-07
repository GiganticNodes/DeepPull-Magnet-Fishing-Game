import {
  lakebedEntryByCode,
  type Container,
  type DirectItem,
  type Hazard,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { MIN_THROW_METERS } from './aim.ts';
import { LIFT_AT_SECONDS } from './rope-hold.ts';

import type { CastView } from '../fishing-flow.ts';
import {
  BLAST_SECONDS,
  GIVE_UP_SECONDS,
  PULL_SECONDS,
  SHOW_SECONDS,
  SINK_SECONDS,
  SLACK_SECONDS,
  SURFACE_SECONDS,
  TIGHTEN_SECONDS,
  castStage,
  fishingClip,
  flightSeconds,
  gladResult,
  lineTaut,
  releaseSeconds,
  magnetAway,
  magnetUnderwater,
  stuckSeconds,
  type CastProgress,
} from './rig-stage.ts';

const MS = 1_000;
const DISTANCE = 10;
const FLIGHT = flightSeconds(DISTANCE);
const RELEASE = releaseSeconds(DISTANCE);
/** When the sink starts and the earliest the chain lets the line tighten. */
const SINK_AT = (RELEASE + FLIGHT) * MS;
const TIGHTEN_AT = SINK_AT + SINK_SECONDS * MS;
const PULL_AT = TIGHTEN_AT + TIGHTEN_SECONDS * MS;
const OUTCOME_AT = PULL_AT + PULL_SECONDS * MS;

const item = lakebedEntryByCode(1) as DirectItem;
const hazard = lakebedEntryByCode(58) as Hazard;
const CAUGHT: CastView = { kind: 'caught', entry: item, grams: item.grams, value: 3 };
const STUCK: CastView = {
  kind: 'stuck',
  strain: 'heavy',
  bound: { aboveGrams: 1_000, atMostGrams: 5_000 },
};
const BLAST: CastView = { kind: 'hazard', entry: hazard, coins: 10, defused: false };
const DEFUSED: CastView = { kind: 'hazard', entry: hazard, coins: 10, defused: true };

function progress(overrides: Partial<CastProgress> = {}): CastProgress {
  return {
    startedAt: 0,
    distance: DISTANCE,
    tool: 1,
    phase: 'preparing',
    reached: { preparing: 0 },
    view: undefined,
    ...overrides,
  };
}

/** A cast whose chain was fast: every phase reached right after the throw. */
function fastChain(view: CastView | undefined): CastProgress {
  return progress({
    phase: 'done',
    reached: { preparing: 0, pending: 10, confirmed: 20, decrypting: 30, done: 40 },
    view,
  });
}

describe('the stages of a cast follow the transaction', () => {
  it('throws while preparing and flies and sinks while pending', () => {
    expect(castStage(progress(), 100).stage).toBe('throw');
    const pending = progress({ phase: 'pending', reached: { preparing: 0, pending: 200 } });
    expect(castStage(pending, RELEASE * MS + 10).stage).toBe('flight');
    expect(castStage(pending, SINK_AT + 10).stage).toBe('sink');
    // Without a confirmation the magnet stays down, however long the chain takes.
    expect(castStage(pending, SINK_AT + 60 * MS).stage).toBe('sink');
  });

  it('tightens once confirmed and pulls while decrypting, never before its least time', () => {
    const confirmed = progress({ phase: 'confirmed', reached: { preparing: 0, confirmed: 50 } });
    expect(castStage(confirmed, SINK_AT + 10).stage).toBe('sink');
    expect(castStage(confirmed, TIGHTEN_AT + 10).stage).toBe('tighten');
    expect(castStage(confirmed, PULL_AT + 10 * MS).stage).toBe('tighten');
    const decrypting = progress({
      phase: 'decrypting',
      reached: { preparing: 0, confirmed: 50, decrypting: 60 },
    });
    expect(castStage(decrypting, PULL_AT + 10).stage).toBe('pull');
    expect(castStage(decrypting, OUTCOME_AT + 60 * MS).stage).toBe('pull');
  });

  it('shows nothing of the result before the decrypted view arrives', () => {
    const done = progress({
      phase: 'done',
      reached: { preparing: 0, confirmed: 10, decrypting: 20, done: 30 },
      view: undefined,
    });
    expect(castStage(done, OUTCOME_AT + 5 * MS).stage).toBe('pull');
    for (const view of [CAUGHT, STUCK, BLAST]) {
      const early = castStage(fastChain(view), PULL_AT + 10).stage;
      expect(early).toBe('pull');
    }
  });

  it('brings a catch up, shows it, and rests', () => {
    const cast = fastChain(CAUGHT);
    expect(castStage(cast, OUTCOME_AT + 10).stage).toBe('surface');
    const show = OUTCOME_AT + SURFACE_SECONDS * MS;
    expect(castStage(cast, show + 10).stage).toBe('show');
    expect(castStage(cast, show + SHOW_SECONDS * MS + 10).stage).toBe('rest');
  });

  it('holds a stuck line, then gives up', () => {
    const cast = fastChain(STUCK);
    expect(castStage(cast, OUTCOME_AT + 10).stage).toBe('stuck');
    const giveUp = OUTCOME_AT + stuckSeconds(STUCK) * MS;
    expect(castStage(cast, giveUp + 10).stage).toBe('giveUp');
    expect(castStage(cast, giveUp + GIVE_UP_SECONDS * MS + 10).stage).toBe('rest');
    expect(stuckSeconds({ ...STUCK, strain: 'immovable' })).toBeGreaterThan(stuckSeconds(STUCK));
  });

  it('flashes a hazard that went off, and brings a defused one up', () => {
    expect(castStage(fastChain(BLAST), OUTCOME_AT + 10).stage).toBe('blast');
    expect(castStage(fastChain(BLAST), OUTCOME_AT + BLAST_SECONDS * MS + 10).stage).toBe('show');
    expect(castStage(fastChain(DEFUSED), OUTCOME_AT + 10).stage).toBe('surface');
  });

  it('reels an empty line in after a failure', () => {
    const failed = progress({ phase: 'failed', reached: { preparing: 0, failed: 100 } });
    expect(castStage(failed, 100).stage).toBe('throw');
    expect(castStage(failed, SINK_AT + 10).stage).toBe('slack');
    expect(castStage(failed, SINK_AT + SLACK_SECONDS * MS + 10).stage).toBe('rest');
    // A failure while the magnet sinks lets it finish sinking first.
    const late = progress({ phase: 'failed', reached: { preparing: 0, failed: SINK_AT + 500 } });
    expect(castStage(late, SINK_AT + 100).stage).toBe('sink');
  });

  it('flies longer for a longer throw', () => {
    expect(flightSeconds(20)).toBeGreaterThan(flightSeconds(5));
    expect(flightSeconds(Number.NaN)).toBe(flightSeconds(0));
  });
});

describe('what the magnet and the line do in each stage', () => {
  it('is away from the hand from the flight to the end, and under water while worked', () => {
    expect(magnetAway('ready')).toBe(false);
    expect(magnetAway('throw')).toBe(false);
    expect(magnetAway('flight')).toBe(true);
    expect(magnetUnderwater('sink')).toBe(true);
    expect(magnetUnderwater('flight')).toBe(false);
    expect(lineTaut('pull')).toBe(true);
    expect(lineTaut('sink')).toBe(false);
  });

  it('is glad for a catch and a defused hazard only', () => {
    expect(gladResult(CAUGHT)).toBe(true);
    expect(gladResult(DEFUSED)).toBe(true);
    expect(gladResult(BLAST)).toBe(false);
    expect(gladResult(STUCK)).toBe(false);
    expect(gladResult(undefined)).toBe(false);
  });
});

describe('the angler clip of each stage', () => {
  it('works the hand line by hand', () => {
    expect(fishingClip('ready', 1, undefined)).toBe('fish_ready');
    // The throw is the swing laid over the ready stance (`throw-pose.ts`), not the overhand clip.
    expect(fishingClip('throw', 1, undefined)).toBe('fish_ready');
    expect(fishingClip('throw', 2, undefined)).toBe('fish_ready');
    expect(fishingClip('flight', 1, undefined)).toBe('fish_payout');
    expect(fishingClip('sink', 1, undefined)).toBe('fish_payout');
    expect(fishingClip('tighten', 1, undefined)).toBe('reel');
    expect(fishingClip('pull', 1, undefined)).toBe('reel');
    expect(fishingClip('surface', 1, CAUGHT)).toBe('fish_lift');
    expect(fishingClip('show', 1, CAUGHT)).toBe('fish_lift');
    expect(fishingClip('show', 1, BLAST)).toBe('disappointed');
    expect(fishingClip('stuck', 1, STUCK)).toBe('strain_heavy');
    expect(fishingClip('stuck', 1, { ...STUCK, strain: 'almost' })).toBe('strain_almost');
    expect(fishingClip('giveUp', 1, STUCK)).toBe('disappointed');
    expect(fishingClip('slack', 1, undefined)).toBe('reel');
  });

  it('pulls hand over hand while the magnet comes up the bank, then lifts it to the hand', () => {
    expect(fishingClip('surface', 1, CAUGHT, 0)).toBe('reel');
    expect(fishingClip('surface', 1, CAUGHT, LIFT_AT_SECONDS - 0.01)).toBe('reel');
    expect(fishingClip('surface', 1, CAUGHT, LIFT_AT_SECONDS)).toBe('fish_lift');
    expect(fishingClip('surface', 2, CAUGHT, 0.5)).toBe('winch');
    expect(fishingClip('surface', 4, CAUGHT, 0.5)).toBe('crane');
    expect(LIFT_AT_SECONDS).toBeLessThan(SURFACE_SECONDS);
  });

  it('cranks the winch magnets and works the crane levers', () => {
    expect(fishingClip('pull', 2, undefined)).toBe('winch');
    expect(fishingClip('stuck', 3, STUCK)).toBe('winch');
    expect(fishingClip('throw', 4, undefined)).toBe('crane');
    expect(fishingClip('sink', 4, undefined)).toBe('crane');
    expect(fishingClip('surface', 4, CAUGHT)).toBe('crane');
    expect(fishingClip('pull', 4, undefined)).toBe('crane');
  });
});

describe('a find is held up, never cheered (bug 164)', () => {
  const box = lakebedEntryByCode(49) as Container;
  const BOX: CastView = { kind: 'caught', entry: box, grams: box.grams, value: 0 };
  const EMPTY: CastView = { kind: 'empty' };

  it('keeps the lifted pose through the show of a catch, a container, and a defused hazard', () => {
    for (const tool of [1, 2, 3, 4] as const) {
      for (const view of [CAUGHT, BOX, DEFUSED]) {
        for (const seconds of [0, SHOW_SECONDS / 2, SHOW_SECONDS - 0.01]) {
          expect(fishingClip('show', tool, view, seconds)).toBe('fish_lift');
        }
      }
    }
    // The lift that began at the surface goes on into the show: the same clip, never restarted.
    expect(fishingClip('surface', 1, CAUGHT, SURFACE_SECONDS - 0.01)).toBe(
      fishingClip('show', 1, CAUGHT, 0),
    );
    // And the ready stance once it rests.
    expect(fishingClip('rest', 1, CAUGHT)).toBe('fish_ready');
  });

  it('stays disappointed by an empty magnet, a full hold, a blast, and a stuck line', () => {
    expect(fishingClip('show', 1, EMPTY)).toBe('disappointed');
    expect(fishingClip('show', 1, { kind: 'cargoFull' })).toBe('disappointed');
    expect(fishingClip('show', 1, BLAST)).toBe('disappointed');
    expect(fishingClip('blast', 1, BLAST)).toBe('disappointed');
    expect(fishingClip('giveUp', 1, STUCK)).toBe('disappointed');
  });
});

describe('the cast outlasts the wait between casts', () => {
  /**
   * The chain's least wait between two hand line casts (`MIN_CAST_INTERVAL_SECONDS` of
   * `@deeppull/game-data`, class 1) is being cut to 8 s (ADR 0020). A cast whose chain answers at
   * once must still take longer than 10 s, with half a second for the cast's block to be stamped
   * after the throw, so the next throw is allowed as soon as the angler rests and "Line settling"
   * never shows in normal play. Kept as a number here: the game data value changes in a separate
   * commit, and a lower interval only widens the margin.
   */
  const SETTLED_BY_SECONDS = 10.5;

  /** Seconds from the throw to the rest of a cast whose every phase arrived at the throw. */
  function leastCast(distance: number, view: CastView): number {
    const cast = progress({
      distance,
      phase: 'done',
      reached: { preparing: 0, pending: 0, confirmed: 0, decrypting: 0, done: 0 },
      view,
    });
    const late = 120 * MS;
    const { stage, seconds } = castStage(cast, late);
    expect(stage).toBe('rest');
    return (late - seconds * MS) / MS;
  }

  it('takes at least 10.5 s from the throw to the rest for a catch, a container, and nothing', () => {
    const box = lakebedEntryByCode(49) as Container;
    const views: CastView[] = [
      CAUGHT,
      { kind: 'caught', entry: box, grams: box.grams, value: 0 },
      { kind: 'empty' },
    ];
    let least = Number.POSITIVE_INFINITY;
    for (const view of views) {
      for (let distance = MIN_THROW_METERS; distance <= 40; distance += 0.25) {
        least = Math.min(least, leastCast(distance, view));
      }
    }
    expect(least).toBeGreaterThanOrEqual(SETTLED_BY_SECONDS);
    // The shortest throw is the shortest cast: the lob, its flight, and the fixed stages.
    const fixed = SINK_SECONDS + TIGHTEN_SECONDS + PULL_SECONDS + SURFACE_SECONDS + SHOW_SECONDS;
    expect(least).toBeCloseTo(
      releaseSeconds(MIN_THROW_METERS) + flightSeconds(MIN_THROW_METERS) + fixed,
      6,
    );
  });
});
