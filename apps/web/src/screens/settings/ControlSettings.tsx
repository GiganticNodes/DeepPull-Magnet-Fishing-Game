import { Button, Row, RowList } from '@deeppull/ui';
import { useEffect, useId, useState } from 'react';

import { INPUT_ACTIONS, useSettingsStore, type InputAction } from '../../state/settings-store.ts';
import {
  ACTION_LABELS,
  captureOutcome,
  displacedAction,
  keyLabel,
  keysLabel,
  withPrimaryKey,
} from '../../systems/input/bindings.ts';
import './settings-sections.css';

/**
 * Key remapping (PRD 14 and 19): one row per action with its keys. "Change" waits for a key,
 * Escape cancels; a key taken from another action leaves it, and an action left without a key
 * shows "None". The capture listens before the game and the sheets do, so the key that is
 * being bound neither plays nor closes the panel.
 */
export function ControlSettings() {
  const titleId = useId();
  const bindings = useSettingsStore((state) => state.bindings);
  const bind = useSettingsStore((state) => state.bind);
  const resetBindings = useSettingsStore((state) => state.resetBindings);
  const [capturing, setCapturing] = useState<InputAction>();
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    if (capturing === undefined) return;
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const outcome = captureOutcome(event, capturing);
      if (outcome.kind === 'ignore') return;
      if (outcome.kind === 'bind') {
        const current = useSettingsStore.getState().bindings;
        const loser = displacedAction(current, capturing, outcome.code);
        bind(capturing, withPrimaryKey(current[capturing], outcome.code));
        const key = keyLabel(outcome.code);
        setAnnouncement(
          loser === undefined
            ? `${ACTION_LABELS[capturing]}: ${key}`
            : `${ACTION_LABELS[capturing]}: ${key}, taken from ${ACTION_LABELS[loser]}`,
        );
      }
      setCapturing(undefined);
    };
    // The capture phase of the window runs before every other listener of the page.
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, [capturing, bind]);

  return (
    <section className="dp-settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="dp-section">
        Controls
      </h3>
      <RowList>
        {INPUT_ACTIONS.map((action) => {
          const waiting = capturing === action;
          const keys = bindings[action];
          return (
            <Row
              key={action}
              label={ACTION_LABELS[action]}
              value={
                waiting ? (
                  'Press a key'
                ) : keys.length === 0 ? (
                  <span className="dp-settings-section__unbound">None</span>
                ) : (
                  keysLabel(keys)
                )
              }
              action={
                <Button
                  tone="quiet"
                  aria-label={
                    waiting
                      ? `Cancel the new key for ${ACTION_LABELS[action]}`
                      : `Change the key for ${ACTION_LABELS[action]}`
                  }
                  aria-pressed={waiting}
                  onClick={() => {
                    setAnnouncement('');
                    setCapturing(waiting ? undefined : action);
                  }}
                  onBlur={() => {
                    if (waiting) setCapturing(undefined);
                  }}
                >
                  {waiting ? 'Cancel' : 'Change'}
                </Button>
              }
            />
          );
        })}
      </RowList>
      <Button
        tone="quiet"
        onClick={() => {
          setCapturing(undefined);
          resetBindings();
          setAnnouncement('Default keys');
        }}
      >
        Reset keys
      </Button>
      <p className="dp-sr-only" role="status">
        {announcement}
      </p>
    </section>
  );
}
