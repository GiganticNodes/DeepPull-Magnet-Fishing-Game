import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorldStore } from '../../state/world-store.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { VEHICLE_SPECS } from '../../systems/driving/vehicle-specs.ts';
import { Speedometer } from './Speedometer.tsx';

/** Runs the animation frames by hand: each call advances the clock by one frame. */
let frames: FrameRequestCallback[] = [];
let clock = 0;

function nextFrames(count: number, step = 1_000 / 60): void {
  for (let index = 0; index < count; index += 1) {
    clock += step;
    const due = frames;
    frames = [];
    for (const callback of due) callback(clock);
  }
}

describe('Speedometer', () => {
  beforeEach(() => {
    frames = [];
    clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames = [];
    });
    Object.assign(vehicleTelemetry, {
      present: true,
      speed: 0,
      topSpeed: VEHICLE_SPECS[1].topSpeed,
      gear: '1',
    });
  });

  afterEach(() => {
    cleanup();
    act(() => {
      useWorldStore.getState().setMode('onFoot');
    });
    Object.assign(vehicleTelemetry, { present: false, speed: 0, topSpeed: 0, gear: '' });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows only while the player drives', () => {
    act(() => {
      useWorldStore.getState().setMode('onFoot');
    });
    render(<Speedometer />);
    expect(screen.queryByRole('group', { name: 'Speedometer' })).toBeNull();
    act(() => {
      useWorldStore.getState().setMode('driving');
    });
    expect(screen.getByRole('group', { name: 'Speedometer' })).toBeTruthy();
  });

  it('reads the vehicle speed in km/h, the gear, and reverse', () => {
    act(() => {
      useWorldStore.getState().setMode('driving');
    });
    render(<Speedometer />);
    const dial = screen.getByRole('group', { name: 'Speedometer' });
    act(() => {
      nextFrames(2);
    });
    expect(dial.textContent).toContain('0');
    expect(dial.textContent).toContain('km/h');
    act(() => {
      vehicleTelemetry.speed = 25;
      vehicleTelemetry.gear = '4';
      nextFrames(2);
    });
    expect(dial.querySelector('.dp-speedo__value')?.textContent).toBe('90');
    expect(dial.querySelector('.dp-speedo__gear')?.textContent).toBe('4');
    act(() => {
      vehicleTelemetry.speed = -3;
      vehicleTelemetry.gear = 'R';
      nextFrames(2);
    });
    expect(dial.querySelector('.dp-speedo__value')?.textContent).toBe('11');
    expect(dial.hasAttribute('data-reverse')).toBe(true);
  });

  it('eases the needle toward the speed instead of jumping', () => {
    act(() => {
      useWorldStore.getState().setMode('driving');
    });
    render(<Speedometer />);
    const needle = document.querySelector('.dp-speedo__needle');
    const angle = () =>
      Number(/rotate\(([-\d.]+)/.exec(needle?.getAttribute('transform') ?? '')?.[1]);
    act(() => {
      nextFrames(2);
    });
    const rest = angle();
    act(() => {
      vehicleTelemetry.speed = 30;
      nextFrames(1);
    });
    const early = angle();
    act(() => {
      nextFrames(90);
    });
    const settled = angle();
    expect(early).toBeGreaterThan(rest);
    expect(early).toBeLessThan(settled - 20);
    // 108 km/h on a 140 km/h dial: 0.77 of the 270 degree sweep.
    expect(settled).toBeCloseTo(-135 + (108 / 140) * 270, 0);
  });

  it('hides while no vehicle is in the world', () => {
    act(() => {
      useWorldStore.getState().setMode('driving');
    });
    render(<Speedometer />);
    act(() => {
      vehicleTelemetry.present = false;
      nextFrames(1);
    });
    expect(document.querySelector<HTMLElement>('.dp-speedo')?.hidden).toBe(true);
  });
});
