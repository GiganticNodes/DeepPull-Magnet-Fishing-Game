import {
  CAST_RESULT,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
  type ToolClass,
} from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import type { TransactionPhase } from '../../chain/transaction-machine.ts';
import { WALK_SPEED } from '../../entities/player/on-foot.ts';
import { RUN_SPEED } from '../../entities/player/pace.ts';
import { castView, type CastView } from '../fishing-flow.ts';
import {
  JOG_BLEND_FROM_SPEED,
  JOG_BLEND_TO_SPEED,
  JOG_CLIP_SPEED,
  PLAYER_CLIPS,
  REACTION_MS,
  WALK_CLIP_SPEED,
  WALK_START_SPEED,
  WALK_STOP_SPEED,
  clipSpeedOf,
  gaitCyclesPerSecond,
  isPlayerClip,
  isWalking,
  jogShare,
  newestAction,
  playsOnce,
  selectPlayerClip,
  toolMotion,
  type ActionState,
  type PlayerClip,
  type PlayerFacts,
} from './player-clips.ts';

function wordOf(code: number): bigint {
  const entry = lakebedEntryByCode(code);
  return packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) });
}

const VIEWS = {
  empty: castView(CAST_RESULT.empty, 0n, 2_000, false),
  cargoFull: castView(CAST_RESULT.cargoFull, 0n, 2_000, false),
  caught: castView(CAST_RESULT.caught, wordOf(1), 2_000, false),
  blast: castView(CAST_RESULT.hazard, wordOf(58), 2_000, false),
  defused: castView(CAST_RESULT.hazard, wordOf(58), 2_000, true),
  almost: castView(CAST_RESULT.stuckAlmost, 0n, 5_000, false),
  heavy: castView(CAST_RESULT.stuckHeavy, 0n, 5_000, false),
  immovable: castView(CAST_RESULT.stuckImmovable, 0n, 5_000, false),
} as const satisfies Record<string, CastView>;

const NOW = 1_000_000;

function action(phase: ActionState['phase'], since = NOW - 100): ActionState {
  return { phase, since };
}

function facts(overrides: Partial<PlayerFacts> = {}): PlayerFacts {
  return {
    walking: false,
    cast: undefined,
    castTool: undefined,
    castView: undefined,
    scan: undefined,
    now: NOW,
    ...overrides,
  };
}

const RUNNING_PHASES: readonly Exclude<TransactionPhase, 'idle' | 'done' | 'failed'>[] = [
  'preparing',
  'awaitingSignature',
  'pending',
  'confirmed',
  'decrypting',
];

describe('player clips', () => {
  it('names the thirty-one clips of the player model the game plays', () => {
    expect(PLAYER_CLIPS).toHaveLength(31);
    expect(new Set(PLAYER_CLIPS).size).toBe(31);
    expect(isPlayerClip('fish_ready')).toBe(true);
    expect(isPlayerClip('swim_fast')).toBe(true);
    expect(isPlayerClip('drive')).toBe(true);
    expect(isPlayerClip('jog')).toBe(true);
    expect(isPlayerClip('strain_heavy')).toBe(true);
    expect(isPlayerClip('Walk')).toBe(false);
    expect(isPlayerClip('run')).toBe(false);
  });

  it('plays the throw, getting in and out, the seat slide, climbing out, the lift, the jump, and the landing once; every other clip loops', () => {
    expect(PLAYER_CLIPS.filter(playsOnce)).toEqual([
      'cast',
      'enter_vehicle',
      'exit_vehicle',
      'enter_pickup',
      'exit_pickup',
      'enter_truck',
      'exit_truck',
      'shuffle_seat',
      'climb_out',
      'fish_lift',
      'jump',
      'land',
    ]);
  });
});

