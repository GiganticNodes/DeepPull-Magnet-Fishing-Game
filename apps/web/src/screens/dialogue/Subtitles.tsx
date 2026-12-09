import { CHARACTERS } from '@deeppull/game-data';
import { MossTuft } from '@deeppull/ui';
import { useEffect, useMemo, useRef } from 'react';

import { isAudible } from '../../systems/audio/mixing.ts';
import {
  showsSubtitleText,
  spokenFileOf,
  subtitleMs,
  useSpokenLine,
} from '../../systems/audio/voice.ts';

import {
  currentSubtitle,
  readingMs,
  useSubtitleStore,
} from '../../systems/interaction/subtitles.ts';
import { useTutorialStore } from '../../systems/tutorial/tutorial-store.ts';
import { useSettingsStore } from '../../state/settings-store.ts';

/** The dialogue box (style guide, Dialogue): a dark stone slab, its cracks clear of the words. */
const SUBTITLE_CLASS = 'dp-subtitle dp-slab dp-slab--lg dp-stone--stone';

/**
 * What the characters say, one line at a time near the bottom of the screen with the speaker's
 * name (PRD 5.4, accessibility of PRD 19). A tap on the line or the interact key dismisses it;
 * small talk also leaves by itself after its reading time (or after its recording, when the line
 * is spoken and the recording is longer), and a tutorial line offers to skip its step. With
 * subtitles off in the settings, spoken small talk is heard and not shown; a line without a
 * recording, or with the voice muted, and a tutorial line always show. Screen readers hear every
 * line through the live region.
 */
export function Subtitles() {
  const line = useSubtitleStore((state) => state.queue[0]);
  const advance = useSubtitleStore((state) => state.advance);
  const skip = useTutorialStore((state) => state.skip);
  const subtitlesOn = useSettingsStore((state) => state.subtitles);
  const voiceOn = useSettingsStore((state) => isAudible(state.volume.voice));
  const voiceSeconds = useSpokenLine((state) =>
    line !== undefined && state.key === line.key ? state.seconds : undefined,
  );
  const voiced = useMemo(
    () => voiceOn && line !== undefined && spokenFileOf(line.speaker, line.text) !== undefined,
    [voiceOn, line],
  );
  /** When the line on screen appeared, so a recording that starts late extends its time. */
  const shownAt = useRef({ key: -1, at: 0 });

  useEffect(() => {
    if (line === undefined || line.hold) return;
    if (shownAt.current.key !== line.key) shownAt.current = { key: line.key, at: Date.now() };
    const left = subtitleMs(readingMs(line.text), voiceSeconds) - (Date.now() - shownAt.current.at);
    const timer = setTimeout(
      () => {
        if (currentSubtitle()?.key === line.key) advance();
      },
      Math.max(0, left),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [line, advance, voiceSeconds]);

  const step = line?.step;
  return (
    <div className="dp-subtitles" role="status" aria-live="polite">
      {line === undefined ? null : (
        <div
          key={line.key}
          className={
            showsSubtitleText(line.hold, voiced, subtitlesOn)
              ? SUBTITLE_CLASS
              : `${SUBTITLE_CLASS} dp-subtitle--spoken-only`
          }
          data-voiced={voiced ? 'true' : 'false'}
        >
          <MossTuft className="dp-subtitle__moss" size={40} variant={2} />
          <button type="button" className="dp-subtitle__line" onClick={advance}>
            <span className="dp-subtitle__speaker dp-slab dp-slab--sm dp-slab--plain dp-stone--brick">
              {CHARACTERS[line.speaker].name}
            </span>
            <span className="dp-subtitle__text">{line.text}</span>
          </button>
          {step === undefined ? null : (
            <button
              type="button"
              className="dp-subtitle__skip dp-slab dp-slab--sm dp-slab--plain dp-stone--slate"
              onClick={() => {
                skip(step);
              }}
            >
              Skip
            </button>
          )}
        </div>
      )}
    </div>
  );
}
