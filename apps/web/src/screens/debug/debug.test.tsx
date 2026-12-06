import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { triggerAction } from '../../systems/input/input.ts';
import { isDebugVisible, setDebugVisible } from './debug-visibility.ts';
import { DebugOverlay } from './DebugOverlay.tsx';
import { FPS_WINDOW_MS, createFrameMeter } from './frame-meter.ts';
import { FPS_FLOOR, compactCount, overlayRows } from './overlay-rows.ts';
import {
  FRAME_BUDGET,
  FRAME_BUDGETS,
  worldCounters,
  type WorldCounters,
} from './world-counters.ts';

function counters(values: Partial<WorldCounters> = {}): WorldCounters {
  return {
    fps: 60,
    drawCalls: 120,
    triangles: 80_000,
    loadedChunks: 9,
    pixelRatio: 1.25,
    screenRatio: 1.25,
    canvasWidth: 2400,
    canvasHeight: 1350,
    audioVoices: 12,
    audioMs: 0.18,
    ...values,
  };
}

afterEach(() => {
  cleanup();
  setDebugVisible(false);
  Object.assign(
    worldCounters,
    counters({
      fps: 0,
      drawCalls: 0,
      triangles: 0,
      loadedChunks: 0,
      pixelRatio: 0,
      screenRatio: 0,
      canvasWidth: 0,
      canvasHeight: 0,
      audioVoices: 0,
      audioMs: 0,
    }),
  );
});

describe('overlay rows', () => {
  it('show every counter, and the budget of draw calls and triangles', () => {
    const rows = overlayRows(counters(), FPS_FLOOR.desktop);
    expect(rows.map((row) => [row.label, row.value, row.budget])).toEqual([
      ['fps', '60', undefined],
      ['Calls', '120', '300'],
      ['Tris', '80k', '500k'],
      ['Chunks', '9', undefined],
      ['Res', '100% 2400x1350', undefined],
      ['Audio', '12 / 0.18ms', '0.5ms'],
    ]);
    expect(rows.some((row) => row.over)).toBe(false);
  });

  it('flag a value past its PRD 19 budget', () => {
    const over = overlayRows(
      counters({
        fps: 41,
        drawCalls: FRAME_BUDGET.drawCalls + 1,
        triangles: FRAME_BUDGET.triangles + 1,
      }),
      FPS_FLOOR.desktop,
    );
    expect(over.filter((row) => row.over).map((row) => row.key)).toEqual([
      'fps',
      'drawCalls',
      'triangles',
    ]);
    // A phone needs 30 fps; at the budget exactly nothing is flagged.
    const phone = overlayRows(
      counters({ fps: 41, drawCalls: FRAME_BUDGET.drawCalls }),
      FPS_FLOOR.phone,
    );
    expect(phone.some((row) => row.over)).toBe(false);
    // Nothing measured yet is not a slow frame.
    expect(overlayRows(counters({ fps: 0 }), FPS_FLOOR.desktop)[0]?.over).toBe(false);
  });

  it('measure draw calls and triangles against the budget of the rendered preset', () => {
    // ADR 0007 point 5: medium keeps PRD 19, high may use 500 calls and 1.5M triangles.
    expect(FRAME_BUDGET).toEqual(FRAME_BUDGETS.medium);
    expect(FRAME_BUDGETS.low).toEqual(FRAME_BUDGETS.medium);
    const busy = counters({ drawCalls: 364, triangles: 905_000 });
    const flagged = (budget = FRAME_BUDGET) =>
      overlayRows(busy, FPS_FLOOR.desktop, null, budget)
        .filter((row) => row.over)
        .map((row) => row.key);
    expect(flagged()).toEqual(['drawCalls', 'triangles']);
    expect(flagged(FRAME_BUDGETS.high)).toEqual([]);
    const high = overlayRows(busy, FPS_FLOOR.desktop, null, FRAME_BUDGETS.high);
    expect(high.map((row) => row.budget)).toEqual([
      undefined,
      '500',
      '1.5M',
      undefined,
      undefined,
      '0.5ms',
    ]);
    expect(
      overlayRows(
        counters({ triangles: 1_500_001 }),
        FPS_FLOOR.desktop,
        null,
        FRAME_BUDGETS.high,
      ).find((row) => row.key === 'triangles')?.over,
    ).toBe(true);
  });

  it('show the frame rate cap and measure against it', () => {
    const fps = (value: number, floor: number, cap: number | null) =>
      overlayRows(counters({ fps: value }), floor, cap)[0];
    // Held at the cap of 60: the meter reads a little either side, nothing is flagged.
    expect(fps(58, FPS_FLOOR.desktop, 60)).toMatchObject({
      value: '58',
      budget: 'max 60',
      over: false,
    });
    expect(fps(45, FPS_FLOOR.desktop, 60)?.over).toBe(true);
    // A cap of 30 is the player's choice: 30 is on target, 20 is slow.
    expect(fps(30, FPS_FLOOR.desktop, 30)).toMatchObject({ budget: 'max 30', over: false });
    expect(fps(20, FPS_FLOOR.desktop, 30)?.over).toBe(true);
    // Unlimited: no cap shown, the floor as before.
    expect(fps(59, FPS_FLOOR.desktop, null)).toMatchObject({ budget: undefined, over: true });
  });

  it('show the render resolution and flag it when the adaptation lowered it', () => {
    const row = (values: Partial<WorldCounters>) =>
      overlayRows(counters(values), FPS_FLOOR.desktop).find((entry) => entry.key === 'pixelRatio');
    // Nothing measured yet.
    expect(row({ pixelRatio: 0 })).toMatchObject({ value: '-', over: false });
    // A screen of ratio 2 is drawn at 1.75 at its sharpest: not lowered.
    expect(
      row({ pixelRatio: 1.75, screenRatio: 2, canvasWidth: 3360, canvasHeight: 1890 }),
    ).toMatchObject({ value: '88% 3360x1890', over: false });
    // Stepped down to 1.5 on that screen, or a ratio 1.25 screen drawn at 1: lowered.
    expect(row({ pixelRatio: 1.5, screenRatio: 2 })?.over).toBe(true);
    expect(
      row({ pixelRatio: 1, screenRatio: 1.25, canvasWidth: 1920, canvasHeight: 1080 }),
    ).toMatchObject({ value: '80% 1920x1080', over: true });
  });

  it('write large counts short', () => {
    expect(compactCount(950)).toBe('950');
    expect(compactCount(12_400)).toBe('12.4k');
    expect(compactCount(512_000)).toBe('512k');
    expect(compactCount(1_250_000)).toBe('1.3M');
    expect(compactCount(Number.NaN)).toBe('0');
  });
});

