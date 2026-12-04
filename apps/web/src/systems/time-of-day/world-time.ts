import { create } from 'zustand';

import { useWorldLoadStore } from '../../state/world-load-store.ts';
import { worldChainTime } from '../../state/world-store.ts';
import {
  RAIN_LEVELS,
  rainStrengthAt,
  strengthOfLevel,
  type RainLevel,
} from '../weather/rain-intensity.ts';
import {
  WEATHER_KINDS,
  mixOfKind,
  weatherMixAt,
  type WeatherKind,
  type WeatherMix,
} from '../weather/weather.ts';
import { gameHourAt, wrapHour } from './clock.ts';
import { SmoothClock, type SmoothClockState } from './smooth-clock.ts';

/**
 * The time and weather the world shows now: the chain clock through `clock.ts` and
 * `weather.ts`, unless a development build pinned them for testing. The pin changes only what
 * the sky shows in this tab: the badges read the block times of the player's casts, never this,
 * so it earns nothing.
 *
 * Everything that shows the time of day (the sky, the sun and moon, the street lamps, the
 * fireflies, the animals' habits, the weather, the HUD clock) reads `shownSeconds`: one smooth
 * clock (`smooth-clock.ts`) that runs at one in game minute per real second and is steered
 * toward the chain clock without steps or reversals.
 */

/** The one clock of the shown world. */
const WORLD_CLOCK = new SmoothClock();

/** True while nobody sees the world: the tab is hidden or the loading screen covers it. */
function worldUnseen(): boolean {
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  return hidden || !useWorldLoadStore.getState().ready;
}

/**
 * The chain time the world shows now, in seconds: smooth from frame to frame, never backwards,
 * and within a few seconds of the chain clock once settled.
 *
 * @param nowMs The monotonic clock (`performance.now()`).
 */
export function shownSeconds(nowMs: number = performance.now()): number {
  return WORLD_CLOCK.read({ nowMs, trusted: worldChainTime(), unseen: worldUnseen() });
}

/** What the clock of the shown world knows now, for development tools. */
export function shownClockState(): SmoothClockState {
  return WORLD_CLOCK.state();
}

/** Starts the clock of the shown world over: the next read shows the chain time at once. Tests only. */
export function resetShownClock(): void {
  WORLD_CLOCK.reset();
}

export interface SkyPin {
  /** A fixed in game hour, 0 to 24. */
  readonly hour?: number;
  /** A fixed weather. */
  readonly weather?: WeatherKind;
  /** How hard a pinned rain falls; `rain` when left out. Only read with `weather: 'rain'`. */
  readonly rain?: RainLevel;
}

interface SkyPinState {
  readonly pin: SkyPin;
  readonly setPin: (pin: SkyPin) => void;
}

/** The pin of a development build. Production builds never install a way to set it. */
export const useSkyPin = create<SkyPinState>()((set) => ({
  pin: {},
  setPin(pin) {
    set({ pin });
  },
}));

/** The in game hour the world shows at chain time `seconds`. */
export function shownHour(seconds: number = shownSeconds()): number {
  const pinned = useSkyPin.getState().pin.hour;
  return pinned === undefined ? gameHourAt(seconds) : wrapHour(pinned);
}

/** The weather the world shows at chain time `seconds`, written into `out`. */
export function shownWeather(out: WeatherMix, seconds: number = shownSeconds()): WeatherMix {
  const pinned = useSkyPin.getState().pin.weather;
  return pinned === undefined ? weatherMixAt(seconds, out) : mixOfKind(pinned, out);
}

/** How hard it rains in the world shown at chain time `seconds`, 0 to 1 (`rain-intensity.ts`). */
export function shownRainStrength(seconds: number = shownSeconds()): number {
  const { weather, rain } = useSkyPin.getState().pin;
  if (weather === undefined) return rainStrengthAt(seconds);
  return weather === 'rain' ? strengthOfLevel(rain ?? 'rain') : 0;
}

/** What a development build offers on `window.deepPullSky`, for testing the living world. */
export interface SkyDevTools {
  /** Pins the hour (0 to 24) and the weather; leave one out to let it follow the clock. */
  readonly pin: (pin: SkyPin) => void;
  /** Lets the sky follow the chain clock again. */
  readonly unpin: () => void;
  /** The shown clock now: shown and reference chain seconds, their drift, and the rate. */
  readonly clock: () => SmoothClockState & { readonly hour: number };
}

function validPin(pin: SkyPin): SkyPin {
  const hour = typeof pin.hour === 'number' && Number.isFinite(pin.hour) ? pin.hour : undefined;
  const weather = WEATHER_KINDS.find((kind) => kind === pin.weather);
  const rain = RAIN_LEVELS.find((level) => level === pin.rain);
  return {
    ...(hour === undefined ? {} : { hour }),
    ...(weather === undefined ? {} : { weather }),
    ...(rain === undefined ? {} : { rain }),
  };
}

/**
 * Puts `window.deepPullSky` in place in a development build (`import.meta.env.DEV`), and does
 * nothing in production. Returns the function that takes it away.
 */
export function installSkyDevTools(target: Window = window): () => void {
  if (!import.meta.env.DEV) return () => undefined;
  const tools: SkyDevTools = {
    pin: (pin) => {
      useSkyPin.getState().setPin(validPin(pin));
    },
    unpin: () => {
      useSkyPin.getState().setPin({});
    },
    clock: () => {
      const seconds = shownSeconds();
      return { ...shownClockState(), hour: gameHourAt(seconds) };
    },
  };
  const holder = target as Window & { deepPullSky?: SkyDevTools };
  holder.deepPullSky = tools;
  return () => {
    if (holder.deepPullSky === tools) delete holder.deepPullSky;
    useSkyPin.getState().setPin({});
  };
}