describe('gait', () => {
  it('reads the authored ground speed from the glTF extras', () => {
    expect(clipSpeedOf({ fps: 30, loop: true, speed: 1.4 })).toBe(1.4);
    expect(clipSpeedOf({ speed: 1.8 })).toBe(1.8);
  });

  it('falls back to the given speed, 1.4 m/s by default, when the extras are unusable', () => {
    expect(WALK_CLIP_SPEED).toBe(1.4);
    for (const userData of [undefined, null, {}, { speed: '1.4' }, { speed: 0 }, { speed: -1 }]) {
      expect(clipSpeedOf(userData)).toBe(1.4);
      expect(clipSpeedOf(userData, JOG_CLIP_SPEED)).toBe(3.8);
    }
    expect(clipSpeedOf({ speed: Number.NaN })).toBe(1.4);
    expect(clipSpeedOf({ speed: Number.POSITIVE_INFINITY })).toBe(1.4);
  });

  it('walks near the walk clip and runs near the jog clip, each clear of the blend', () => {
    // Within 10 and 15 percent of the authored speeds: the cadence stays natural.
    expect(WALK_SPEED / WALK_CLIP_SPEED).toBeGreaterThanOrEqual(1);
    expect(WALK_SPEED / WALK_CLIP_SPEED).toBeLessThan(1.1);
    expect(RUN_SPEED / JOG_CLIP_SPEED).toBeGreaterThanOrEqual(1);
    expect(RUN_SPEED / JOG_CLIP_SPEED).toBeLessThan(1.15);
    // The walk is all walk clip, the run all jog clip.
    expect(JOG_BLEND_FROM_SPEED).toBeGreaterThan(WALK_SPEED);
    expect(JOG_BLEND_TO_SPEED).toBeLessThan(RUN_SPEED);
    expect(JOG_BLEND_FROM_SPEED).toBeGreaterThan(WALK_CLIP_SPEED);
  });

  it('walks at low speed, jogs at full speed, and blends smoothly in between', () => {
    expect(jogShare(0, true)).toBe(0);
    expect(jogShare(WALK_CLIP_SPEED, true)).toBe(0);
    expect(jogShare(JOG_BLEND_FROM_SPEED, true)).toBe(0);
    expect(jogShare(JOG_BLEND_TO_SPEED, true)).toBe(1);
    expect(jogShare(WALK_SPEED, true)).toBe(0);
    expect(jogShare(RUN_SPEED, true)).toBe(1);
    const middle = (JOG_BLEND_FROM_SPEED + JOG_BLEND_TO_SPEED) / 2;
    expect(jogShare(middle, true)).toBeCloseTo(0.5, 10);
    let last = 0;
    for (let speed = 0; speed <= 4; speed += 0.05) {
      const share = jogShare(speed, true);
      expect(share).toBeGreaterThanOrEqual(last);
      last = share;
    }
  });

  it('never jogs a model without a jog clip, nor at a speed that is not a number', () => {
    expect(jogShare(RUN_SPEED, false)).toBe(0);
    expect(jogShare(Number.NaN, true)).toBe(0);
  });

  it('runs the gait at the ground speed over the stride, so the feet stay planted', () => {
    // The walk: 1.4 m/s over a 1.07 s cycle; the jog: 3.4 m/s over 0.73 s.
    const walkStride = 1.4 * (32 / 30);
    const jogStride = 3.4 * (22 / 30);
    expect(gaitCyclesPerSecond(1.4, walkStride, jogStride, 0)).toBeCloseTo(30 / 32, 10);
    expect(gaitCyclesPerSecond(3.4, walkStride, jogStride, 1)).toBeCloseTo(30 / 22, 10);
    const blended = gaitCyclesPerSecond(2.4, walkStride, jogStride, 0.5);
    expect(blended).toBeCloseTo(2.4 / ((walkStride + jogStride) / 2), 10);
  });

  it('holds the gait while the player stands, and never runs it backward', () => {
    expect(gaitCyclesPerSecond(0, 1.5, 2.5, 0)).toBe(0);
    expect(gaitCyclesPerSecond(-1, 1.5, 2.5, 0)).toBe(0);
    expect(gaitCyclesPerSecond(Number.NaN, 1.5, 2.5, 0)).toBe(0);
    expect(gaitCyclesPerSecond(2, 0, 0, 0)).toBe(0);
  });
});

describe('walking', () => {
  it('starts above the start speed and stops below the stop speed', () => {
    expect(WALK_STOP_SPEED).toBeLessThan(WALK_START_SPEED);
    expect(isWalking(0, false)).toBe(false);
    expect(isWalking(WALK_START_SPEED + 0.01, false)).toBe(true);
    // Between the bounds the figure keeps what it did.
    const between = (WALK_START_SPEED + WALK_STOP_SPEED) / 2;
    expect(isWalking(between, false)).toBe(false);
    expect(isWalking(between, true)).toBe(true);
    expect(isWalking(WALK_STOP_SPEED - 0.01, true)).toBe(false);
  });
});

describe('tool motion', () => {
  it('throws the rope by hand, cranks the two winches, and works the crane', () => {
    const motions = ([1, 2, 3, 4] as const satisfies readonly ToolClass[]).map(toolMotion);
    expect(motions).toEqual(['hand', 'winch', 'winch', 'crane']);
  });
});

