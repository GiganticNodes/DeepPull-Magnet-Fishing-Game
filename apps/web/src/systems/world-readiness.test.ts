import { describe, expect, it } from 'vitest';

import {
  GATE_TIMEOUT_MS,
  QUIET_FRAMES,
  QUIET_MS,
  startGate,
  stepGate,
  type GateInput,
  type GateState,
} from './world-readiness.ts';

/** Steps the gate once per 16 ms frame with the same input, until `until` or the frame cap. */
function run(
  state: GateState,
  input: Omit<GateInput, 'now'>,
  frames: number,
  from: number,
): { state: GateState; now: number } {
  let now = from;
  let current = state;
  for (let frame = 0; frame < frames; frame += 1) {
    now += 16;
    current = stepGate(current, { ...input, now });
  }
  return { state: current, now };
}

describe('the world readiness gate', () => {
  it('waits for the engine while the scene is not mounted', () => {
    const { state } = run(startGate(0), { mounted: false, started: 10, settled: 10 }, 200, 0);
    expect(state.phase).toBe('engine');
    expect(state.progress).toBeLessThan(1);
  });

  it('waits while any file is in flight', () => {
    const { state } = run(startGate(0), { mounted: true, started: 40, settled: 39 }, 500, 0);
    expect(state.phase).toBe('models');
    expect(state.readyAt).toBeUndefined();
  });

  it('opens only after enough quiet frames and enough time with nothing in flight', () => {
    const quiet = { mounted: true, started: 40, settled: 40 };
    const few = run(startGate(0), quiet, QUIET_FRAMES - 1, 0);
    expect(few.state.phase).toBe('settling');
    // Many fast frames are not enough: the quiet run must also last.
    let fast = startGate(0);
    for (let frame = 1; frame <= QUIET_FRAMES * 3; frame += 1) {
      fast = stepGate(fast, { ...quiet, now: frame });
    }
    expect(fast.phase).toBe('settling');
    const enough = run(startGate(0), quiet, Math.ceil(QUIET_MS / 16) + QUIET_FRAMES, 0);
    expect(enough.state.phase).toBe('ready');
    expect(enough.state.progress).toBe(1);
    expect(enough.state.readyAt).toBeDefined();
    expect(enough.state.timedOut).toBe(false);
  });

  it('starts the quiet run over when the scene asks for another file', () => {
    const quiet = { mounted: true, started: 40, settled: 40 };
    const settling = run(startGate(0), quiet, QUIET_FRAMES - 2, 0);
    const busy = stepGate(settling.state, { mounted: true, started: 41, settled: 40, now: 500 });
    expect(busy.phase).toBe('models');
    expect(busy.quietFrames).toBe(0);
    const again = run(busy, { mounted: true, started: 41, settled: 41 }, QUIET_FRAMES - 1, 500);
    expect(again.state.phase).toBe('settling');
  });

  it('never moves the bar back, even when more files are asked for', () => {
    let state = startGate(0);
    let last = 0;
    const inputs: Omit<GateInput, 'now'>[] = [
      { mounted: false, started: 10, settled: 5 },
      { mounted: false, started: 10, settled: 9 },
      { mounted: true, started: 30, settled: 10 },
      { mounted: true, started: 30, settled: 29 },
      { mounted: true, started: 31, settled: 29 },
      { mounted: true, started: 31, settled: 31 },
    ];
    for (const [index, input] of inputs.entries()) {
      state = stepGate(state, { ...input, now: index * 16 });
      expect(state.progress).toBeGreaterThanOrEqual(last);
      last = state.progress;
    }
    expect(last).toBeLessThan(1);
  });

  it('stays ready once open: later streaming never brings the loading screen back', () => {
    const ready = run(startGate(0), { mounted: true, started: 2, settled: 2 }, 100, 0).state;
    expect(ready.phase).toBe('ready');
    const later = stepGate(ready, { mounted: true, started: 9, settled: 2, now: 10_000 });
    expect(later).toBe(ready);
  });

  it('opens after the timeout whatever is still loading', () => {
    const stuck = stepGate(startGate(0), {
      mounted: true,
      started: 5,
      settled: 4,
      now: GATE_TIMEOUT_MS,
    });
    expect(stuck.phase).toBe('ready');
    expect(stuck.timedOut).toBe(true);
  });
});
