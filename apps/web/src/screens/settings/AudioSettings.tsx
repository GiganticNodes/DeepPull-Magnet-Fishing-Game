import { Button, Row, RowList } from '@deeppull/ui';
import { useId, type CSSProperties } from 'react';

import {
  VOLUME_CHANNELS,
  useSettingsStore,
  type VolumeChannel,
} from '../../state/settings-store.ts';
import './settings-sections.css';

/** The name of each channel (PRD 14: music, SFX, ambience, and the characters' voices). */
export const CHANNEL_LABELS: Readonly<Record<VolumeChannel, string>> = {
  music: 'Music',
  sfx: 'Effects',
  ambience: 'Ambience',
  voice: 'Voices',
};

/** Slider steps in percent. */
const STEP_PERCENT = 5;

/** One volume slider: a label, the percent, and the range input. */
function VolumeRow({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  const percent = Math.round(value * 100);
  return (
    <Row
      label={label}
      value={percent === 0 ? 'Off' : percent}
      unit={percent === 0 ? undefined : '%'}
      action={
        <input
          type="range"
          className="dp-settings-section__slider"
          style={{ '--dp-range': String(percent / 100) } as CSSProperties}
          min={0}
          max={100}
          step={STEP_PERCENT}
          value={percent}
          aria-label={`${label} volume`}
          aria-valuetext={percent === 0 ? 'Off' : `${percent} percent`}
          onChange={(event) => {
            onChange(Number(event.currentTarget.value) / 100);
          }}
        />
      }
    />
  );
}

/**
 * A master volume and one slider per channel (PRD 19: separate volume sliders), and whether
 * spoken lines also show as subtitles. A channel at zero is muted: the audio system then loads
 * none of its files. Lines without a recording and tutorial lines always show.
 */
export function AudioSettings() {
  const titleId = useId();
  const master = useSettingsStore((state) => state.master);
  const setMaster = useSettingsStore((state) => state.setMaster);
  const volume = useSettingsStore((state) => state.volume);
  const setVolume = useSettingsStore((state) => state.setVolume);
  const subtitles = useSettingsStore((state) => state.subtitles);
  const setSubtitles = useSettingsStore((state) => state.setSubtitles);
  return (
    <section className="dp-settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="dp-section">
        Sound
      </h3>
      <RowList>
        <VolumeRow label="Master" value={master} onChange={setMaster} />
        {VOLUME_CHANNELS.map((channel) => (
          <VolumeRow
            key={channel}
            label={CHANNEL_LABELS[channel]}
            value={volume[channel]}
            onChange={(value) => {
              setVolume(channel, value);
            }}
          />
        ))}
        <Row
          label="Subtitles"
          action={
            <div className="dp-settings-section__choice" role="group" aria-label="Subtitles">
              {([true, false] as const).map((on) => (
                <Button
                  key={on ? 'on' : 'off'}
                  tone="quiet"
                  aria-pressed={subtitles === on}
                  onClick={() => {
                    setSubtitles(on);
                  }}
                >
                  {on ? 'On' : 'Off'}
                </Button>
              ))}
            </div>
          }
        />
      </RowList>
    </section>
  );
}
