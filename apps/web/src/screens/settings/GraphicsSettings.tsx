import { Button, Row, RowList } from '@deeppull/ui';
import { useId } from 'react';

import {
  RAIN_DETAILS,
  useSettingsStore,
  type RainDetail,
  type ReducedMotionSetting,
} from '../../state/settings-store.ts';
import { QUALITIES, type Quality } from '../../systems/quality.ts';
import './settings-sections.css';

const QUALITY_LABELS: Readonly<Record<Quality, string>> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const MOTION_SETTINGS: readonly ReducedMotionSetting[] = ['system', 'on', 'off'];

const MOTION_LABELS: Readonly<Record<ReducedMotionSetting, string>> = {
  system: 'System',
  on: 'On',
  off: 'Off',
};

const RAIN_DETAIL_LABELS: Readonly<Record<RainDetail, string>> = {
  full: 'Full',
  reduced: 'Reduced',
};

/** A row of buttons of which one is chosen. */
function Choice<T extends string>(props: {
  readonly label: string;
  readonly options: readonly T[];
  readonly labels: Readonly<Record<T, string>>;
  readonly chosen: T;
  readonly onChoose: (option: T) => void;
}) {
  return (
    <div className="dp-settings-section__choice" role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <Button
          key={option}
          tone="quiet"
          aria-pressed={option === props.chosen}
          onClick={() => {
            props.onChoose(option);
          }}
        >
          {props.labels[option]}
        </Button>
      ))}
    </div>
  );
}

/**
 * The graphics quality (ADR 0003: low, medium, high), reduced motion (PRD 19), and the rain
 * detail (fewer rain streaks and splashes on any quality). The world may render below the
 * chosen quality while frames drop, never above it.
 */
export function GraphicsSettings() {
  const titleId = useId();
  const quality = useSettingsStore((state) => state.quality);
  const setQuality = useSettingsStore((state) => state.setQuality);
  const reducedMotion = useSettingsStore((state) => state.reducedMotion);
  const setReducedMotion = useSettingsStore((state) => state.setReducedMotion);
  const rainDetail = useSettingsStore((state) => state.rainDetail);
  const setRainDetail = useSettingsStore((state) => state.setRainDetail);
  return (
    <section className="dp-settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="dp-section">
        Graphics
      </h3>
      <RowList>
        <Row
          label="Quality"
          action={
            <Choice
              label="Quality"
              options={QUALITIES}
              labels={QUALITY_LABELS}
              chosen={quality}
              onChoose={setQuality}
            />
          }
        />
        <Row
          label="Reduced motion"
          action={
            <Choice
              label="Reduced motion"
              options={MOTION_SETTINGS}
              labels={MOTION_LABELS}
              chosen={reducedMotion}
              onChoose={setReducedMotion}
            />
          }
        />
        <Row
          label="Rain detail"
          action={
            <Choice
              label="Rain detail"
              options={RAIN_DETAILS}
              labels={RAIN_DETAIL_LABELS}
              chosen={rainDetail}
              onChoose={setRainDetail}
            />
          }
        />
      </RowList>
    </section>
  );
}
