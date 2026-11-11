import { Row, RowList } from '@deeppull/ui';
import { useId } from 'react';

import {
  VOLUME_CHANNELS,
  useSettingsStore,
  type VolumeChannel,
} from '../../state/settings-store.ts';
import './settings-sections.css';

/** The name of each channel (PRD 14: music, SFX, ambience). */
export const CHANNEL_LABELS: Readonly<Record<VolumeChannel, string>> = {
  music: 'Music',
  sfx: 'Effects',
  ambience: 'Ambience',
};

/** Slider steps in percent. */
const STEP_PERCENT = 5;

/**
 * One volume slider per channel (PRD 19: separate volume sliders). A channel at zero is muted:
 * the audio system then loads none of its files.
 */
export function AudioSettings() {
  const titleId = useId();
  const volume = useSettingsStore((state) => state.volume);
  const setVolume = useSettingsStore((state) => state.setVolume);
  return (
    <section className="dp-settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="dp-section">
        Sound
      </h3>
      <RowList>
        {VOLUME_CHANNELS.map((channel) => {
          const percent = Math.round(volume[channel] * 100);
          return (
            <Row
              key={channel}
              label={CHANNEL_LABELS[channel]}
              value={percent === 0 ? 'Off' : percent}
              unit={percent === 0 ? undefined : '%'}
              action={
                <input
                  type="range"
                  className="dp-settings-section__slider"
                  min={0}
                  max={100}
                  step={STEP_PERCENT}
                  value={percent}
                  aria-label={`${CHANNEL_LABELS[channel]} volume`}
                  aria-valuetext={percent === 0 ? 'Off' : `${percent} percent`}
                  onChange={(event) => {
                    setVolume(channel, Number(event.currentTarget.value) / 100);
                  }}
                />
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}