describe('frame meter', () => {
  it('keeps the last frame whole and the frame rate over a window', () => {
    const measured = counters({ fps: 0 });
    const meter = createFrameMeter(measured, 1_000);
    for (let frame = 1; frame <= 30; frame += 1) {
      meter.frame(1_000 + (frame * FPS_WINDOW_MS) / 30, { calls: 200 + frame, triangles: 9_000 });
    }
    expect(measured.fps).toBe(60);
    expect(measured.drawCalls).toBe(230);
    expect(measured.triangles).toBe(9_000);
  });
});

describe('DebugOverlay', () => {
  it('shows and hides with the debug key, and renders nothing while hidden', () => {
    useWorldStore.setState({ quality: 'medium' });
    const { container } = render(<DebugOverlay />);
    expect(container.innerHTML).toBe('');
    Object.assign(worldCounters, counters({ drawCalls: 340 }));
    act(() => {
      triggerAction('debug');
    });
    expect(isDebugVisible()).toBe(true);
    const calls = screen.getByText('Calls').closest('div');
    expect(calls?.className).toContain('dp-debug__row--over');
    expect(calls?.textContent).toBe('Calls340 / 300');
    // On high the same frame is within its budget.
    act(() => {
      useWorldStore.setState({ quality: 'high' });
    });
    const high = screen.getByText('Calls').closest('div');
    expect(high?.className).not.toContain('dp-debug__row--over');
    expect(high?.textContent).toBe('Calls340 / 500');
    act(() => {
      triggerAction('debug');
    });
    expect(container.innerHTML).toBe('');
  });
});
