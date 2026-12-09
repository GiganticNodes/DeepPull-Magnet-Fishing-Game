import { Stat, createIcon } from '@deeppull/ui';
import { useEffect, useState } from 'react';

import { formatGameClock, isNightHour } from '../../systems/time-of-day/clock.ts';
import { shownHour, shownWeather, useSkyPin } from '../../systems/time-of-day/world-time.ts';
import { weatherKindOfMix, type WeatherKind } from '../../systems/weather/weather.ts';

/** The sun, by day in clear weather. */
const SunIcon = createIcon(
  'sun',
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
  </>,
);

/** The moon, at night in clear weather. */
const MoonIcon = createIcon('moon', <path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z" />);

/** A cloud, under an overcast sky. */
const CloudIcon = createIcon(
  'cloud',
  <path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.5a4.5 4.5 0 0 0 0 9z" />,
);

/** A cloud with rain under it. */
const RainIcon = createIcon(
  'rain',
  <>
    <path d="M7 15.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 6.5a4.5 4.5 0 0 0 0 9z" />
    <path d="m8.5 18-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5" />
  </>,
);

const SKY_WORDS: Readonly<Record<WeatherKind, string>> = {
  clear: 'Clear',
  overcast: 'Overcast',
  rain: 'Rain',
};

interface ClockFace {
  readonly time: string;
  readonly kind: WeatherKind;
  readonly night: boolean;
}

function readFace(): ClockFace {
  const hour = shownHour();
  return {
    time: formatGameClock(hour),
    kind: weatherKindOfMix(shownWeather({ overcast: 0, rain: 0 })),
    night: isNightHour(hour),
  };
}

/**
 * How often the clock reads the time, in milliseconds. An in game minute is a real second, so a
 * few reads per second turn each minute over within a fifth of a second of its start, never
 * skipping one, even while the shown clock slews a little fast (`smooth-clock.ts`).
 */
const TICK_MS = 200;

/**
 * The time of day and the weather in the HUD (open world plan, Task 5): the in game clock to the
 * minute, ticking once per real second like the sky it reads (`shownSeconds`, the one smooth
 * clock of the world), with the sun, the moon, a cloud, or rain. It re-renders only when what it
 * shows changes.
 */
export function WorldClock() {
  const [face, setFace] = useState(readFace);
  const pin = useSkyPin((state) => state.pin);

  useEffect(() => {
    const update = (): void => {
      const next = readFace();
      setFace((current) =>
        current.time === next.time && current.kind === next.kind && current.night === next.night
          ? current
          : next,
      );
    };
    update();
    const timer = setInterval(update, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [pin]);

  const icon =
    face.kind === 'rain' ? (
      <RainIcon />
    ) : face.kind === 'overcast' ? (
      <CloudIcon />
    ) : face.night ? (
      <MoonIcon />
    ) : (
      <SunIcon />
    );
  return (
    <span className="dp-clock dp-slab dp-slab--sm dp-slab--plain dp-stone--slate dp-on-slate">
      <Stat
        label={`Time of day, ${SKY_WORDS[face.kind].toLowerCase()}`}
        icon={icon}
        value={face.time}
      />
    </span>
  );
}
