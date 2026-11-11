import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { triggerAction } from '../../systems/input/input.ts';
import { isDebugVisible, setDebugVisible } from './debug-visibility.ts';
import { DebugOverlay } from './DebugOverlay.tsx';
import { FPS_WINDOW_MS, createFrameMeter } from './frame-meter.ts';
import { FPS_FLOOR, compactCount, overlayRows } from './overlay-rows.ts';
import { FRAME_BUDGET, worldCounters, type WorldCounters } from './world-counters.ts';

function counters(values: Partial<WorldCounters> = {}): WorldCounters {
  return { fps: 60, drawCalls: 120, triangles: 80_000, loadedChunks: 9, ...values };
}

afterEach(() => {
  cleanup();
  setDebugVisible(false);
  Object.assign(worldCounters, counters({ fps: 0, drawCalls: 0, triangles: 0, loadedChunks: 0 }));
});

describe('overlay rows', () => {
  it('show every counter, and the budget of draw calls and triangles', () => {
    const rows = overlayRows(counters(), FPS_FLOOR.desktop);
    expect(rows.map((row) => [row.label, row.value, row.budget])).toEqual([
      ['fps', '60', undefined],
      ['Calls', '120', '300'],
      ['Tris', '80k', '500k'],
      ['Chunks', '9', undefined],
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
    act(() => {
      triggerAction('debug');
    });
    expect(container.innerHTML).toBe('');
  });
});