describe('clip selection', () => {
  it('stands idle with nothing going on', () => {
    expect(selectPlayerClip(facts())).toBe('idle');
  });

  it('walks whenever the player walks, even during a cast', () => {
    expect(selectPlayerClip(facts({ walking: true }))).toBe('walk');
    expect(selectPlayerClip(facts({ walking: true, cast: action('pending'), castTool: 1 }))).toBe(
      'walk',
    );
  });

  it('throws the rope while winding up and sinking, then reels it in', () => {
    const expected: Record<(typeof RUNNING_PHASES)[number], PlayerClip> = {
      preparing: 'cast',
      awaitingSignature: 'cast',
      pending: 'cast',
      confirmed: 'reel',
      decrypting: 'reel',
    };
    for (const phase of RUNNING_PHASES) {
      expect(selectPlayerClip(facts({ cast: action(phase), castTool: 1 })), phase).toBe(
        expected[phase],
      );
    }
  });

  it('cranks the winch through the whole cast of a winch magnet', () => {
    for (const castTool of [2, 3] as const) {
      for (const phase of RUNNING_PHASES) {
        expect(selectPlayerClip(facts({ cast: action(phase), castTool })), phase).toBe('winch');
      }
    }
  });

  it('works the crane levers through the whole cast of the electromagnet', () => {
    for (const phase of RUNNING_PHASES) {
      expect(selectPlayerClip(facts({ cast: action(phase), castTool: 4 })), phase).toBe('crane');
    }
  });

  it('takes the rope when the tool of a running cast is not known', () => {
    expect(selectPlayerClip(facts({ cast: action('pending') }))).toBe('cast');
  });

  it('sweeps the detector while a scan runs', () => {
    for (const phase of RUNNING_PHASES) {
      expect(selectPlayerClip(facts({ scan: action(phase) })), phase).toBe('detector_sweep');
    }
    expect(selectPlayerClip(facts({ scan: action('done') }))).toBe('idle');
    expect(selectPlayerClip(facts({ scan: action('failed') }))).toBe('idle');
  });

  it('puts a cast in progress before a scan', () => {
    expect(
      selectPlayerClip(facts({ cast: action('confirmed'), castTool: 1, scan: action('pending') })),
    ).toBe('reel');
  });

  it('puts a scan in progress before the reaction to the last cast', () => {
    expect(
      selectPlayerClip(
        facts({ cast: action('done'), castView: VIEWS.caught, scan: action('pending') }),
      ),
    ).toBe('detector_sweep');
  });

  it('never cheers or jumps at a catch or a defused hazard: the figure just stands (bug 164)', () => {
    for (const castTool of [1, 2, 4] as const) {
      expect(
        selectPlayerClip(facts({ cast: action('done'), castTool, castView: VIEWS.caught })),
      ).toBe('idle');
      expect(
        selectPlayerClip(facts({ cast: action('done'), castTool, castView: VIEWS.defused })),
      ).toBe('idle');
    }
    // The model's cheer is not one of the clips the game loads.
    expect(isPlayerClip('celebrate')).toBe(false);
  });

  it('is disappointed by nothing, a full hold, and a hazard that went off', () => {
    for (const view of [VIEWS.empty, VIEWS.cargoFull, VIEWS.blast]) {
      expect(selectPlayerClip(facts({ cast: action('done'), castTool: 1, castView: view }))).toBe(
        'disappointed',
      );
    }
  });

  it('strains on the rope as hard as the stuck object holds', () => {
    const cases: readonly [CastView, PlayerClip][] = [
      [VIEWS.almost, 'strain_almost'],
      [VIEWS.heavy, 'strain_heavy'],
      [VIEWS.immovable, 'strain_immovable'],
    ];
    for (const [view, clip] of cases) {
      expect(selectPlayerClip(facts({ cast: action('done'), castTool: 1, castView: view }))).toBe(
        clip,
      );
    }
  });

  it('keeps working the winch or the crane on a stuck object', () => {
    expect(
      selectPlayerClip(facts({ cast: action('done'), castTool: 3, castView: VIEWS.immovable })),
    ).toBe('winch');
    expect(
      selectPlayerClip(facts({ cast: action('done'), castTool: 4, castView: VIEWS.almost })),
    ).toBe('crane');
  });

  it('reacts only while the finished cast is fresh', () => {
    const fresh = action('done', NOW - REACTION_MS + 1);
    const stale = action('done', NOW - REACTION_MS);
    expect(selectPlayerClip(facts({ cast: fresh, castTool: 1, castView: VIEWS.empty }))).toBe(
      'disappointed',
    );
    expect(selectPlayerClip(facts({ cast: stale, castTool: 1, castView: VIEWS.empty }))).toBe(
      'idle',
    );
  });

  it('stands idle after a failed cast, and before the result is decrypted', () => {
    expect(selectPlayerClip(facts({ cast: action('failed'), castTool: 1 }))).toBe('idle');
    expect(selectPlayerClip(facts({ cast: action('done'), castTool: 1 }))).toBe('idle');
  });

  it('plays the fishing rig clip while fishing in the world, a scan and walking first', () => {
    expect(selectPlayerClip(facts({ fishing: 'fish_payout', cast: action('pending') }))).toBe(
      'fish_payout',
    );
    expect(selectPlayerClip(facts({ fishing: 'fish_ready', scan: action('pending') }))).toBe(
      'detector_sweep',
    );
    expect(selectPlayerClip(facts({ fishing: 'fish_ready', scan: action('done') }))).toBe(
      'fish_ready',
    );
    expect(selectPlayerClip(facts({ fishing: 'fish_ready', walking: true }))).toBe('walk');
  });
});

describe('newest action', () => {
  it('finds the newest activity of a kind', () => {
    const activities = [
      { action: 'cast', phase: 'done', since: 10 },
      { action: 'scan', phase: 'pending', since: 30 },
      { action: 'cast', phase: 'pending', since: 20 },
    ] as const;
    expect(newestAction(activities, 'cast')).toEqual({ phase: 'pending', since: 20 });
    expect(newestAction(activities, 'scan')).toEqual({ phase: 'pending', since: 30 });
    expect(newestAction(activities, 'sell')).toBeUndefined();
  });
});
