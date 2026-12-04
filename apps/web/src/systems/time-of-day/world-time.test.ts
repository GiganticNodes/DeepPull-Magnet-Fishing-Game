import { afterEach, describe, expect, it, vi } from 'vitest';

import { useWorldLoadStore } from '../../state/world-load-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { RAIN_LEVEL_STRENGTH, rainStrengthAt } from '../weather/rain-intensity.ts';
import { WEATHER_SLOT_SECONDS, weatherOfSlot } from '../weather/weather.ts';
import { formatGameClock, gameHourAt } from './clock.ts';
import {
  installSkyDevTools,
  resetShownClock,
  shownHour,
  shownRainStrength,
  shownSeconds,
  useSkyPin,
} from './world-time.ts';

afterEach(() => {
  useSkyPin.getState().setPin({});
  useWorldStore.setState({ chainOffset: 0 });
  useWorldLoadStore.setState({ ready: false });
  resetShownClock();
  vi.useRealTimers();
});

describe('the clock the world shows', () => {
  it('ticks one in game minute per real second while the chain offset is read sparsely', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    const wallStart = Date.now();
    useWorldLoadStore.setState({ ready: true });
    useWorldStore.setState({ chainOffset: 37 });
    const faces: string[] = [];
    let previous = shownSeconds(0);
    for (let ms = 250; ms <= 60_000; ms += 250) {
      vi.setSystemTime(wallStart + ms);
      // A new reading every 4 s, a whole second that wobbles by one.
      if (ms % 4_000 === 0) useWorldStore.setState({ chainOffset: 37 + ((ms / 4_000) % 2) });
      const seconds = shownSeconds(ms);
      expect(seconds - previous).toBeCloseTo(0.25, 6);
      previous = seconds;
      if (ms % 1_000 === 0) faces.push(formatGameClock(shownHour()));
    }
    // Sixty samples a second apart: sixty different minutes, one after the other.
    expect(new Set(faces).size).toBe(faces.length);
    expect(Math.abs(previous - (wallStart / 1_000 + 60 + 37))).toBeLessThan(1.5);
  });

  it('takes a chain far ahead of the browser at once behind the loading screen', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    const wall = Date.now() / 1_000;
    expect(shownSeconds(0)).toBeCloseTo(wall, 3);
    useWorldStore.setState({ chainOffset: 5 * 3_600 });
    expect(shownSeconds(100)).toBeCloseTo(wall + 5 * 3_600, 0);
    expect(gameHourAt(shownSeconds(100))).toBeCloseTo(gameHourAt(wall + 5 * 3_600), 3);
  });

  it('lets the pinned hour of the dev tools win over the clock', () => {
    useSkyPin.getState().setPin({ hour: 21.5 });
    expect(shownHour()).toBe(21.5);
  });
});

describe('the rain the world shows', () => {
  it('follows the chain clock without a pin', () => {
    let slot = 1;
    while (weatherOfSlot(slot) !== 'rain') slot += 1;
    const seconds = slot * WEATHER_SLOT_SECONDS + 200;
    expect(shownRainStrength(seconds)).toBe(rainStrengthAt(seconds));
    expect(shownRainStrength(seconds)).toBeGreaterThan(0);
  });

  it('falls as hard as a pinned rain says, a steady rain by default, and not at all when dry', () => {
    const { setPin } = useSkyPin.getState();
    setPin({ weather: 'rain', rain: 'drizzle' });
    expect(shownRainStrength(0)).toBe(RAIN_LEVEL_STRENGTH.drizzle);
    setPin({ weather: 'rain' });
    expect(shownRainStrength(0)).toBe(RAIN_LEVEL_STRENGTH.rain);
    setPin({ weather: 'overcast', rain: 'heavy' });
    expect(shownRainStrength(0)).toBe(0);
  });

  it('takes the rain level through the dev tools and drops a wrong one', () => {
    const target = {} as Window & { deepPullSky?: { pin: (pin: object) => void } };
    const remove = installSkyDevTools(target);
    target.deepPullSky?.pin({ weather: 'rain', rain: 'heavy' });
    expect(useSkyPin.getState().pin).toEqual({ weather: 'rain', rain: 'heavy' });
    target.deepPullSky?.pin({ weather: 'rain', rain: 'monsoon' });
    expect(useSkyPin.getState().pin).toEqual({ weather: 'rain' });
    remove();
  });
});
